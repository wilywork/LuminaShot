use std::{mem, ptr::NonNull};

use scopeguard::{guard, ScopeGuard};
use windows::Win32::{
    Foundation::GetLastError,
    Graphics::Gdi::{
        BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush,
        SelectObject, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ, SRCCOPY,
    },
};

/// An owned, CPU-readable bitmap. Keep it on the thread that created its DC.
/// GDI writes directly into these pixels, avoiding the GetDIBits copy.
pub(in crate::platform::windows) struct DesktopBitmap {
    dc: HDC,
    bitmap: HBITMAP,
    previous_object: HGDIOBJ,
    pixels: NonNull<u8>,
    byte_len: usize,
    pub width: i32,
    pub height: i32,
}

impl DesktopBitmap {
    pub fn new(screen_dc: Option<HDC>, width: i32, height: i32) -> Result<Self, String> {
        let byte_len = (width as u64)
            .checked_mul(height as u64)
            .and_then(|pixels| pixels.checked_mul(4))
            .filter(|bytes| *bytes <= (u32::MAX - 54) as u64 && *bytes <= isize::MAX as u64);
        if width <= 0 || height <= 0 || byte_len.is_none() {
            return Err("A captura nativa recebeu uma area invalida.".into());
        }
        let byte_len = byte_len.unwrap() as usize;

        unsafe {
            let dc = CreateCompatibleDC(screen_dc);
            if dc.is_invalid() {
                return Err(format!("CreateCompatibleDC falhou: {:?}", GetLastError()));
            }
            let dc = guard(dc, |dc| {
                let _ = DeleteDC(dc);
            });
            let bitmap_info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height,
                    biPlanes: 1,
                    biBitCount: 32,
                    biSizeImage: byte_len as u32,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut pixels = std::ptr::null_mut();
            let bitmap = CreateDIBSection(
                screen_dc,
                &bitmap_info,
                DIB_RGB_COLORS,
                &mut pixels,
                None,
                0,
            )
            .map_err(|error| format!("CreateDIBSection falhou: {error}"))?;
            let bitmap = guard(bitmap, |bitmap| {
                let _ = DeleteObject(bitmap.into());
            });
            let pixels = NonNull::new(pixels.cast::<u8>())
                .ok_or("CreateDIBSection nao retornou os pixels da captura.")?;
            let previous_object = SelectObject(*dc, (*bitmap).into());
            if previous_object.is_invalid() {
                return Err(format!("SelectObject falhou: {:?}", GetLastError()));
            }

            Ok(Self {
                dc: ScopeGuard::into_inner(dc),
                bitmap: ScopeGuard::into_inner(bitmap),
                previous_object,
                pixels,
                byte_len,
                width,
                height,
            })
        }
    }

    pub fn capture_from(&mut self, screen_dc: HDC, x: i32, y: i32) -> Result<&[u8], String> {
        unsafe {
            // Gaps between monitors may not be written by BitBlt. Clear them
            // so a display rearrangement cannot expose pixels from last time.
            std::ptr::write_bytes(self.pixels.as_ptr(), 0, self.byte_len);
            BitBlt(
                self.dc,
                0,
                0,
                self.width,
                self.height,
                Some(screen_dc),
                x,
                y,
                SRCCOPY,
            )
            .map_err(|error| format!("BitBlt falhou: {error}"))?;
            // GDI batches drawing. Flush before reading the DIB pointer, as
            // required by CreateDIBSection; otherwise pixels can be stale.
            if !GdiFlush().as_bool() {
                return Err(format!("GdiFlush falhou: {:?}", GetLastError()));
            }
            // The DIB owns this allocation until Drop. The mutable borrow of
            // self prevents another capture while the caller reads the slice.
            Ok(std::slice::from_raw_parts(
                self.pixels.as_ptr(),
                self.byte_len,
            ))
        }
    }

    pub fn record_region(
        &mut self,
        screen: HDC,
        region: windows::Win32::Foundation::RECT,
    ) -> Result<&[u8], String> {
        use windows::Win32::{
            Graphics::Gdi::{SetBrushOrgEx, SetStretchBltMode, StretchBlt, HALFTONE},
            UI::WindowsAndMessaging::{
                DrawIconEx, GetCursorInfo, GetIconInfo, CURSORINFO, CURSOR_SHOWING, DI_NORMAL,
                ICONINFO,
            },
        };
        let width = region.right - region.left;
        let height = region.bottom - region.top;
        unsafe {
            std::ptr::write_bytes(self.pixels.as_ptr(), 0, self.byte_len);
            if (width, height) == (self.width, self.height) {
                BitBlt(
                    self.dc,
                    0,
                    0,
                    self.width,
                    self.height,
                    Some(screen),
                    region.left,
                    region.top,
                    SRCCOPY,
                )
                .map_err(|error| format!("Falha ao ler a região da tela: {error}"))?;
            } else {
                SetStretchBltMode(self.dc, HALFTONE);
                let _ = SetBrushOrgEx(self.dc, 0, 0, None);
                if !StretchBlt(
                    self.dc,
                    0,
                    0,
                    self.width,
                    self.height,
                    Some(screen),
                    region.left,
                    region.top,
                    width,
                    height,
                    SRCCOPY,
                )
                .as_bool()
                {
                    return Err(format!(
                        "Falha ao redimensionar a região da tela: {:?}",
                        GetLastError()
                    ));
                }
            }

            let mut cursor = CURSORINFO {
                cbSize: mem::size_of::<CURSORINFO>() as u32,
                ..Default::default()
            };
            if GetCursorInfo(&mut cursor).is_ok() && cursor.flags == CURSOR_SHOWING {
                let mut icon = ICONINFO::default();
                if GetIconInfo(cursor.hCursor.into(), &mut icon).is_ok() {
                    let x = cursor.ptScreenPos.x - region.left - icon.xHotspot as i32;
                    let y = cursor.ptScreenPos.y - region.top - icon.yHotspot as i32;
                    // DrawIconEx clips at the edge of the bitmap, including when
                    // only a portion of the pointer enters the selected region.
                    let x = (i64::from(x) * i64::from(self.width) / i64::from(width)) as i32;
                    let y = (i64::from(y) * i64::from(self.height) / i64::from(height)) as i32;
                    let _ = DrawIconEx(
                        self.dc,
                        x,
                        y,
                        cursor.hCursor.into(),
                        0,
                        0,
                        0,
                        None,
                        DI_NORMAL,
                    );
                    if !icon.hbmColor.is_invalid() {
                        let _ = DeleteObject(icon.hbmColor.into());
                    }
                    if !icon.hbmMask.is_invalid() {
                        let _ = DeleteObject(icon.hbmMask.into());
                    }
                }
            }
            if !GdiFlush().as_bool() {
                return Err(format!("Falha ao atualizar o quadro: {:?}", GetLastError()));
            }
            Ok(std::slice::from_raw_parts(
                self.pixels.as_ptr(),
                self.byte_len,
            ))
        }
    }
}

impl Drop for DesktopBitmap {
    fn drop(&mut self) {
        unsafe {
            // A bitmap must be deselected before it can be deleted.
            SelectObject(self.dc, self.previous_object);
            let _ = DeleteObject(self.bitmap.into());
            let _ = DeleteDC(self.dc);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_empty_negative_and_overflowing_dimensions() {
        for (width, height) in [(0, 1), (1, 0), (-1, 1), (1, -1), (i32::MAX, 2)] {
            assert!(DesktopBitmap::new(None, width, height).is_err());
        }
    }

    #[test]
    fn reused_bitmap_returns_fresh_pixels_in_top_down_bgra_order() {
        let source = DesktopBitmap::new(None, 2, 2).unwrap();
        let mut target = DesktopBitmap::new(None, 2, 2).unwrap();
        let pointer = target.pixels;
        for colors in [
            [0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0],
            [
                20, 30, 40, 0, 50, 60, 70, 0, 80, 90, 100, 0, 110, 120, 130, 0,
            ],
        ] {
            unsafe {
                std::slice::from_raw_parts_mut(source.pixels.as_ptr(), 16).copy_from_slice(&colors);
            }
            let actual = target.capture_from(source.dc, 0, 0).unwrap();
            // BI_RGB's unused alpha byte is unspecified; compare RGB only.
            for (actual, expected) in actual.chunks_exact(4).zip(colors.chunks_exact(4)) {
                assert_eq!(&actual[..3], &expected[..3]);
            }
            assert_eq!(target.pixels, pointer);
        }
    }

    #[test]
    fn replacing_and_dropping_bitmaps_releases_gdi_handles() {
        use windows::Win32::System::Threading::{
            GetCurrentProcess, GetGuiResources, GR_GDIOBJECTS,
        };
        drop(DesktopBitmap::new(None, 1, 1).unwrap());
        unsafe {
            let before = GetGuiResources(GetCurrentProcess(), GR_GDIOBJECTS);
            for size in 1..100 {
                let bitmap = DesktopBitmap::new(None, size, size + 1).unwrap();
                assert_eq!((bitmap.width, bitmap.height), (size, size + 1));
                drop(bitmap);
            }
            let after = GetGuiResources(GetCurrentProcess(), GR_GDIOBJECTS);
            assert_eq!(after, before, "capture buffers leaked GDI handles");
        }
    }
}
