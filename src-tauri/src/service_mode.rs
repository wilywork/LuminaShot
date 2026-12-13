use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, Runtime,
};

pub const SERVICE_TRAY_ID: &str = "service-tray";
const OPEN_PANEL_MENU_ID: &str = "service-open-panel";
const CAPTURE_MENU_ID: &str = "service-capture";
const CLIPBOARD_MENU_ID: &str = "service-clipboard";
const EXIT_SERVICE_MENU_ID: &str = "service-exit";

#[tauri::command]
pub fn system_language() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        // LANGID stores the primary language in its low ten bits.
        let id = unsafe { windows::Win32::Globalization::GetUserDefaultUILanguage() };
        return Some(if id & 0x03ff == 0x16 { "pt" } else { "en" }.into());
    }
    #[cfg(target_os = "linux")]
    {
        return ["LC_ALL", "LC_MESSAGES", "LANG"]
            .iter()
            .filter_map(|name| std::env::var(name).ok())
            .find(|value| !value.is_empty());
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    None
}

use std::sync::atomic::{AtomicBool, Ordering};

static ENGLISH: AtomicBool = AtomicBool::new(false);
struct TrayItems<R: Runtime>([tauri::menu::MenuItem<R>; 4]);

pub fn localize(pt: &'static str, en: &'static str) -> &'static str {
    if ENGLISH.load(Ordering::Relaxed) {
        en
    } else {
        pt
    }
}

#[tauri::command]
pub fn set_tray_language<R: Runtime>(
    app: tauri::AppHandle<R>,
    english: bool,
) -> Result<(), String> {
    ENGLISH.store(english, Ordering::Relaxed);
    if let Some(items) = app.try_state::<TrayItems<R>>() {
        let labels = if english {
            ["Open panel", "Capture", "Clipboard history (Win+V)", "Quit"]
        } else {
            [
                "Abrir painel",
                "Capturar",
                "Histórico do Clipboard (Win+V)",
                "Sair",
            ]
        };
        for (item, label) in items.0.iter().zip(labels) {
            item.set_text(label).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

pub fn ensure_service_tray<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<(), String> {
    if app.tray_by_id(SERVICE_TRAY_ID).is_some() {
        return Ok(());
    }

    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or_else(|| "Icone da aplicacao indisponivel para tray.".to_string())?;

    let open_panel = MenuItemBuilder::with_id(OPEN_PANEL_MENU_ID, "Abrir painel")
        .build(app)
        .map_err(|error| error.to_string())?;
    let capture = MenuItemBuilder::with_id(CAPTURE_MENU_ID, "Capturar")
        .build(app)
        .map_err(|error| error.to_string())?;
    let clipboard = MenuItemBuilder::with_id(CLIPBOARD_MENU_ID, "Histórico do Clipboard (Win+V)")
        .build(app)
        .map_err(|error| error.to_string())?;
    let exit_service = MenuItemBuilder::with_id(EXIT_SERVICE_MENU_ID, "Sair")
        .build(app)
        .map_err(|error| error.to_string())?;
    let tray_menu = MenuBuilder::new(app)
        .item(&open_panel)
        .item(&capture)
        .item(&clipboard)
        .item(&exit_service)
        .build()
        .map_err(|error| error.to_string())?;

    TrayIconBuilder::with_id(SERVICE_TRAY_ID)
        .icon(icon)
        .menu(&tray_menu)
        .show_menu_on_left_click(false)
        .tooltip("LuminaShot")
        .on_menu_event(|app, event| match event.id().as_ref() {
            OPEN_PANEL_MENU_ID => {
                crate::commands::debug::log_debug_line(
                    app,
                    "tray",
                    "handling 'service-open-panel' menu event",
                );
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                    #[cfg(target_os = "linux")]
                    {
                        let window_clone = window.clone();
                        let _ = app.run_on_main_thread(move || {
                            use gtk::prelude::GtkWindowExt;
                            if let Ok(gtk_window) = window_clone.gtk_window() {
                                gtk_window.present();
                            }
                        });
                    }
                }
            }
            CAPTURE_MENU_ID => {
                crate::commands::debug::log_debug_line(
                    app,
                    "tray",
                    "handling 'service-capture' menu event",
                );
                let payload = serde_json::json!({
                    "action": "capture-region",
                    "shortcut": "tray",
                });
                if let Some(main_window) = app.get_webview_window("main") {
                    let _ = main_window.emit("global-shortcut-triggered", &payload);
                } else {
                    let _ = app.emit("global-shortcut-triggered", &payload);
                }
            }
            CLIPBOARD_MENU_ID => {
                crate::commands::debug::log_debug_line(
                    app,
                    "tray",
                    "handling 'service-clipboard' menu event",
                );
                let _ = crate::clipboard_history::toggle_clipboard_window(app);
            }
            EXIT_SERVICE_MENU_ID => {
                crate::commands::debug::log_debug_line(
                    app,
                    "tray",
                    "handling 'service-exit' menu event",
                );
                if let Some(tray) = app.tray_by_id(SERVICE_TRAY_ID) {
                    let _ = tray.set_visible(false);
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                crate::commands::debug::log_debug_line(
                    app,
                    "tray",
                    "handling tray icon left-click to open main panel",
                );
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                    #[cfg(target_os = "linux")]
                    {
                        let window_clone = window.clone();
                        let _ = app.run_on_main_thread(move || {
                            use gtk::prelude::GtkWindowExt;
                            if let Ok(gtk_window) = window_clone.gtk_window() {
                                gtk_window.present();
                            }
                        });
                    }
                }
            }
        })
        .build(app)
        .map_err(|error| error.to_string())?;

    app.manage(TrayItems([open_panel, capture, clipboard, exit_service]));
    set_tray_language(app.clone(), ENGLISH.load(Ordering::Relaxed))
}

pub fn set_service_tray_visible<R: Runtime>(
    app: &tauri::AppHandle<R>,
    visible: bool,
) -> Result<(), String> {
    if visible {
        ensure_service_tray(app)?;
    }

    if let Some(tray) = app.tray_by_id(SERVICE_TRAY_ID) {
        tray.set_visible(visible)
            .map_err(|error| error.to_string())?;
    }

    Ok(())
}
