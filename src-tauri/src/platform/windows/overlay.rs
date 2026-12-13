use windows::Win32::{
    Foundation::{HWND, RECT},
    UI::WindowsAndMessaging::{
        GetClientRect, GetWindowRect, SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER,
    },
};

pub(crate) fn capture_bounds(x: i32, y: i32, width: u32, height: u32) -> Result<RECT, String> {
    let width = i32::try_from(width).ok().filter(|n| *n > 0);
    let height = i32::try_from(height).ok().filter(|n| *n > 0);
    let (right, bottom) = width
        .zip(height)
        .and_then(|(w, h)| x.checked_add(w).zip(y.checked_add(h)))
        .ok_or("Dimensoes invalidas para a overlay de captura.")?;
    Ok(RECT {
        left: x,
        top: y,
        right,
        bottom,
    })
}

pub(crate) fn position_overlay(hwnd: HWND, bounds: RECT) -> Result<(), String> {
    let width = bounds.right - bounds.left;
    let height = bounds.bottom - bounds.top;
    // Run on the window's thread without SWP_ASYNCWINDOWPOS. Moving a window
    // can synchronously trigger Tao's DPI handler and change the requested
    // rectangle. Reapply after that handler settles, then verify the client
    // area too: a workspace bitmap must never be squeezed onto one monitor.
    for _ in 0..3 {
        unsafe {
            SetWindowPos(
                hwnd,
                None,
                bounds.left,
                bounds.top,
                width,
                height,
                SWP_NOACTIVATE | SWP_NOZORDER,
            )
            .map_err(|e| e.to_string())?;
            let mut actual = RECT::default();
            let mut client = RECT::default();
            GetWindowRect(hwnd, &mut actual).map_err(|e| e.to_string())?;
            GetClientRect(hwnd, &mut client).map_err(|e| e.to_string())?;
            if actual == bounds && client.right == width && client.bottom == height {
                return Ok(());
            }
        }
    }
    Err("O Windows nao aplicou a area completa do desktop a overlay.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn physical_desktop_bounds_preserve_negative_origins_and_wide_workspaces() {
        assert_eq!(
            capture_bounds(-2560, -320, 6400, 2480).unwrap(),
            RECT {
                left: -2560,
                top: -320,
                right: 3840,
                bottom: 2160,
            }
        );
    }

    #[test]
    fn invalid_or_overflowing_bounds_are_rejected() {
        for (x, y, w, h) in [
            (0, 0, 0, 1),
            (0, 0, 1, 0),
            (0, 0, u32::MAX, 1),
            (i32::MAX, 0, 1, 1),
            (0, i32::MAX, 1, 1),
        ] {
            assert!(capture_bounds(x, y, w, h).is_err());
        }
    }

    #[test]
    fn native_borderless_window_covers_the_entire_physical_workspace() {
        use windows::{
            core::w,
            Win32::UI::{
                HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2},
                WindowsAndMessaging::{CreateWindowExW, DestroyWindow, WINDOW_EX_STYLE, WS_POPUP},
            },
        };
        unsafe {
            let previous = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let _dpi = scopeguard::guard(previous, |context| {
                if !context.0.is_null() {
                    SetThreadDpiAwarenessContext(context);
                }
            });
            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                w!("STATIC"),
                w!("LuminaShot geometry regression test"),
                WS_POPUP,
                0,
                0,
                800,
                600,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            let _window = scopeguard::guard(hwnd, |window| {
                let _ = DestroyWindow(window);
            });
            let bounds = capture_bounds(-2560, -320, 6400, 2480).unwrap();
            position_overlay(hwnd, bounds).unwrap();
            let mut actual = RECT::default();
            GetWindowRect(hwnd, &mut actual).unwrap();
            assert_eq!(actual, bounds);
        }
    }
}
