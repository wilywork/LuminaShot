use tauri::State;

use crate::capture::{
    build_payload, build_workspace_payload, capture_active_window as capture_active_window_native,
    capture_workspace, crop_workspace_capture, get_current_cursor_pos,
    list_monitors as list_monitors_native, map_monitor_viewports,
};
use crate::models::{
    CaptureMode, CapturePayload, CursorPosition, MonitorInfo, OverlayPointerOwner,
};
use crate::state::AppState;

/// Whether a global cursor query can be believed on this session.
///
/// Wayland deliberately never exposes the pointer to clients: GDK only reports
/// the coordinates it cached from the last motion over one of our own surfaces,
/// and XWayland's `XQueryPointer` is just as frozen. A reading taken while the
/// pointer sits over some other application is therefore the spot where it last
/// left one of our overlays, which is worse than no reading at all when it is
/// used to place UI next to the cursor.
fn cursor_position_is_trusted() -> bool {
    #[cfg(target_os = "linux")]
    {
        let is_wayland = std::env::var("XDG_SESSION_TYPE")
            .map(|value| value.eq_ignore_ascii_case("wayland"))
            .unwrap_or(false)
            || std::env::var_os("WAYLAND_DISPLAY").is_some();

        !is_wayland
    }
    #[cfg(not(target_os = "linux"))]
    {
        true
    }
}

#[tauri::command]
pub fn get_cursor_position(state: State<'_, AppState>) -> Result<Option<CursorPosition>, String> {
    let (vx, vy) = state
        .latest_workspace_capture
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().map(|c| (c.virtual_x, c.virtual_y)))
        .unwrap_or((0, 0));

    let trusted = cursor_position_is_trusted();

    Ok(get_current_cursor_pos().map(|(x, y)| {
        #[cfg(target_os = "linux")]
        {
            CursorPosition {
                x: x - vx,
                y: y - vy,
                trusted,
            }
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = (vx, vy);
            CursorPosition { x, y, trusted }
        }
    }))
}

/// Connects GTK crossing events on one overlay window and forgets any pointer
/// position previously recorded for it.
///
/// Called by each overlay as it opens. GDK's pointer focus survives a window
/// being hidden, so after the first capture it keeps naming the overlay that
/// was shown last, at the coordinates it had back then — which is what put the
/// selection hint at a stale position on every capture after the first. Real
/// enter/leave events do not lie: the compositor re-sends enter every time the
/// surface is mapped under the pointer.
#[tauri::command]
pub fn watch_overlay_pointer(app: tauri::AppHandle, label: String) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        use crate::state::AppState;
        use tauri::Manager;

        let handle = app.clone();

        // GTK objects are not Send, so the widget tree must be touched on the
        // thread that owns the main loop.
        app.run_on_main_thread(move || {
            let Some(window) = handle.get_webview_window(&label) else {
                // Nothing marked as watched, so a later call can still arm it.
                return;
            };

            // Marked only once the window actually exists, so an early call
            // that arrives before the window does cannot leave it unarmed.
            let already_watched = handle
                .state::<AppState>()
                .overlay_pointer_watched
                .lock()
                .map(|mut watched| !watched.insert(label.clone()))
                .unwrap_or(true);

            if already_watched {
                return;
            }

            let Ok(gtk_window) = window.gtk_window() else {
                return;
            };

            let widget: gtk::Widget = gtk::prelude::Cast::upcast(gtk_window);

            connect_crossing_events(&handle, &label, widget.clone());

            // Hiding the overlay is the moment its recorded position stops
            // meaning anything. Clearing here rather than when the next capture
            // arms itself matters: a reused overlay is re-shown, and receives
            // its enter, before the webview remounts — so clearing on arm threw
            // away the fresh position and no second enter ever followed.
            let hide_app = handle.clone();
            let hide_label = label.clone();

            gtk::prelude::WidgetExt::connect_hide(&widget, move |_widget| {
                if let Ok(mut positions) = hide_app
                    .state::<crate::state::AppState>()
                    .overlay_pointer
                    .lock()
                {
                    positions.remove(&hide_label);
                }

                crate::commands::debug::log_debug_line(
                    &hide_app,
                    "overlay-pointer",
                    &format!("hidden, cleared {hide_label}"),
                );
            });
        })
        .map_err(|error| error.to_string())?;

        Ok(())
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, label);
        Ok(())
    }
}

/// Connects enter/leave handlers on `widget` and every descendant.
///
/// The webview has its own GdkWindow and is the widget that actually receives
/// crossing events; the toplevel only sees them on the very first map. Walking
/// the tree covers both without depending on Tauri's widget layout.
#[cfg(target_os = "linux")]
fn connect_crossing_events(app: &tauri::AppHandle, label: &str, widget: gtk::Widget) {
    use crate::state::AppState;
    use gtk::glib;
    use gtk::prelude::*;
    use tauri::Manager;

    widget.add_events(gdk::EventMask::ENTER_NOTIFY_MASK | gdk::EventMask::LEAVE_NOTIFY_MASK);

    let enter_app = app.clone();
    let enter_label = label.to_string();

    widget.connect_enter_notify_event(move |_widget, event| {
        let (x, y) = event.position();

        if let Ok(mut positions) = enter_app.state::<AppState>().overlay_pointer.lock() {
            positions.insert(enter_label.clone(), (x, y));
        }

        // send_event distinguishes a real compositor enter from one GTK
        // synthesised out of its cached pointer position, which is exactly the
        // difference between a fresh and a stale coordinate here.
        crate::commands::debug::log_debug_line(
            &enter_app,
            "overlay-pointer",
            &format!(
                "enter {enter_label} x={x:.0} y={y:.0} mode={:?} detail={:?} synthesized={} time={} live={:?}",
                event.mode(),
                event.detail(),
                event.is_send_event(),
                event.time(),
                live_pointer_position(),
            ),
        );

        // Diagnostic only: watch whether GDK's pointer state refreshes shortly
        // after this enter. If it does, the enter above was synthesised from a
        // stale cache and the fresh value simply arrives a moment later.
        let sample_label = enter_label.clone();
        let mut samples = 0u32;
        let sample_app = enter_app.clone();

        glib::timeout_add_local(std::time::Duration::from_millis(60), move || {
            samples += 1;

            crate::commands::debug::log_debug_line(
                &sample_app,
                "overlay-pointer",
                &format!(
                    "sample#{samples} {sample_label} live={:?}",
                    live_pointer_position(),
                ),
            );

            if samples >= 8 {
                glib::ControlFlow::Break
            } else {
                glib::ControlFlow::Continue
            }
        });

        glib::Propagation::Proceed
    });

    let leave_app = app.clone();
    let leave_label = label.to_string();

    widget.connect_leave_notify_event(move |_widget, _event| {
        if let Ok(mut positions) = leave_app.state::<AppState>().overlay_pointer.lock() {
            positions.remove(&leave_label);
        }

        crate::commands::debug::log_debug_line(
            &leave_app,
            "overlay-pointer",
            &format!("leave {leave_label}"),
        );

        glib::Propagation::Proceed
    });

    if let Some(container) = widget.downcast_ref::<gtk::Container>() {
        for child in container.children() {
            connect_crossing_events(app, label, child);
        }
    }
}

/// GDK's own idea of where the pointer is, for diagnostics only.
///
/// Reported next to each crossing event so a stale coordinate can be told apart
/// from a fresh one without guessing.
#[cfg(target_os = "linux")]
fn live_pointer_position() -> Option<(i32, i32)> {
    use gdk::prelude::{DeviceExt, SeatExt};

    let display = gdk::Display::default()?;
    let pointer = display.default_seat()?.pointer()?;
    let (window, x, y) = pointer.window_at_position();

    window.map(|_| (x, y))
}

/// Which overlay window the pointer is inside, and where inside it, or `None`
/// when the pointer is elsewhere.
///
/// Answers from the crossing events recorded by [`watch_overlay_pointer`], which
/// are the only pointer source that is correct on Wayland *and* survives the
/// overlay windows being hidden and reused between captures. Because at most one
/// window can hold the pointer, the answer also settles which monitor owns the
/// hint, so the caller needs no election of its own.
#[tauri::command]
pub fn get_overlay_pointer_owner(
    app: tauri::AppHandle,
) -> Result<Option<OverlayPointerOwner>, String> {
    #[cfg(target_os = "linux")]
    {
        use crate::state::AppState;
        use gtk::prelude::WidgetExt;
        use tauri::Manager;

        let entries: Vec<(String, (f64, f64))> = app
            .state::<AppState>()
            .overlay_pointer
            .lock()
            .map(|positions| {
                positions
                    .iter()
                    .map(|(label, position)| (label.clone(), *position))
                    .collect()
            })
            .unwrap_or_default();

        for (label, (x, y)) in entries {
            let Some(window) = app.get_webview_window(&label) else {
                continue;
            };
            let Ok(gtk_window) = window.gtk_window() else {
                continue;
            };
            let Some(gdk_window) = gtk_window.window() else {
                continue;
            };

            // A window that is not on screen cannot hold the pointer, whatever
            // the last crossing event said.
            if !gdk_window.is_visible() {
                continue;
            }

            let width = f64::from(gdk_window.width());
            let height = f64::from(gdk_window.height());

            if width <= 0.0 || height <= 0.0 {
                continue;
            }

            let live = live_pointer_position();
            let drifted = live
                .map(|(live_x, live_y)| {
                    (f64::from(live_x) - x).abs() > 2.0 || (f64::from(live_y) - y).abs() > 2.0
                })
                .unwrap_or(false);

            println!(
                "[LuminaShot][overlay-pointer] owner={label} x={x:.0} y={y:.0} size={width:.0}x{height:.0} live={live:?} drifted={drifted}"
            );

            return Ok(Some(OverlayPointerOwner {
                label,
                x,
                y,
                width,
                height,
            }));
        }

        Ok(None)
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Ok(None)
    }
}

#[tauri::command]
pub fn ping() -> String {
    println!("[LuminaShot][capture] ping");
    "pong".into()
}

#[tauri::command]
pub fn list_monitors() -> Result<Vec<MonitorInfo>, String> {
    println!("[LuminaShot][capture] list_monitors");
    list_monitors_native().map_err(|error| {
        println!("[LuminaShot][capture] list_monitors error={}", error);
        error
    })
}

#[tauri::command]
pub fn list_capture_overlay_monitors(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<Vec<crate::models::CaptureOverlayMonitor>, String> {
    use crate::models::{CaptureOverlayMonitor, CaptureViewport};
    let monitors = list_monitors_native()?;
    if cfg!(any(target_os = "windows", target_os = "linux")) {
        return map_monitor_viewports(
            monitors,
            CaptureViewport {
                x,
                y,
                width,
                height,
            },
            cfg!(target_os = "linux"),
        );
    }
    Ok(monitors
        .into_iter()
        .map(|monitor| CaptureOverlayMonitor {
            viewport: CaptureViewport {
                x: monitor.x - x,
                y: monitor.y - y,
                width: monitor.width,
                height: monitor.height,
            },
            monitor,
        })
        .collect())
}

#[cfg(target_os = "windows")]
#[tauri::command]
pub async fn capture_fullscreen(app: tauri::AppHandle) -> Result<CapturePayload, String> {
    // GPU readback and file IO must not block the window message loop.
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        capture_fullscreen_inner(&app, &app.state::<AppState>())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
pub fn capture_fullscreen(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<CapturePayload, String> {
    // Preserve GTK/portal capture's original thread on Linux.
    capture_fullscreen_inner(&app, &state)
}

fn capture_fullscreen_inner(
    app: &tauri::AppHandle,
    state: &AppState,
) -> Result<CapturePayload, String> {
    let started_at = std::time::Instant::now();
    crate::commands::debug::log_debug_line(&app, "capture", "capture_fullscreen start");
    let workspace = capture_workspace().map_err(|error| {
        crate::commands::debug::log_debug_line(
            &app,
            "capture",
            &format!("capture_fullscreen error={error}"),
        );
        error
    })?;
    let payload = build_workspace_payload(&workspace.stored);

    let mut latest_capture = state
        .latest_workspace_capture
        .lock()
        .map_err(|_| "Falha ao adquirir o estado de captura.".to_string())?;

    *latest_capture = Some(workspace.stored);

    // The frontend consumes the image from disk via the asset protocol URL;
    // drop the in-memory copy now to free RAM.
    if let Some(stored) = latest_capture.as_mut() {
        stored.clear_image();
    }

    crate::commands::debug::log_debug_line(
        &app,
        "capture",
        &format!(
            "capture_fullscreen success id={} size={}x{} elapsed_ms={}",
            payload.id,
            payload.width,
            payload.height,
            started_at.elapsed().as_millis()
        ),
    );
    Ok(payload)
}

#[tauri::command]
pub fn get_latest_capture(state: State<'_, AppState>) -> Result<Option<CapturePayload>, String> {
    println!("[LuminaShot][capture] get_latest_capture");
    let latest_capture = state
        .latest_workspace_capture
        .lock()
        .map_err(|_| "Falha ao adquirir o estado de captura.".to_string())?;

    Ok(latest_capture.as_ref().map(build_workspace_payload))
}

#[tauri::command]
pub fn capture_region(
    app: tauri::AppHandle,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    state: State<'_, AppState>,
) -> Result<CapturePayload, String> {
    crate::commands::debug::log_debug_line(
        &app,
        "capture",
        &format!("capture_region start x={x} y={y} w={width} h={height}"),
    );
    let mut latest_capture = state
        .latest_workspace_capture
        .lock()
        .map_err(|_| "Falha ao adquirir o estado de captura.".to_string())?;

    if latest_capture.is_none() {
        *latest_capture = Some(capture_workspace()?.stored);
    }

    let stored_capture = latest_capture
        .as_ref()
        .ok_or_else(|| "Nenhuma captura base esta disponivel.".to_string())?;

    let image = crop_workspace_capture(stored_capture, x, y, width, height).map_err(|error| {
        crate::commands::debug::log_debug_line(
            &app,
            "capture",
            &format!("capture_region crop error={error}"),
        );
        error
    })?;

    let payload = build_payload(&image, CaptureMode::Region, x, y).map_err(|error| {
        crate::commands::debug::log_debug_line(
            &app,
            "capture",
            &format!("capture_region build error={error}"),
        );
        error
    })?;

    // Drop the in-memory workspace buffer only after the payload is safely
    // built — the frontend reads the cropped image from disk and any later
    // crop re-reads the workspace via image_path.
    if let Some(stored) = latest_capture.as_mut() {
        stored.clear_image();
    }

    crate::commands::debug::log_debug_line(
        &app,
        "capture",
        &format!(
            "capture_region success id={} size={}x{}",
            payload.id, payload.width, payload.height
        ),
    );
    Ok(payload)
}

#[tauri::command]
pub fn capture_active_window(app: tauri::AppHandle) -> Result<CapturePayload, String> {
    crate::commands::debug::log_debug_line(&app, "capture", "capture_active_window start");
    let payload = capture_active_window_native().map_err(|error| {
        crate::commands::debug::log_debug_line(
            &app,
            "capture",
            &format!("capture_active_window error={error}"),
        );
        error
    })?;
    crate::commands::debug::log_debug_line(
        &app,
        "capture",
        &format!(
            "capture_active_window success id={} size={}x{}",
            payload.id, payload.width, payload.height
        ),
    );
    Ok(payload)
}

#[tauri::command]
pub fn capture_monitor(app: tauri::AppHandle, monitor_id: u32) -> Result<CapturePayload, String> {
    crate::commands::debug::log_debug_line(
        &app,
        "capture",
        &format!("capture_monitor start monitor_id={monitor_id}"),
    );

    let workspace = capture_workspace()?;
    let stored_capture = &workspace.stored;
    let cropped = (|| {
        let viewport = list_capture_overlay_monitors(
            stored_capture.virtual_x,
            stored_capture.virtual_y,
            stored_capture.width,
            stored_capture.height,
        )?
        .into_iter()
        .find(|item| item.monitor.id == monitor_id)
        .ok_or_else(|| format!("Monitor {monitor_id} nao encontrado."))?
        .viewport;
        let x = stored_capture.virtual_x + viewport.x;
        let y = stored_capture.virtual_y + viewport.y;
        let image = crop_workspace_capture(stored_capture, x, y, viewport.width, viewport.height)?;
        Ok((image, x, y))
    })();
    let _ = std::fs::remove_file(&stored_capture.image_path);
    let (image, x, y) = cropped.map_err(|error: String| {
        crate::commands::debug::log_debug_line(
            &app,
            "capture",
            &format!("capture_monitor crop error={error}"),
        );
        error
    })?;

    let payload = build_payload(&image, CaptureMode::Monitor, x, y).map_err(|error| {
        crate::commands::debug::log_debug_line(
            &app,
            "capture",
            &format!("capture_monitor build error={error}"),
        );
        error
    })?;

    crate::commands::debug::log_debug_line(
        &app,
        "capture",
        &format!(
            "capture_monitor success id={} monitor_id={} size={}x{}",
            payload.id, monitor_id, payload.width, payload.height
        ),
    );

    Ok(payload)
}
