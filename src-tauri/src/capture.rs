use image::{
    codecs::bmp::BmpEncoder,
    codecs::png::{CompressionType, FilterType, PngEncoder},
    imageops, ColorType, ImageEncoder, RgbaImage,
};
use std::{
    borrow::Cow,
    fs,
    io::Cursor,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use xcap::{Monitor, Window};

use crate::models::{
    CaptureMode, CaptureOverlayMonitor, CapturePayload, CaptureViewport, MonitorInfo,
};
use crate::platform::{capture_active_window_native, capture_workspace_native};
use crate::state::StoredWorkspaceCapture;

#[cfg(target_os = "linux")]
use std::sync::atomic::{AtomicU8, Ordering};
#[cfg(target_os = "linux")]
use std::sync::OnceLock;
#[cfg(target_os = "linux")]
use std::{env, time::Instant};

#[cfg(target_os = "linux")]
const BACKEND_UNKNOWN: u8 = 0;
#[cfg(target_os = "linux")]
const BACKEND_XCAP: u8 = 1;
#[cfg(target_os = "linux")]
const BACKEND_NATIVE: u8 = 2;

#[cfg(target_os = "linux")]
static WINDOW_BACKEND_PREF: AtomicU8 = AtomicU8::new(BACKEND_UNKNOWN);

#[cfg(target_os = "linux")]
static HAS_GNOME_SCREENSHOT_BINARY: OnceLock<bool> = OnceLock::new();

#[cfg(target_os = "linux")]
fn linux_wayland_session() -> bool {
    env::var_os("WAYLAND_DISPLAY").is_some()
        || env::var("XDG_SESSION_TYPE").ok().as_deref() == Some("wayland")
}

#[cfg(target_os = "linux")]
fn binary_exists(program: &str) -> bool {
    let Some(path) = env::var_os("PATH") else {
        return false;
    };

    for dir in env::split_paths(&path) {
        let full = dir.join(program);
        if full.is_file() {
            return true;
        }
    }

    false
}

#[cfg(target_os = "linux")]
fn has_gnome_screenshot_binary() -> bool {
    *HAS_GNOME_SCREENSHOT_BINARY.get_or_init(|| binary_exists("gnome-screenshot"))
}

#[cfg(target_os = "linux")]
fn has_native_window_backend() -> bool {
    has_gnome_screenshot_binary()
}

#[cfg(not(target_os = "linux"))]
struct CapturedMonitor {
    info: MonitorInfo,
    image: RgbaImage,
}

pub struct WorkspaceCapture {
    pub stored: StoredWorkspaceCapture,
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default()
}

fn generate_capture_id(mode: &CaptureMode) -> String {
    let mode_name = match mode {
        CaptureMode::FullScreen => "full-screen",
        CaptureMode::Monitor => "monitor",
        CaptureMode::Window => "window",
        CaptureMode::Region => "region",
    };

    format!("{}-{}", mode_name, now_millis())
}

fn timestamp_label() -> String {
    now_millis().to_string()
}

fn force_opaque_alpha(rgba_buffer: &mut [u8]) -> bool {
    let mut changed = false;

    let (chunks, _) = rgba_buffer.as_chunks_mut::<4>();
    for pixel in chunks {
        if pixel[3] == 0 {
            pixel[3] = 255;
            changed = true;
        }
    }

    changed
}

fn opaque_rgba_bytes(image: &RgbaImage) -> Cow<'_, [u8]> {
    let rgba_bytes = image.as_raw();
    let (pixels, _) = rgba_bytes.as_chunks::<4>();
    let already_opaque = pixels.iter().all(|pixel| pixel[3] != 0);

    if already_opaque {
        return Cow::Borrowed(rgba_bytes);
    }

    let mut owned = rgba_bytes.clone();
    force_opaque_alpha(&mut owned);
    Cow::Owned(owned)
}

fn write_image_to_png_bytes(image: &RgbaImage) -> Result<Vec<u8>, String> {
    let rgba_bytes = opaque_rgba_bytes(image);

    let mut bytes = Vec::new();
    PngEncoder::new_with_quality(
        Cursor::new(&mut bytes),
        CompressionType::Fast,
        FilterType::NoFilter,
    )
    .write_image(
        &rgba_bytes,
        image.width(),
        image.height(),
        ColorType::Rgba8.into(),
    )
    .map_err(|error| format!("Falha ao serializar PNG: {error}"))?;

    Ok(bytes)
}

fn write_image_to_bmp_bytes(image: &RgbaImage) -> Result<Vec<u8>, String> {
    let rgba_bytes = opaque_rgba_bytes(image);

    let mut bytes = Vec::new();
    let mut cursor = Cursor::new(&mut bytes);

    BmpEncoder::new(&mut cursor)
        .write_image(
            &rgba_bytes,
            image.width(),
            image.height(),
            ColorType::Rgba8.into(),
        )
        .map_err(|error| format!("Falha ao serializar BMP: {error}"))?;

    Ok(bytes)
}

enum TempImageFormat {
    Bmp,
    Png,
}

pub fn captures_dir() -> PathBuf {
    std::env::temp_dir().join("luminashot").join("captures")
}

/// Best-effort cleanup of capture files left over from previous sessions.
/// Intended to run at startup, when no live capture session can still
/// reference the files, so anything older than `max_age` is safe to remove.
/// Errors are ignored on purpose — a stale file that fails to delete simply
/// gets another chance on the next launch.
pub fn cleanup_stale_capture_files(max_age: Duration) {
    let directory = captures_dir();
    let Ok(entries) = fs::read_dir(&directory) else {
        return;
    };

    let now = SystemTime::now();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }

        let is_stale = entry
            .metadata()
            .and_then(|metadata| metadata.modified())
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .map(|age| age > max_age)
            .unwrap_or(false);

        if is_stale {
            let _ = fs::remove_file(&path);
        }
    }
}

fn materialize_capture_file_for_webview(path: &str, capture_id: &str) -> Result<String, String> {
    // Hot path on Wayland: the portal/gnome-shell already wrote a valid image
    // file to disk. Decoding it just to re-encode (so we could `force_opaque_alpha`)
    // burns 100-500ms on a 4K capture. Screenshot pixels are opaque by
    // construction, so we just move the file under our captures directory.
    let source = Path::new(path);
    let extension = source
        .extension()
        .and_then(|item| item.to_str())
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_else(|| "png".to_string());

    let directory = captures_dir();
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Falha ao preparar a pasta temporaria: {error}"))?;

    let target_path: PathBuf = directory.join(format!("{capture_id}.{extension}"));

    if source == target_path {
        return Ok(target_path.to_string_lossy().into_owned());
    }

    if let Err(rename_error) = fs::rename(source, &target_path) {
        // rename() fails across filesystems (e.g. tmpfs -> XDG_RUNTIME_DIR);
        // fall back to copy + delete.
        fs::copy(source, &target_path).map_err(|copy_error| {
            format!(
                "Falha ao mover captura nativa de {} para {}: rename={rename_error}, copy={copy_error}",
                source.display(),
                target_path.display()
            )
        })?;
        let _ = fs::remove_file(source);
    }

    Ok(target_path.to_string_lossy().into_owned())
}

fn write_image_to_temp_path(
    image: &RgbaImage,
    capture_id: &str,
    format: TempImageFormat,
) -> Result<String, String> {
    let directory = captures_dir();
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Falha ao preparar a pasta temporaria: {error}"))?;

    let (extension, bytes) = match format {
        TempImageFormat::Bmp => ("bmp", write_image_to_bmp_bytes(image)?),
        TempImageFormat::Png => ("png", write_image_to_png_bytes(image)?),
    };
    let file_path: PathBuf = directory.join(format!("{capture_id}.{extension}"));

    fs::write(&file_path, bytes)
        .map_err(|error| format!("Falha ao gravar a captura temporaria: {error}"))?;

    Ok(file_path.to_string_lossy().into_owned())
}

fn monitor_to_info(monitor: &Monitor) -> Result<MonitorInfo, String> {
    Ok(MonitorInfo {
        id: monitor.id().map_err(|error| error.to_string())?,
        name: monitor.name().map_err(|error| error.to_string())?,
        friendly_name: monitor
            .friendly_name()
            .or_else(|_| monitor.name())
            .map_err(|error| error.to_string())?,
        x: monitor.x().map_err(|error| error.to_string())?,
        y: monitor.y().map_err(|error| error.to_string())?,
        width: monitor.width().map_err(|error| error.to_string())?,
        height: monitor.height().map_err(|error| error.to_string())?,
        scale_factor: monitor.scale_factor().unwrap_or(1.0),
        is_primary: monitor.is_primary().unwrap_or(false),
    })
}

#[cfg(target_os = "linux")]
fn list_monitors_gtk() -> Option<Vec<MonitorInfo>> {
    use gdk::prelude::MonitorExt;

    let display = gdk::Display::default()?;
    let n = display.n_monitors();
    if n == 0 {
        return None;
    }

    let mut monitors = Vec::with_capacity(n as usize);
    for i in 0..n {
        let m = display.monitor(i)?;
        let geo = m.geometry();
        let scale = m.scale_factor() as f32;
        monitors.push(MonitorInfo {
            id: i as u32,
            name: m
                .model()
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("Monitor-{i}")),
            friendly_name: m
                .model()
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("Monitor-{i}")),
            x: geo.x(),
            y: geo.y(),
            // GDK already reports application pixels, including the origin.
            width: geo.width() as u32,
            height: geo.height() as u32,
            scale_factor: scale,
            is_primary: m.is_primary(),
        });
    }
    Some(monitors)
}

pub fn map_monitor_viewports(
    monitors: Vec<MonitorInfo>,
    capture: CaptureViewport,
    logical_coordinates: bool,
) -> Result<Vec<CaptureOverlayMonitor>, String> {
    if monitors.is_empty() {
        return Ok(Vec::new());
    }
    // Portal and compositor screenshots can rasterize the logical desktop at
    // a higher scale. Project shared edges once in the workspace pixel grid,
    // instead of applying each monitor's GTK backing scale to its dimensions.
    let mismatch = "A imagem capturada nao corresponde a disposicao atual dos monitores.";
    let left = monitors.iter().map(|monitor| monitor.x).min().unwrap();
    let top = monitors.iter().map(|monitor| monitor.y).min().unwrap();
    let right = monitors
        .iter()
        .map(|m| i64::from(m.x) + i64::from(m.width))
        .max()
        .unwrap();
    let bottom = monitors
        .iter()
        .map(|m| i64::from(m.y) + i64::from(m.height))
        .max()
        .unwrap();
    let width = u32::try_from(right - i64::from(left)).map_err(|_| mismatch)?;
    let height = u32::try_from(bottom - i64::from(top)).map_err(|_| mismatch)?;
    if (left, top) != (capture.x, capture.y) {
        return Err(mismatch.into());
    }
    let (scale_x, scale_y) = if logical_coordinates {
        CaptureViewport {
            x: left,
            y: top,
            width,
            height,
        }
        .raster_scale(capture.width, capture.height)
        .ok_or(mismatch)?
    } else {
        if (width, height) != (capture.width, capture.height) {
            return Err(mismatch.into());
        }
        (1.0, 1.0)
    };

    let mut viewports = Vec::<CaptureOverlayMonitor>::new();
    for monitor in monitors {
        let x = (i64::from(monitor.x) - i64::from(capture.x)) as f64;
        let y = (i64::from(monitor.y) - i64::from(capture.y)) as f64;
        let left = (x * scale_x).round();
        let top = (y * scale_y).round();
        let right = ((x + f64::from(monitor.width)) * scale_x).round();
        let bottom = ((y + f64::from(monitor.height)) * scale_y).round();
        if !(left >= 0.0
            && top >= 0.0
            && right > left
            && bottom > top
            && right <= f64::from(capture.width)
            && bottom <= f64::from(capture.height))
        {
            return Err(mismatch.into());
        }
        viewports.push(CaptureOverlayMonitor {
            monitor,
            viewport: CaptureViewport {
                x: left as i32,
                y: top as i32,
                width: (right - left) as u32,
                height: (bottom - top) as u32,
            },
        });
    }
    Ok(viewports)
}

#[cfg(test)]
mod monitor_viewport_tests {
    use super::*;

    fn monitor(id: u32, x: i32, y: i32, width: u32, height: u32, scale_factor: f32) -> MonitorInfo {
        MonitorInfo {
            id,
            name: format!("Monitor {id}"),
            friendly_name: format!("Monitor {id}"),
            x,
            y,
            width,
            height,
            scale_factor,
            is_primary: id == 0,
        }
    }

    #[test]
    fn windows_uses_physical_offsets_on_displays_with_different_dpi() {
        let monitors = vec![
            monitor(0, 0, 0, 2560, 1080, 1.0),
            monitor(1, 2560, -304, 2560, 1600, 1.75),
        ];
        let workspace = CaptureViewport {
            x: 0,
            y: -304,
            width: 5120,
            height: 1600,
        };
        let mapped = map_monitor_viewports(monitors, workspace, false).unwrap();
        assert_eq!((mapped[0].viewport.x, mapped[0].viewport.y), (0, 304));
        assert_eq!((mapped[1].viewport.x, mapped[1].viewport.y), (2560, 0));
        assert_eq!(mapped[1].viewport.width, 2560);
        assert_eq!(mapped[1].viewport.height, 1600);
    }

    #[test]
    fn linux_maps_reordered_monitors_into_one_fractionally_scaled_raster() {
        let monitors = vec![
            monitor(0, 1921, 0, 1920, 1080, 2.0),
            monitor(1, 0, 112, 1921, 1080, 1.0),
        ];
        let workspace = CaptureViewport {
            x: 0,
            y: 0,
            width: 4801,
            height: 1490,
        };
        let mapped = map_monitor_viewports(monitors.clone(), workspace, true).unwrap();
        let right = mapped[0].viewport;
        let left = mapped[1].viewport;
        assert_eq!((right.x, right.y, right.height), (2401, 0, 1350));
        assert_eq!((left.x, left.y, left.height), (0, 140, 1350));
        assert_eq!(left.x + left.width as i32, right.x);
        let incomplete = CaptureViewport {
            width: 2401,
            ..workspace
        };
        assert!(map_monitor_viewports(monitors, incomplete, true).is_err());
    }
}

#[cfg(not(target_os = "linux"))]
fn list_monitors_gtk() -> Option<Vec<MonitorInfo>> {
    None
}

pub fn list_monitors() -> Result<Vec<MonitorInfo>, String> {
    #[cfg(target_os = "linux")]
    if let Some(gtk_monitors) = list_monitors_gtk() {
        if !gtk_monitors.is_empty() {
            return Ok(gtk_monitors);
        }
    }

    let xcap_result = Monitor::all()
        .map_err(|error| error.to_string())
        .and_then(|monitors| {
            monitors
                .iter()
                .map(monitor_to_info)
                .collect::<Result<Vec<_>, _>>()
        });

    match xcap_result {
        Ok(monitors) if !monitors.is_empty() => Ok(monitors),
        _ => {
            #[cfg(not(target_os = "linux"))]
            if let Some(gtk_monitors) = list_monitors_gtk() {
                if !gtk_monitors.is_empty() {
                    return Ok(gtk_monitors);
                }
            }

            let native_capture = capture_workspace_native()?;

            Ok(vec![MonitorInfo {
                id: 0,
                name: "native-desktop".into(),
                friendly_name: "Desktop".into(),
                x: native_capture.virtual_x,
                y: native_capture.virtual_y,
                width: native_capture.width,
                height: native_capture.height,
                scale_factor: 1.0,
                is_primary: true,
            }])
        }
    }
}

pub fn capture_workspace() -> Result<WorkspaceCapture, String> {
    #[cfg(target_os = "linux")]
    {
        capture_workspace_linux()
    }

    #[cfg(not(target_os = "linux"))]
    {
        capture_workspace_native_wrapped().or_else(|_| capture_workspace_with_xcap())
    }
}

#[cfg(target_os = "linux")]
fn capture_workspace_linux() -> Result<WorkspaceCapture, String> {
    // The Linux platform module owns the full backend chain (portal,
    // gnome-shell, xcap, grim, gnome-screenshot), including ordering and
    // preference caching, so no extra orchestration is needed here.
    capture_workspace_native_wrapped()
}

fn capture_workspace_native_wrapped() -> Result<WorkspaceCapture, String> {
    let native_capture = capture_workspace_native()?;
    let created_at = timestamp_label();
    let (capture_id, image_path) = match (&native_capture.image_path, &native_capture.image) {
        (Some(existing_path), _) => {
            let path_obj = Path::new(existing_path);
            let dir = captures_dir();
            let stem = path_obj.file_stem().and_then(|s| s.to_str()).unwrap_or("");
            if stem.starts_with("full-screen-") && path_obj.parent() == Some(&dir) {
                (stem.to_string(), existing_path.clone())
            } else {
                let id = generate_capture_id(&CaptureMode::FullScreen);
                let materialized = materialize_capture_file_for_webview(existing_path, &id)?;
                (id, materialized)
            }
        }
        (None, Some(image)) => {
            let id = generate_capture_id(&CaptureMode::FullScreen);
            let written = write_image_to_temp_path(image, &id, TempImageFormat::Bmp)?;
            (id, written)
        }
        (None, None) => {
            return Err(
                "A captura nativa nao retornou imagem nem arquivo para reutilizacao.".into(),
            )
        }
    };

    Ok(WorkspaceCapture {
        stored: StoredWorkspaceCapture {
            created_at,
            id: capture_id,
            image: native_capture.image,
            image_path,
            virtual_x: native_capture.virtual_x,
            virtual_y: native_capture.virtual_y,
            width: native_capture.width,
            height: native_capture.height,
        },
    })
}

#[cfg(not(target_os = "linux"))]
fn capture_workspace_with_xcap() -> Result<WorkspaceCapture, String> {
    let monitors = Monitor::all().map_err(|error| error.to_string())?;

    if monitors.is_empty() {
        return Err("Nenhum monitor foi encontrado.".into());
    }

    let mut captured_monitors = capture_monitors_with_xcap_parallel(monitors)?;

    let mut min_x = i32::MAX;
    let mut min_y = i32::MAX;
    let mut max_x = i32::MIN;
    let mut max_y = i32::MIN;

    for captured_monitor in &captured_monitors {
        min_x = min_x.min(captured_monitor.info.x);
        min_y = min_y.min(captured_monitor.info.y);
        max_x = max_x.max(captured_monitor.info.x + captured_monitor.info.width as i32);
        max_y = max_y.max(captured_monitor.info.y + captured_monitor.info.height as i32);
    }

    let total_width = (max_x - min_x) as u32;
    let total_height = (max_y - min_y) as u32;
    let mut workspace_image = RgbaImage::new(total_width, total_height);

    for captured_monitor in captured_monitors.drain(..) {
        imageops::overlay(
            &mut workspace_image,
            &captured_monitor.image,
            (captured_monitor.info.x - min_x) as i64,
            (captured_monitor.info.y - min_y) as i64,
        );
    }

    let capture_id = generate_capture_id(&CaptureMode::FullScreen);
    let created_at = timestamp_label();
    let image_path = write_image_to_temp_path(&workspace_image, &capture_id, TempImageFormat::Bmp)?;

    Ok(WorkspaceCapture {
        stored: StoredWorkspaceCapture {
            created_at,
            id: capture_id,
            image: Some(workspace_image),
            image_path,
            virtual_x: min_x,
            virtual_y: min_y,
            width: total_width,
            height: total_height,
        },
    })
}

#[cfg(not(target_os = "linux"))]
fn capture_monitors_with_xcap_parallel(
    monitors: Vec<Monitor>,
) -> Result<Vec<CapturedMonitor>, String> {
    #[cfg(target_os = "windows")]
    {
        let mut captured_monitors = Vec::with_capacity(monitors.len());

        for monitor in monitors {
            let info = monitor_to_info(&monitor)?;
            let image = monitor.capture_image().map_err(|error| error.to_string())?;
            captured_monitors.push(CapturedMonitor { info, image });
        }

        Ok(captured_monitors)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let mut handles = Vec::with_capacity(monitors.len());

        for monitor in monitors {
            handles.push(std::thread::spawn(
                move || -> Result<CapturedMonitor, String> {
                    let info = monitor_to_info(&monitor)?;
                    let image = monitor.capture_image().map_err(|error| error.to_string())?;
                    Ok(CapturedMonitor { info, image })
                },
            ));
        }

        let mut captured_monitors = Vec::with_capacity(handles.len());

        for handle in handles {
            let captured = handle
                .join()
                .map_err(|_| "Falha ao aguardar thread de captura de monitor.".to_string())??;

            captured_monitors.push(captured);
        }

        Ok(captured_monitors)
    }
}

pub fn capture_active_window() -> Result<CapturePayload, String> {
    #[cfg(target_os = "linux")]
    {
        capture_active_window_linux()
    }

    #[cfg(not(target_os = "linux"))]
    {
        capture_active_window_native_wrapped().or_else(|_| capture_active_window_with_xcap())
    }
}

#[cfg(target_os = "linux")]
fn capture_active_window_linux() -> Result<CapturePayload, String> {
    let preferred = WINDOW_BACKEND_PREF.load(Ordering::Relaxed);
    let xcap_first = match preferred {
        BACKEND_XCAP => true,
        BACKEND_NATIVE => false,
        _ => {
            if linux_wayland_session() {
                !has_native_window_backend()
            } else {
                false
            }
        }
    };

    if xcap_first {
        let started = Instant::now();
        match capture_active_window_with_xcap() {
            Ok(payload) => {
                WINDOW_BACKEND_PREF.store(BACKEND_XCAP, Ordering::Relaxed);
                println!(
                    "[LuminaShot][capture] linux window backend=xcap elapsed_ms={}",
                    started.elapsed().as_millis()
                );
                return Ok(payload);
            }
            Err(xcap_error) => {
                println!(
                    "[LuminaShot][capture] linux window xcap failed elapsed_ms={} error={}",
                    started.elapsed().as_millis(),
                    xcap_error
                );

                let started_native = Instant::now();
                return match capture_active_window_native_wrapped() {
                    Ok(payload) => {
                        WINDOW_BACKEND_PREF.store(BACKEND_NATIVE, Ordering::Relaxed);
                        println!(
                            "[LuminaShot][capture] linux window backend=native elapsed_ms={}",
                            started_native.elapsed().as_millis()
                        );
                        Ok(payload)
                    }
                    Err(native_error) => Err(format!(
                        "Falha no backend xcap: {xcap_error}. Falha no backend nativo: {native_error}"
                    )),
                };
            }
        }
    }

    let started = Instant::now();
    match capture_active_window_native_wrapped() {
        Ok(payload) => {
            WINDOW_BACKEND_PREF.store(BACKEND_NATIVE, Ordering::Relaxed);
            println!(
                "[LuminaShot][capture] linux window backend=native elapsed_ms={}",
                started.elapsed().as_millis()
            );
            Ok(payload)
        }
        Err(native_error) => {
            println!(
                "[LuminaShot][capture] linux window native failed elapsed_ms={} error={}",
                started.elapsed().as_millis(),
                native_error
            );

            let started_xcap = Instant::now();
            match capture_active_window_with_xcap() {
                Ok(payload) => {
                    WINDOW_BACKEND_PREF.store(BACKEND_XCAP, Ordering::Relaxed);
                    println!(
                        "[LuminaShot][capture] linux window backend=xcap elapsed_ms={}",
                        started_xcap.elapsed().as_millis()
                    );
                    Ok(payload)
                }
                Err(xcap_error) => Err(format!(
                    "Falha no backend nativo: {native_error}. Falha no backend xcap: {xcap_error}"
                )),
            }
        }
    }
}

fn capture_active_window_native_wrapped() -> Result<CapturePayload, String> {
    let native_capture = capture_active_window_native()?;
    build_payload(
        &native_capture.image,
        CaptureMode::Window,
        native_capture.x,
        native_capture.y,
    )
}

fn capture_active_window_with_xcap() -> Result<CapturePayload, String> {
    let current_process_id = std::process::id();
    let windows = Window::all().map_err(|error| error.to_string())?;
    let active_window = windows
        .iter()
        .find(|window| {
            is_capturable_window(window, current_process_id) && window.is_focused().unwrap_or(false)
        })
        .cloned()
        .or_else(|| {
            windows
                .iter()
                .filter(|window| is_capturable_window(window, current_process_id))
                .max_by_key(|window| window.z().unwrap_or(i32::MIN))
                .cloned()
        })
        .ok_or_else(|| "Nenhuma janela externa capturavel foi encontrada.".to_string())?;

    let image = active_window
        .capture_image()
        .map_err(|error| error.to_string())?;
    let capture_id = generate_capture_id(&CaptureMode::Window);
    let image_path = write_image_to_temp_path(&image, &capture_id, TempImageFormat::Png)?;
    let created_at = timestamp_label();

    let (cursor_x, cursor_y) = match get_current_cursor_pos() {
        Some((x, y)) => (Some(x), Some(y)),
        None => (None, None),
    };

    Ok(CapturePayload {
        id: capture_id,
        mode: CaptureMode::Window,
        width: image.width(),
        height: image.height(),
        image_path,
        created_at,
        virtual_x: active_window.x().unwrap_or_default(),
        virtual_y: active_window.y().unwrap_or_default(),
        cursor_x,
        cursor_y,
    })
}

fn is_capturable_window(window: &Window, current_process_id: u32) -> bool {
    let process_id = window.pid().unwrap_or_default();
    let width = window.width().unwrap_or_default();
    let height = window.height().unwrap_or_default();

    process_id != current_process_id
        && width > 0
        && height > 0
        && !window.is_minimized().unwrap_or(false)
}

pub fn get_current_cursor_pos() -> Option<(i32, i32)> {
    #[cfg(target_os = "windows")]
    unsafe {
        use windows::Win32::Foundation::POINT;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetCursorPos, GetSystemMetrics, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
        };
        let mut point = POINT::default();
        if GetCursorPos(&mut point).is_ok() {
            let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            return Some((point.x - vx, point.y - vy));
        }
    }

    #[cfg(target_os = "linux")]
    {
        // 1. Try GDK
        if let Some(display) = gdk::Display::default() {
            use gdk::prelude::SeatExt;
            if let Some(seat) = display.default_seat() {
                if let Some(pointer) = seat.pointer() {
                    use gdk::prelude::DeviceExt;
                    let (_screen, x, y) = pointer.position();
                    return Some((x, y));
                }
            }
        }

        // 2. Fallback to X11 via x11rb
        if let Ok((conn, screen_num)) = x11rb::connect(None) {
            use x11rb::connection::Connection;
            use x11rb::protocol::xproto::ConnectionExt;
            let setup = conn.setup();
            if let Some(screen) = setup.roots.get(screen_num) {
                if let Ok(cookie) = conn.query_pointer(screen.root) {
                    if let Ok(reply) = cookie.reply() {
                        return Some((reply.root_x as i32, reply.root_y as i32));
                    }
                }
            }
        }
    }

    None
}

pub fn build_workspace_payload(stored: &StoredWorkspaceCapture) -> CapturePayload {
    let (cursor_x, cursor_y) = match get_current_cursor_pos() {
        #[cfg(target_os = "linux")]
        Some((x, y)) => (Some(x - stored.virtual_x), Some(y - stored.virtual_y)),
        #[cfg(not(target_os = "linux"))]
        Some((x, y)) => (Some(x), Some(y)),
        None => (None, None),
    };

    CapturePayload {
        id: stored.id.clone(),
        mode: CaptureMode::FullScreen,
        width: stored.width,
        height: stored.height,
        image_path: stored.image_path.clone(),
        created_at: stored.created_at.clone(),
        virtual_x: stored.virtual_x,
        virtual_y: stored.virtual_y,
        cursor_x,
        cursor_y,
    }
}

pub fn build_payload(
    image: &RgbaImage,
    mode: CaptureMode,
    virtual_x: i32,
    virtual_y: i32,
) -> Result<CapturePayload, String> {
    let capture_id = generate_capture_id(&mode);
    let image_path = write_image_to_temp_path(image, &capture_id, TempImageFormat::Png)?;
    let created_at = timestamp_label();
    let (cursor_x, cursor_y) = match get_current_cursor_pos() {
        #[cfg(target_os = "linux")]
        Some((x, y)) => (Some(x - virtual_x), Some(y - virtual_y)),
        #[cfg(not(target_os = "linux"))]
        Some((x, y)) => (Some(x), Some(y)),
        None => (None, None),
    };

    Ok(CapturePayload {
        id: capture_id,
        mode,
        width: image.width(),
        height: image.height(),
        image_path,
        created_at,
        virtual_x,
        virtual_y,
        cursor_x,
        cursor_y,
    })
}

pub fn crop_workspace_capture(
    stored: &StoredWorkspaceCapture,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<RgbaImage, String> {
    let relative_x = x - stored.virtual_x;
    let relative_y = y - stored.virtual_y;

    if relative_x < 0 || relative_y < 0 {
        return Err("A regiao selecionada ficou fora da area capturada.".into());
    }

    let relative_x = relative_x as u32;
    let relative_y = relative_y as u32;

    if relative_x + width > stored.width || relative_y + height > stored.height {
        return Err("A regiao selecionada ultrapassa os limites da captura.".into());
    }

    if let Some(image) = stored.image.as_ref() {
        return Ok(imageops::crop_imm(image, relative_x, relative_y, width, height).to_image());
    }

    let dynamic_image = image::open(&stored.image_path).map_err(|error| {
        format!(
            "Falha ao abrir a captura base em {}: {error}",
            stored.image_path
        )
    })?;
    let workspace_image = dynamic_image.to_rgba8();

    Ok(imageops::crop_imm(&workspace_image, relative_x, relative_y, width, height).to_image())
}

#[cfg(test)]
mod tests {
    use std::borrow::Cow;

    use image::RgbaImage;

    use super::opaque_rgba_bytes;

    #[test]
    fn opaque_capture_bytes_are_borrowed_without_a_full_image_copy() {
        let image = RgbaImage::from_raw(2, 1, vec![10, 20, 30, 255, 40, 50, 60, 255])
            .expect("valid RGBA image");

        assert!(matches!(opaque_rgba_bytes(&image), Cow::Borrowed(_)));
    }

    #[test]
    fn transparent_capture_bytes_are_fixed_in_an_owned_buffer() {
        let image = RgbaImage::from_raw(1, 1, vec![10, 20, 30, 0]).expect("valid RGBA image");

        match opaque_rgba_bytes(&image) {
            Cow::Owned(bytes) => assert_eq!(bytes, vec![10, 20, 30, 255]),
            Cow::Borrowed(_) => panic!("transparent pixels require an owned corrected buffer"),
        }
    }
}
