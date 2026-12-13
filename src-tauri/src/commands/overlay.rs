use tauri::AppHandle;

#[cfg(any(target_os = "linux", target_os = "windows"))]
pub(crate) fn is_capture_overlay_window(label: &str) -> bool {
    label == "capture-overlay" || label.starts_with("capture-overlay-mon-")
}

/// Apply physical desktop coordinates together. Tauri's separate position/size
/// setters post asynchronous SetWindowPos calls; WM_DPICHANGED can resize the
/// window between them when it moves across monitors with different scales.
#[tauri::command]
pub async fn position_capture_overlay(
    app: AppHandle,
    window_label: String,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use tauri::Manager;
        if !is_capture_overlay_window(&window_label) {
            return Err("Janela de captura invalida.".into());
        }
        let bounds = crate::platform::windows::overlay::capture_bounds(x, y, width, height)?;
        let window = app
            .get_webview_window(&window_label)
            .ok_or("Janela de captura indisponivel.")?;
        let target = window.clone();
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        window
            .run_on_main_thread(move || {
                let result = target.hwnd().map_err(|e| e.to_string()).and_then(|handle| {
                    crate::platform::windows::overlay::position_overlay(
                        windows::Win32::Foundation::HWND(handle.0),
                        bounds,
                    )
                });
                let _ = sender.send(result);
            })
            .map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn_blocking(move || {
            receiver
                .recv()
                .map_err(|_| "Falha ao posicionar a overlay.".to_string())?
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, window_label, x, y, width, height);
        Err("Posicionamento fisico disponivel apenas no Windows.".into())
    }
}

/// Read and hide in one IPC call. A JS timeout after hiding the main webview
/// can be throttled by Chromium; synchronize with the Windows compositor.
#[tauri::command]
pub fn prepare_main_window_for_capture(app: AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "windows")]
    {
        use tauri::Manager;
        let window = app
            .get_webview_window("main")
            .ok_or("Janela principal indisponivel.")?;
        let visible = window.is_visible().map_err(|e| e.to_string())?;
        let minimized = window.is_minimized().map_err(|e| e.to_string())?;
        let position = window.outer_position().map_err(|e| e.to_string())?;
        let size = window.outer_size().map_err(|e| e.to_string())?;
        let snapshot = serde_json::json!({
            "visible": visible, "minimized": minimized,
            "position": { "x": position.x, "y": position.y },
            "size": { "width": size.width, "height": size.height },
            "decorations": window.is_decorated().map_err(|e| e.to_string())?,
            "alwaysOnTop": window.is_always_on_top().map_err(|e| e.to_string())?,
            "resizable": window.is_resizable().map_err(|e| e.to_string())?,
            "skipTaskbar": false,
        });
        if visible && !minimized {
            disable_capture_window_transitions(app.clone(), "main".into())?;
            window.hide().map_err(|e| e.to_string())?;
            wait_for_capture_compositor()?;
        }
        Ok(snapshot)
    }
    #[cfg(target_os = "linux")]
    {
        use tauri::Manager;
        let window = app
            .get_webview_window("main")
            .ok_or("Janela principal indisponivel.")?;
        let visible = window.is_visible().map_err(|e| e.to_string())?;
        let minimized = window.is_minimized().map_err(|e| e.to_string())?;
        let position = window.outer_position().map_err(|e| e.to_string())?;
        let size = window.outer_size().map_err(|e| e.to_string())?;
        let snapshot = serde_json::json!({
            "visible": visible, "minimized": minimized,
            "position": { "x": position.x, "y": position.y },
            "size": { "width": size.width, "height": size.height },
            "decorations": window.is_decorated().map_err(|e| e.to_string())?,
            "alwaysOnTop": window.is_always_on_top().map_err(|e| e.to_string())?,
            "resizable": window.is_resizable().map_err(|e| e.to_string())?,
            "skipTaskbar": false,
        });
        if visible && !minimized {
            let is_wayland = linux_is_wayland_session();
            if is_wayland {
                let _ = window.minimize();
            } else {
                let _ = window.hide();
            }
            std::thread::sleep(std::time::Duration::from_millis(12));
        }
        Ok(snapshot)
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        let _ = app;
        Err("Preparacao nativa disponivel apenas no Windows e Linux.".into())
    }
}

/// Fast captures must not photograph DWM's fading show/hide transitions.
#[tauri::command]
pub fn disable_capture_window_transitions(app: AppHandle, window_label: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use tauri::Manager;
        use windows::Win32::{Foundation::HWND, Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED}};
        let window = app.get_webview_window(&window_label).ok_or("Janela de captura indisponivel.")?;
        let handle = window.hwnd().map_err(|e| e.to_string())?;
        let disabled: i32 = 1;
        unsafe {
            // Composition can be absent in remote/legacy sessions; in that
            // case there is no animation to disable.
            let _ = DwmSetWindowAttribute(HWND(handle.0), DWMWA_TRANSITIONS_FORCEDISABLED,
                (&disabled as *const i32).cast(), std::mem::size_of_val(&disabled) as u32);
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (app, window_label);
    Ok(())
}

#[tauri::command]
pub fn wait_for_capture_compositor() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    unsafe {
        if windows::Win32::Graphics::Dwm::DwmFlush().is_err() {
            // Older/remote sessions may lack composition. Keep the hide
            // snapshot usable and let GDI capture after a bounded native wait.
            std::thread::sleep(std::time::Duration::from_millis(16));
        }
    }
    Ok(())
}

#[cfg(target_os = "linux")]
use tauri::Manager;

#[tauri::command]
pub fn linux_is_wayland_session() -> bool {
    #[cfg(target_os = "linux")]
    {
        std::env::var_os("WAYLAND_DISPLAY").is_some()
            || std::env::var("XDG_SESSION_TYPE").ok().as_deref() == Some("wayland")
    }

    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn linux_fullscreen_window_on_monitor(
    app: AppHandle,
    window_label: String,
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    monitor_height: u32,
) -> Result<(), String> {
    use gdk::prelude::MonitorExt;
    use gtk::prelude::{GtkWindowExt, WidgetExt};

    let app_handle = app.clone();
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let result = (|| -> Result<(), String> {
            let window = app_handle.get_webview_window(&window_label)
                .ok_or("Janela de captura indisponivel.")?;
            let gtk_window = window.gtk_window().map_err(|e| e.to_string())?;
            let display = WidgetExt::display(&gtk_window);
            let screen = WidgetExt::screen(&gtk_window)
                .ok_or("Tela GTK indisponivel para a captura.")?;
            let index = (0..display.n_monitors()).find(|&index| {
                display.monitor(index).is_some_and(|monitor| {
                    let geometry = monitor.geometry();
                    geometry.x() == monitor_x && geometry.y() == monitor_y
                        && geometry.width() as u32 == monitor_width
                        && geometry.height() as u32 == monitor_height
                })
            }).ok_or("O monitor mudou de posicao ou tamanho durante a captura.")?;

            gtk_window.set_keep_above(true);
            gtk_window.fullscreen_on_monitor(&screen, index);
            gtk_window.show_all();
            crate::commands::debug::log_debug_line(
                &app_handle,
                "overlay-native",
                &format!("fullscreen_on_monitor label={window_label} monitor_index={index} pos=({monitor_x},{monitor_y}) size={monitor_width}x{monitor_height}"),
            );
            Ok(())
        })();
        let _ = sender.send(result);
    }).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        receiver
            .recv()
            .map_err(|_| "Falha ao posicionar a overlay.".to_string())?
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn linux_unfullscreen_and_hide_window(
    app: AppHandle,
    window_label: String,
) -> Result<(), String> {
    use gtk::prelude::{GtkWindowExt, WidgetExt};

    let app_handle = app.clone();
    app.run_on_main_thread(move || {
        let Some(window) = app_handle.get_webview_window(&window_label) else {
            return;
        };
        let _ = window.hide();
        let Ok(gtk_window) = window.gtk_window() else {
            return;
        };
        gtk_window.set_keep_above(false);
        gtk_window.unfullscreen();
        gtk_window.hide();
        crate::commands::debug::log_debug_line(
            &app_handle,
            "overlay-native",
            &format!("unfullscreen and hide label={}", window_label),
        );
    })
    .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub fn linux_unfullscreen_and_hide_window(
    _app: AppHandle,
    _window_label: String,
) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn linux_hide_all_overlays(app: AppHandle) -> Result<(), String> {
    use gtk::prelude::{GtkWindowExt, WidgetExt};

    let app_handle = app.clone();
    app.run_on_main_thread(move || {
        let mut count = 0;
        for (label, window) in app_handle.webview_windows() {
            if label.starts_with("capture-overlay") {
                let _ = window.hide();
                if let Ok(gtk_window) = window.gtk_window() {
                    gtk_window.set_keep_above(false);
                    gtk_window.unfullscreen();
                    gtk_window.hide();
                    count += 1;
                    crate::commands::debug::log_debug_line(
                        &app_handle,
                        "overlay-native",
                        &format!("hide_all_overlays: unfullscreen and hide label={}", label),
                    );
                }
            }
        }
        crate::commands::debug::log_debug_line(
            &app_handle,
            "overlay-native",
            &format!("hide_all_overlays finished, total={}", count),
        );
    })
    .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub fn linux_hide_all_overlays(_app: AppHandle) -> Result<(), String> {
    Ok(())
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub fn linux_fullscreen_window_on_monitor(
    _app: AppHandle,
    _window_label: String,
    _monitor_x: i32,
    _monitor_y: i32,
    _monitor_width: u32,
    _monitor_height: u32,
) -> Result<(), String> {
    Err("linux_fullscreen_window_on_monitor disponivel apenas no Linux.".into())
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn linux_set_window_opacity(
    app: AppHandle,
    window_label: String,
    opacity: f64,
) -> Result<(), String> {
    use gtk::prelude::WidgetExt;

    let app_handle = app.clone();
    app.run_on_main_thread(move || {
        let Some(window) = app_handle.get_webview_window(&window_label) else {
            return;
        };
        let Ok(gtk_window) = window.gtk_window() else {
            return;
        };
        gtk_window.set_opacity(opacity.clamp(0.0, 1.0));
    })
    .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub fn linux_set_window_opacity(
    _app: AppHandle,
    _window_label: String,
    _opacity: f64,
) -> Result<(), String> {
    Err("linux_set_window_opacity disponivel apenas no Linux.".into())
}

/// Pre-creates the capture overlay window during native startup on Windows.
///
/// Creating the Edge WebView2 controller at startup in background avoids a
/// 1500-2500ms freeze on the user's first screenshot.
#[cfg(target_os = "windows")]
pub fn warm_up_overlay_window<R: tauri::Runtime>(app: &AppHandle<R>) {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    if app.get_webview_window("capture-overlay").is_some()
        || app
            .available_monitors()
            .is_ok_and(|monitors| monitors.len() > 1)
    {
        return;
    }
    let url = WebviewUrl::App("index.html?overlay=1".into());
    if let Ok(window) = WebviewWindowBuilder::new(app, "capture-overlay", url)
        .title("LuminaShot Overlay")
        .decorations(false)
        .always_on_top(true)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .focused(false)
        .background_color(tauri::window::Color(9, 17, 26, 255))
        .visible(false)
        .build()
    {
        use windows::Win32::{
            Foundation::HWND,
            Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED},
        };
        if let Ok(hwnd) = window.hwnd() {
            let disabled: i32 = 1;
            unsafe {
                let _ = DwmSetWindowAttribute(
                    HWND(hwnd.0),
                    DWMWA_TRANSITIONS_FORCEDISABLED,
                    (&disabled as *const i32).cast(),
                    std::mem::size_of_val(&disabled) as u32,
                );
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
#[allow(dead_code)]
pub fn warm_up_overlay_window<R: tauri::Runtime>(_app: &AppHandle<R>) {}
