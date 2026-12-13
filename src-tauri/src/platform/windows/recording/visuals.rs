use std::{mem::size_of, sync::OnceLock};

use windows::{
    core::w,
    Win32::{
        Foundation::{GetLastError, COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, RECT, WPARAM},
        Graphics::Gdi::{
            BeginPaint, CreateFontW, CreateRoundRectRgn, DeleteObject, DrawTextW, EndPaint,
            FillRect, GetMonitorInfoW, GetStockObject, InvalidateRect, MonitorFromRect,
            SelectObject, SetBkMode, SetDCBrushColor, SetTextColor, SetWindowRgn, UpdateWindow,
            CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, DC_BRUSH, DEFAULT_CHARSET, DEFAULT_PITCH,
            DT_CENTER, DT_SINGLELINE, DT_VCENTER, FW_SEMIBOLD, HBRUSH, HDC, MONITORINFO,
            MONITOR_DEFAULTTONEAREST, OUT_DEFAULT_PRECIS, PAINTSTRUCT, TRANSPARENT,
        },
        System::LibraryLoader::GetModuleHandleW,
        UI::WindowsAndMessaging::{
            CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetClientRect,
            GetWindowLongPtrW, PeekMessageW, RegisterClassW, SetLayeredWindowAttributes,
            SetWindowDisplayAffinity, SetWindowLongPtrW, SetWindowPos, TranslateMessage,
            GWLP_USERDATA, HWND_TOPMOST, LWA_ALPHA, MSG, PM_REMOVE, SWP_NOACTIVATE, SWP_NOMOVE,
            SWP_NOSIZE, SWP_SHOWWINDOW, WDA_EXCLUDEFROMCAPTURE, WM_PAINT, WNDCLASSW, WS_EX_LAYERED,
            WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP,
        },
    },
};

const BORDER: i32 = 4;
const CLASS: windows::core::PCWSTR = w!("LuminaShotRecordingVisual");
const ACTIVE: COLORREF = COLORREF(0x00ffb2c9);
const PAUSED: COLORREF = COLORREF(0x0073c8ff);
const DARK: COLORREF = COLORREF(0x002a1c21);

pub(super) struct Outline(Vec<VisualWindow>);

impl Outline {
    pub(super) fn show(region: RECT) -> Result<Self, String> {
        let mut windows = Vec::with_capacity(4);
        for edge in outline_edges(region) {
            let window = VisualWindow::new(edge)?;
            window.show()?;
            windows.push(window);
        }
        Ok(Self(windows))
    }

    pub(super) fn set_paused(&self, paused: bool) {
        for window in &self.0 {
            window.repaint(if paused { -1 } else { 0 });
        }
    }
}

fn outline_edges(region: RECT) -> [RECT; 4] {
    let inner_top = region.top + BORDER;
    let inner_bottom = region.bottom - BORDER;
    [
        RECT {
            bottom: inner_top,
            ..region
        },
        RECT {
            top: inner_bottom,
            ..region
        },
        RECT {
            top: inner_top,
            bottom: inner_bottom,
            right: region.left + BORDER,
            ..region
        },
        RECT {
            top: inner_top,
            bottom: inner_bottom,
            left: region.right - BORDER,
            ..region
        },
    ]
}

pub(super) struct CountdownBadge(VisualWindow);

impl CountdownBadge {
    pub(super) fn show(region: RECT) -> Result<Self, String> {
        let mut monitor = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let mut available = region;
        unsafe {
            let display = MonitorFromRect(&region, MONITOR_DEFAULTTONEAREST);
            if GetMonitorInfoW(display, &mut monitor).as_bool() {
                let bounds = monitor.rcMonitor;
                available = RECT {
                    left: region.left.max(bounds.left),
                    top: region.top.max(bounds.top),
                    right: region.right.min(bounds.right),
                    bottom: region.bottom.min(bounds.bottom),
                };
            }
        }
        let width = available.right - available.left;
        let height = available.bottom - available.top;
        let size = (width.min(height) - 2 * BORDER).clamp(16, 88);
        let left = available.left + (width - size) / 2;
        let top = available.top + (height - size) / 2;
        let window = VisualWindow::new(RECT {
            left,
            top,
            right: left + size,
            bottom: top + size,
        })?;
        unsafe {
            let rounding = CreateRoundRectRgn(0, 0, size + 1, size + 1, 20, 20);
            if !rounding.is_invalid() && SetWindowRgn(window.0, Some(rounding), false) == 0 {
                let _ = DeleteObject(rounding.into());
            }
        }
        window.repaint(3);
        window.show()?;
        Ok(Self(window))
    }

    pub(super) fn set_seconds(&self, seconds: u8) {
        self.0.repaint(isize::from(seconds));
    }
}

// The recorder owns these HWNDs on its worker thread. Keeping them layered and
// click-through lets the user work inside the region. The GDI recorder uses
// SRCCOPY without CAPTUREBLT, and display affinity also excludes them from
// capture APIs that otherwise include layered surfaces.
struct VisualWindow(HWND);

impl VisualWindow {
    fn new(bounds: RECT) -> Result<Self, String> {
        let instance = unsafe { GetModuleHandleW(None) }.map_err(|error| error.to_string())?;
        static REGISTERED: OnceLock<Result<(), String>> = OnceLock::new();
        REGISTERED
            .get_or_init(|| unsafe {
                let class = WNDCLASSW {
                    lpfnWndProc: Some(draw_window),
                    hInstance: HINSTANCE(instance.0),
                    lpszClassName: CLASS,
                    ..Default::default()
                };
                if RegisterClassW(&class) == 0 {
                    Err(format!("{:?}", GetLastError()))
                } else {
                    Ok(())
                }
            })
            .as_ref()
            .map_err(|error| format!("Falha ao preparar o contorno da gravação: {error}"))?;
        unsafe {
            let window = Self(
                CreateWindowExW(
                    WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                    CLASS,
                    w!(""),
                    WS_POPUP,
                    bounds.left,
                    bounds.top,
                    bounds.right - bounds.left,
                    bounds.bottom - bounds.top,
                    None,
                    None,
                    Some(HINSTANCE(instance.0)),
                    None,
                )
                .map_err(|error| format!("Falha ao criar o contorno da gravação: {error}"))?,
            );
            SetLayeredWindowAttributes(window.0, COLORREF(0), 255, LWA_ALPHA)
                .map_err(|error| format!("Falha ao exibir o contorno da gravação: {error}"))?;
            let _ = SetWindowDisplayAffinity(window.0, WDA_EXCLUDEFROMCAPTURE);
            Ok(window)
        }
    }

    fn show(&self) -> Result<(), String> {
        unsafe {
            SetWindowPos(
                self.0,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            )
            .map_err(|error| format!("Falha ao mostrar a área da gravação: {error}"))?;
            let _ = InvalidateRect(Some(self.0), None, false);
            let _ = UpdateWindow(self.0);
        }
        Ok(())
    }

    fn repaint(&self, value: isize) {
        unsafe {
            SetWindowLongPtrW(self.0, GWLP_USERDATA, value);
            let _ = InvalidateRect(Some(self.0), None, false);
            let _ = UpdateWindow(self.0);
        }
    }
}

impl Drop for VisualWindow {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyWindow(self.0);
        }
    }
}

pub(super) fn dispatch_messages() {
    unsafe {
        let mut message = MSG::default();
        while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
}

unsafe extern "system" fn draw_window(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if message != WM_PAINT {
        return DefWindowProcW(window, message, wparam, lparam);
    }
    let mut paint = PAINTSTRUCT::default();
    let dc = BeginPaint(window, &mut paint);
    let mut bounds = RECT::default();
    if GetClientRect(window, &mut bounds).is_ok() {
        let brush = HBRUSH(GetStockObject(DC_BRUSH).0);
        SetDCBrushColor(dc, DARK);
        FillRect(dc, &bounds, brush);
        let value = GetWindowLongPtrW(window, GWLP_USERDATA);
        if value > 0 {
            draw_number(dc, bounds, value as u8);
        } else {
            draw_dashes(dc, bounds, brush, if value == -1 { PAUSED } else { ACTIVE });
        }
    }
    let _ = EndPaint(window, &paint);
    LRESULT(0)
}

unsafe fn draw_number(dc: HDC, mut bounds: RECT, seconds: u8) {
    let font = CreateFontW(
        -bounds.bottom * 5 / 8,
        0,
        0,
        0,
        FW_SEMIBOLD.0 as i32,
        0,
        0,
        0,
        DEFAULT_CHARSET,
        OUT_DEFAULT_PRECIS,
        CLIP_DEFAULT_PRECIS,
        CLEARTYPE_QUALITY,
        DEFAULT_PITCH.0 as u32,
        w!("Segoe UI"),
    );
    let previous = SelectObject(dc, font.into());
    SetBkMode(dc, TRANSPARENT);
    SetTextColor(dc, ACTIVE);
    let mut numeral = [u16::from(b'0' + seconds)];
    DrawTextW(
        dc,
        &mut numeral,
        &mut bounds,
        DT_CENTER | DT_VCENTER | DT_SINGLELINE,
    );
    if !previous.is_invalid() {
        SelectObject(dc, previous);
    }
    let _ = DeleteObject(font.into());
}

unsafe fn draw_dashes(dc: HDC, bounds: RECT, brush: HBRUSH, color: COLORREF) {
    SetDCBrushColor(dc, color);
    let horizontal = bounds.bottom == BORDER;
    let length = if horizontal {
        bounds.right
    } else {
        bounds.bottom
    };
    for start in (0..length).step_by(14) {
        let end = (start + 10).min(length);
        let dash = if horizontal {
            RECT {
                left: start,
                top: 1,
                right: end,
                bottom: BORDER - 1,
            }
        } else {
            RECT {
                left: 1,
                top: start,
                right: BORDER - 1,
                bottom: end,
            }
        };
        FillRect(dc, &dash, brush);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outline_tracks_the_physical_selection_at_negative_origins() {
        let region = RECT {
            left: -510,
            top: -31,
            right: 14,
            bottom: 181,
        };
        assert_eq!(
            outline_edges(region),
            [
                RECT {
                    bottom: -27,
                    ..region
                },
                RECT { top: 177, ..region },
                RECT {
                    top: -27,
                    bottom: 177,
                    right: -506,
                    ..region
                },
                RECT {
                    top: -27,
                    bottom: 177,
                    left: 10,
                    ..region
                },
            ]
        );
    }

    #[test]
    #[ignore = "requires a shared, composited Windows desktop"]
    fn outline_leaves_the_live_source_interactive_and_out_of_the_video() {
        use super::super::super::capture::dib::DesktopBitmap;
        use crate::commands::overlay::wait_for_capture_compositor;
        use std::{
            thread,
            time::{Duration, Instant},
        };
        use windows::Win32::{
            Foundation::POINT,
            Graphics::Gdi::{GetDC, ReleaseDC, WHITE_BRUSH},
            UI::{
                HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2},
                WindowsAndMessaging::{WindowFromPoint, WS_EX_TOPMOST},
            },
        };

        unsafe extern "system" fn fixture_proc(
            window: HWND,
            message: u32,
            wparam: WPARAM,
            lparam: LPARAM,
        ) -> LRESULT {
            DefWindowProcW(window, message, wparam, lparam)
        }

        unsafe {
            let previous_dpi =
                SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let _dpi = scopeguard::guard(previous_dpi, |previous| {
                if !previous.0.is_null() {
                    SetThreadDpiAwarenessContext(previous);
                }
            });
            let class = w!("LuminaShotRecordingWhiteFixture");
            let instance = HINSTANCE(GetModuleHandleW(None).unwrap().0);
            assert_ne!(
                RegisterClassW(&WNDCLASSW {
                    lpfnWndProc: Some(fixture_proc),
                    hInstance: instance,
                    lpszClassName: class,
                    hbrBackground: HBRUSH(GetStockObject(WHITE_BRUSH).0),
                    ..Default::default()
                }),
                0
            );
            let region = RECT {
                left: 36,
                top: 36,
                right: 292,
                bottom: 164,
            };
            let fixture = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                class,
                w!(""),
                WS_POPUP,
                region.left,
                region.top,
                256,
                128,
                None,
                None,
                Some(instance),
                None,
            )
            .unwrap();
            let fixture = scopeguard::guard(fixture, |window| {
                let _ = DestroyWindow(window);
            });
            SetWindowPos(
                *fixture,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            )
            .unwrap();
            let _ = InvalidateRect(Some(*fixture), None, true);
            let _ = UpdateWindow(*fixture);
            wait_for_capture_compositor().unwrap();

            let screen = scopeguard::guard(GetDC(None), |dc| {
                ReleaseDC(None, dc);
            });
            let mut bitmap = DesktopBitmap::new(Some(*screen), 256, 128).unwrap();
            let deadline = Instant::now() + Duration::from_secs(2);
            loop {
                dispatch_messages();
                let baseline = bitmap
                    .capture_from(*screen, region.left, region.top)
                    .unwrap();
                if baseline
                    .chunks_exact(4)
                    .all(|pixel| pixel[..3] == [255, 255, 255])
                {
                    break;
                }
                assert!(
                    Instant::now() < deadline,
                    "the synthetic desktop fixture must be visible"
                );
                thread::sleep(Duration::from_millis(20));
            }
            let outline = Outline::show(region).unwrap();
            let badge = CountdownBadge::show(region).unwrap();
            assert_eq!(GetWindowLongPtrW(badge.0 .0, GWLP_USERDATA), 3);
            badge.set_seconds(1);
            drop(badge);
            wait_for_capture_compositor().unwrap();
            assert_eq!(
                WindowFromPoint(POINT {
                    x: region.left + 8,
                    y: region.top + 2
                }),
                *fixture
            );
            let pixels = bitmap
                .capture_from(*screen, region.left, region.top)
                .unwrap();
            assert!(pixels
                .chunks_exact(4)
                .all(|pixel| pixel[..3] == [255, 255, 255]));
            let mut scaled = DesktopBitmap::new(Some(*screen), 128, 64).unwrap();
            let pixels = scaled.record_region(*screen, region).unwrap();
            assert_eq!(&pixels[8..11], &[255, 255, 255]);
            outline.set_paused(true);
            drop(outline);

            record_fixture(region);
        }
    }

    fn record_fixture(region: RECT) {
        use super::super::{
            record, save_recording, AudioSettings, Phase, RecordingAction, RecordingOutcome,
            RecordingRequest, RecordingStatus,
        };
        use std::{
            sync::{mpsc, Mutex},
            thread,
            time::{Duration, Instant},
        };

        let directory = tempfile::tempdir().unwrap();
        let pending = tempfile::Builder::new()
            .suffix(".mp4")
            .tempfile_in(directory.path())
            .unwrap()
            .into_temp_path();
        let status = Mutex::new(RecordingStatus::starting(AudioSettings::default()));
        let wait_for = |predicate: &dyn Fn(&RecordingStatus) -> bool| {
            let deadline = Instant::now() + Duration::from_secs(6);
            loop {
                if predicate(&status.lock().unwrap()) {
                    return;
                }
                assert!(Instant::now() < deadline, "recording phase did not advance");
                dispatch_messages();
                thread::sleep(Duration::from_millis(10));
            }
        };

        thread::scope(|scope| {
            let (commands, input) = mpsc::channel();
            let commands = scopeguard::guard(commands, |sender| {
                let _ = sender.send(RecordingAction::Finish);
            });
            let request = RecordingRequest {
                fps: 30,
                countdown_seconds: 3,
                quality: Default::default(),
                x: region.left,
                y: region.top,
                width: 256,
                height: 128,
                audio: AudioSettings::default(),
            };
            let (status, pending) = (&status, &pending);
            let worker = scope.spawn(move || record(region, &request, status, input, pending));
            wait_for(&|state| state.phase == Phase::Countdown && state.countdown == Some(3));
            assert_eq!(status.lock().unwrap().elapsed_ms, 0);
            wait_for(&|state| state.phase == Phase::Recording && state.elapsed_ms > 0);
            commands.send(RecordingAction::Pause).unwrap();
            wait_for(&|state| state.phase == Phase::Paused);
            let paused_at = status.lock().unwrap().elapsed_ms;
            thread::sleep(Duration::from_millis(150));
            assert_eq!(status.lock().unwrap().elapsed_ms, paused_at);
            commands.send(RecordingAction::Resume).unwrap();
            wait_for(&|state| state.phase == Phase::Recording && state.elapsed_ms > paused_at);
            commands.send(RecordingAction::Finish).unwrap();
            assert!(matches!(
                worker.join().unwrap().unwrap(),
                RecordingOutcome::Finished
            ));
        });

        let (path, bytes) = save_recording(pending, directory.path()).unwrap();
        assert!(path.is_file() && bytes > 0);
    }
}
