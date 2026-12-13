use image::{
    codecs::png::{CompressionType, FilterType, PngEncoder},
    ExtendedColorType, ImageEncoder, RgbaImage,
};
use scopeguard::guard;
use std::{
    cell::RefCell,
    io::Write,
    mem,
    sync::atomic::{AtomicU64, Ordering},
};
use windows::Win32::{
    Foundation::{GetLastError, RECT},
    Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits,
        GetWindowDC, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS,
        HBITMAP, SRCCOPY,
    },
    UI::WindowsAndMessaging::{
        GetDesktopWindow, GetForegroundWindow, GetSystemMetrics, GetWindowRect, IsWindowVisible,
        SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
    },
};

use crate::platform::{NativeWindowCapture, NativeWorkspaceCapture};

pub(super) mod dib;
use dib::DesktopBitmap;
mod dxgi;
mod worker;

pub use worker::{capture_virtual_screen, warm_up};

thread_local! {
    // Cache storage, never the screenshot: every click still calls BitBlt.
    // GDI handles remain on their creating thread and resize with the desktop.
    static DESKTOP_BITMAP: RefCell<Option<DesktopBitmap>> = const { RefCell::new(None) };
}

fn bgra_to_rgba(mut buffer: Vec<u8>) -> Vec<u8> {
    let (chunks, _) = buffer.as_chunks_mut::<4>();
    for pixel in chunks {
        pixel.swap(0, 2);
        if pixel[3] == 0 {
            pixel[3] = 255;
        }
    }

    buffer
}

fn capture_region_rgba(x: i32, y: i32, width: i32, height: i32) -> Result<RgbaImage, String> {
    if width <= 0 || height <= 0 {
        return Err("A captura nativa recebeu uma area invalida.".into());
    }

    unsafe {
        let desktop = GetDesktopWindow();
        let screen_dc = GetWindowDC(Some(desktop));

        if screen_dc.is_invalid() {
            return Err(format!("GetWindowDC falhou: {:?}", GetLastError()));
        }

        let screen_dc = guard(screen_dc, |dc| {
            if ReleaseDC(Some(desktop), dc) != 1 {
                eprintln!("ReleaseDC falhou: {:?}", GetLastError());
            }
        });

        let memory_dc = CreateCompatibleDC(Some(*screen_dc));

        if memory_dc.is_invalid() {
            return Err(format!("CreateCompatibleDC falhou: {:?}", GetLastError()));
        }

        let memory_dc = guard(memory_dc, |dc| {
            if !DeleteDC(dc).as_bool() {
                eprintln!("DeleteDC falhou: {:?}", GetLastError());
            }
        });

        let bitmap = CreateCompatibleBitmap(*screen_dc, width, height);

        if bitmap.is_invalid() {
            return Err(format!(
                "CreateCompatibleBitmap falhou: {:?}",
                GetLastError()
            ));
        }

        let bitmap = guard(bitmap, |handle: HBITMAP| {
            if !DeleteObject(handle.into()).as_bool() {
                eprintln!("DeleteObject falhou: {:?}", GetLastError());
            }
        });

        let previous_object = SelectObject(*memory_dc, (*bitmap).into());

        BitBlt(
            *memory_dc,
            0,
            0,
            width,
            height,
            Some(*screen_dc),
            x,
            y,
            SRCCOPY,
        )
        .map_err(|error| format!("BitBlt falhou: {error}"))?;

        let mut bitmap_info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: 0,
                biSizeImage: (width * height * 4) as u32,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut buffer = vec![0u8; (width * height * 4) as usize];

        let rows_copied = GetDIBits(
            *memory_dc,
            *bitmap,
            0,
            height as u32,
            Some(buffer.as_mut_ptr().cast()),
            &mut bitmap_info,
            DIB_RGB_COLORS,
        );

        SelectObject(*memory_dc, previous_object);

        if rows_copied == 0 {
            return Err(format!("GetDIBits falhou: {:?}", GetLastError()));
        }

        RgbaImage::from_raw(width as u32, height as u32, bgra_to_rgba(buffer))
            .ok_or_else(|| "Nao foi possivel montar a imagem RGBA da captura.".to_string())
    }
}

fn encode_preview_png(width: i32, height: i32, pixels: &[u8]) -> Result<Vec<u8>, String> {
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|n| n.checked_mul(4));
    if width <= 0 || height <= 0 || expected != Some(pixels.len()) {
        return Err("Buffer invalido para a imagem de captura.".into());
    }
    // Desktop alpha is unspecified in GDI/DXGI. Encode opaque RGB directly,
    // preserving every color while reducing transfer size and decode work.
    let mut rgb = Vec::with_capacity(pixels.len() / 4 * 3);
    for bgra in pixels.chunks_exact(4) {
        rgb.extend_from_slice(&[bgra[2], bgra[1], bgra[0]]);
    }
    let mut encoded = Vec::new();
    PngEncoder::new_with_quality(&mut encoded, CompressionType::Fast, FilterType::Sub)
        .write_image(&rgb, width as u32, height as u32, ExtendedColorType::Rgb8)
        .map_err(|e| format!("Falha ao codificar a captura: {e}"))?;
    Ok(encoded)
}

/// Compatibility backend, also exposed for the comparative benchmark.
pub fn capture_virtual_screen_gdi() -> Result<NativeWorkspaceCapture, String> {
    unsafe {
        let virtual_x = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let virtual_y = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let height = GetSystemMetrics(SM_CYVIRTUALSCREEN);

        if width <= 0 || height <= 0 {
            return Err("O Windows retornou um desktop virtual invalido.".into());
        }

        // Reacquire the screen DC so display/device changes are reflected even
        // when the virtual desktop keeps the same dimensions.
        let desktop = GetDesktopWindow();
        let screen_dc = GetWindowDC(Some(desktop));
        if screen_dc.is_invalid() {
            return Err(format!("GetWindowDC falhou: {:?}", GetLastError()));
        }
        let screen_dc = guard(screen_dc, |dc| {
            ReleaseDC(Some(desktop), dc);
        });

        let image_path = DESKTOP_BITMAP.with(|slot| -> Result<String, String> {
            let mut cached = slot.borrow_mut();
            if !cached
                .as_ref()
                .is_some_and(|bitmap| bitmap.width == width && bitmap.height == height)
            {
                // Release the old allocation before allocating a new desktop.
                *cached = None;
                *cached = Some(DesktopBitmap::new(Some(*screen_dc), width, height)?);
            }

            let result = (|| {
                let pixels = cached
                    .as_mut()
                    .unwrap()
                    .capture_from(*screen_dc, virtual_x, virtual_y)?;
                write_bgra_capture(width, height, pixels)
            })();
            if result.is_err() {
                // A changed/invalid device must not poison subsequent captures.
                *cached = None;
            }
            result
        })?;

        Ok(NativeWorkspaceCapture {
            image: None,
            image_path: Some(image_path),
            virtual_x,
            virtual_y,
            width: width as u32,
            height: height as u32,
        })
    }
}

fn write_bgra_capture(width: i32, height: i32, pixels: &[u8]) -> Result<String, String> {
    let encoded = encode_preview_png(width, height, pixels)?;
    static CAPTURE_SEQUENCE: AtomicU64 = AtomicU64::new(0);
    let capture_id = format!(
        "full-screen-{}-{}-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis(),
        std::process::id(),
        CAPTURE_SEQUENCE.fetch_add(1, Ordering::Relaxed),
    );
    let directory = crate::capture::captures_dir();
    std::fs::create_dir_all(&directory)
        .map_err(|e| format!("Falha ao preparar a pasta temporaria: {e}"))?;
    let path = directory.join(format!("{capture_id}.png"));
    // A timed-out GPU capture may finish while its GDI fallback writes. They
    // must never share a file, including within the same clock millisecond.
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| format!("Falha ao criar a captura temporaria: {e}"))?;
    let written = file.write_all(&encoded);
    drop(file);
    if let Err(e) = written {
        let _ = std::fs::remove_file(&path);
        return Err(format!("Falha ao gravar a captura temporaria: {e}"));
    }
    Ok(path.to_string_lossy().into_owned())
}

pub fn capture_foreground_window() -> Result<NativeWindowCapture, String> {
    unsafe {
        let hwnd = GetForegroundWindow();

        if hwnd.is_invalid() {
            return Err("Nenhuma janela em foco foi encontrada no Windows.".into());
        }

        if !IsWindowVisible(hwnd).as_bool() {
            return Err("A janela em foco nao esta visivel para captura.".into());
        }

        let mut rect = RECT::default();
        GetWindowRect(hwnd, &mut rect).map_err(|error| format!("GetWindowRect falhou: {error}"))?;

        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;

        if width <= 0 || height <= 0 {
            return Err("A janela em foco retornou dimensoes invalidas.".into());
        }

        let image = capture_region_rgba(rect.left, rect.top, width, height)?;

        Ok(NativeWindowCapture {
            image,
            x: rect.left,
            y: rect.top,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrent_gpu_and_fallback_writes_have_independent_files() {
        let captures: Vec<_> = (0..16u8)
            .map(|color| {
                std::thread::spawn(move || {
                    let pixels = [color, 20, 30, 255];
                    let path = write_bgra_capture(1, 1, &pixels).unwrap();
                    (path, color)
                })
            })
            .collect();
        let captures: Vec<_> = captures.into_iter().map(|t| t.join().unwrap()).collect();
        let paths: std::collections::HashSet<_> = captures.iter().map(|(path, _)| path).collect();
        assert_eq!(paths.len(), captures.len());
        for (path, color) in captures {
            let image = image::open(&path).unwrap().to_rgba8();
            std::fs::remove_file(path).unwrap();
            assert_eq!(image.get_pixel(0, 0).0, [30, 20, color, 255]);
        }
    }

    #[test]
    fn preview_png_preserves_odd_width_top_down_pixels_and_opaque_colors() {
        let png = encode_preview_png(
            3,
            2,
            &[
                0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 40, 50, 60, 0, 70, 80, 90, 0, 100, 110,
                120, 0,
            ],
        )
        .unwrap();
        let decoded = image::load_from_memory_with_format(&png, image::ImageFormat::Png)
            .unwrap()
            .to_rgba8();
        assert_eq!(decoded.dimensions(), (3, 2));
        assert_eq!(decoded.get_pixel(0, 0).0, [255, 0, 0, 255]);
        assert_eq!(decoded.get_pixel(1, 0).0, [0, 255, 0, 255]);
        assert_eq!(decoded.get_pixel(2, 0).0, [0, 0, 255, 255]);
        assert_eq!(decoded.get_pixel(0, 1).0, [60, 50, 40, 255]);
        assert_eq!(decoded.get_pixel(2, 1).0, [120, 110, 100, 255]);
    }

    #[test]
    fn preview_png_rejects_invalid_dimensions_and_incomplete_pixels() {
        assert!(encode_preview_png(0, 1, &[]).is_err());
        assert!(encode_preview_png(-1, 1, &[]).is_err());
        assert!(encode_preview_png(2, 1, &[0; 4]).is_err());
        assert!(encode_preview_png(1, 1, &[0; 5]).is_err());
    }
}
