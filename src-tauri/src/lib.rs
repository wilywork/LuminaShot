#![allow(linker_messages)]

mod bootstrap;
mod capture;
pub mod clipboard_history;
mod commands;
mod models;
pub mod platform;
mod service_mode;
mod state;

use tauri::{Manager, WindowEvent};

#[cfg(target_os = "linux")]
use tauri::{Emitter, RunEvent};

#[cfg(target_os = "linux")]
fn cleanup_linux_shortcuts_on_exit() {
    crate::platform::linux::ipc::cleanup_socket();
    if let Err(error) = crate::platform::linux::shortcuts::unregister_shortcut() {
        println!(
            "[LuminaShot][shortcuts] linux cleanup on exit failed error={}",
            error
        );
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    platform::recording::initialize_x11();
    let builder = tauri::Builder::default()
        .manage(state::AppState::default())
        .plugin(tauri_plugin_opener::init());
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let builder = builder.manage(platform::recording::Recorder::default());
    #[cfg(not(target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().build());

    let app = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            #[cfg(target_os = "windows")]
            {
                crate::platform::windows::capture::warm_up();
                commands::overlay::warm_up_overlay_window(app.handle());
            }

            let app_state = app.state::<state::AppState>();
            // First run installs opt in to background service and login startup.
            // A persisted marker file prevents this from overriding any later user choice.
            if let Err(error) = commands::service::initialize_install_defaults(&app_state) {
                eprintln!(
                    "[LuminaShot][service] failed to initialize install defaults error={}",
                    error
                );
            }

            // Sync launch at login command so older entries without --autostart are upgraded.
            if let Err(error) = commands::service::sync_launch_at_login_command() {
                eprintln!(
                    "[LuminaShot][service] failed to sync launch at login command error={}",
                    error
                );
            }

            // Starts the Unix domain socket server on Linux for single-instance CLI capture commands
            #[cfg(target_os = "linux")]
            {
                let ipc_app_handle = app.handle().clone();
                crate::platform::linux::ipc::start_ipc_server(ipc_app_handle);

                if let Ok(initial_action) = std::env::var("LUMINASHOT_INITIAL_ACTION") {
                    let action_app_handle = app.handle().clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(600));
                        if initial_action == "clipboard-history" {
                            if crate::clipboard_history::is_enabled() {
                                let _ = crate::clipboard_history::toggle_clipboard_window(&action_app_handle);
                            }
                        }
                        let payload = serde_json::json!({
                            "action": initial_action,
                            "shortcut": "PrintScreen",
                        });
                        let _ = action_app_handle.emit("global-shortcut-triggered", payload);
                    });
                }
            }

            // Registers the portal identity and pre-grants the screenshot
            // permission so the first capture shortcut responds instantly.
            #[cfg(target_os = "linux")]
            std::thread::spawn(|| {
                crate::platform::linux::capture::warm_up();
            });

            // Remove capture temp files left over from previous sessions. No
            // live session can reference them at startup, so anything older
            // than the threshold is safe to delete.
            std::thread::spawn(|| {
                crate::capture::cleanup_stale_capture_files(std::time::Duration::from_secs(
                    30 * 60,
                ));
            });

            let app_handle = app.handle();
            clipboard_history::init(app_handle);

            let service_enabled = *app_handle
                .state::<state::AppState>()
                .service_mode_enabled
                .lock()
                .map_err(|_| "Falha ao ler modo servico no startup.")?;
            if service_enabled {
                let _ = service_mode::ensure_service_tray(app_handle);
            }

            let is_autostart = std::env::args().any(|arg| {
                matches!(
                    arg.as_str(),
                    "--autostart" | "--background" | "--silent"
                )
            });
            let has_initial_action = std::env::var("LUMINASHOT_INITIAL_ACTION").is_ok();

            // When launched at boot/login with service mode enabled, or launched with an initial capture action,
            // the main window stays hidden in the background. Otherwise (manual user launch), show the panel.
            let should_show_window = !(has_initial_action || (is_autostart && service_enabled));

            if should_show_window {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }

            if let Some(window) = app.get_webview_window("main") {
                let app_handle = app.handle().clone();
                window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        let service_enabled = app_handle
                            .state::<state::AppState>()
                            .service_mode_enabled
                            .lock()
                            .map(|value| *value)
                            .unwrap_or(false);
                        if service_enabled {
                            api.prevent_close();
                            if let Some(main_window) = app_handle.get_webview_window("main") {
                                let _ = main_window.hide();
                            }
                        }
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            service_mode::system_language,
            service_mode::set_tray_language,
            commands::bootstrap::get_bootstrap_snapshot,
            commands::bootstrap::get_command_catalog,
            commands::debug::debug_log,
            commands::debug::open_debug_log_folder,
            commands::service::save_clipboard_history_before_update,
            commands::service::restart_after_update,
            commands::update::download_deb_update,
            commands::update::install_deb_update,
            commands::service::get_service_status,
            commands::service::set_service_mode_enabled,
            commands::service::set_launch_at_login_enabled,
            commands::shortcuts::register_global_shortcuts,
            commands::shortcuts::linux_register_global_shortcut,
            commands::shortcuts::linux_unregister_global_shortcut,
            commands::shortcuts::linux_get_shortcut_backend,
            commands::shortcuts::linux_get_shortcut_diagnostics,
            commands::shortcuts::linux_get_portal_identity_status,
            commands::shortcuts::linux_set_shortcut,
            commands::clipboard::copy_text_to_clipboard,
            commands::clipboard::copy_image_png_to_clipboard,
            commands::clipboard::get_clipboard_history,
            commands::clipboard::get_clipboard_history_image,
            commands::clipboard::open_clipboard_image_in_editor,
            commands::clipboard::take_clipboard_editor_image,
            commands::clipboard::open_clipboard_history_url,
            commands::clipboard::get_clipboard_storage_status,
            commands::clipboard::set_main_clipboard_history_open,
            commands::clipboard::get_clipboard_history_config,
            commands::clipboard::set_clipboard_history_config,
            commands::clipboard::clear_clipboard_history,
            commands::clipboard::delete_clipboard_item,
            commands::clipboard::toggle_pin_clipboard_item,
            commands::clipboard::copy_clipboard_item,
            commands::clipboard::paste_clipboard_item,
            commands::clipboard::toggle_clipboard_window,
            commands::capture::ping,
            commands::capture::get_cursor_position,
            commands::capture::get_overlay_pointer_owner,
            commands::capture::watch_overlay_pointer,
            commands::capture::list_monitors,
            commands::capture::list_capture_overlay_monitors,
            commands::capture::get_latest_capture,
            commands::capture::capture_fullscreen,
            commands::capture::capture_monitor,
            commands::capture::capture_region,
            commands::capture::capture_active_window,
            commands::export::save_capture_file,
            commands::export::save_capture_bytes,
            commands::export::reveal_path,
            commands::export::open_path_with_default_app,
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            platform::recording::start_screen_recording,
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            platform::recording::screen_recording_status,
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            platform::recording::control_screen_recording,
            commands::overlay::linux_is_wayland_session,
            commands::overlay::prepare_main_window_for_capture,
            commands::overlay::position_capture_overlay,
            commands::overlay::wait_for_capture_compositor,
            commands::overlay::disable_capture_window_transitions,
            commands::overlay::linux_fullscreen_window_on_monitor,
            commands::overlay::linux_set_window_opacity,
            commands::overlay::linux_unfullscreen_and_hide_window,
            commands::overlay::linux_hide_all_overlays
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    #[cfg(target_os = "linux")]
    let mut linux_cleanup_done = false;

    app.run(move |_app_handle, _run_event| {
        if matches!(_run_event, tauri::RunEvent::Exit) {
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            _app_handle.state::<platform::recording::Recorder>().finish_on_exit();
            clipboard_history::cleanup_on_exit();
        }

        #[cfg(target_os = "linux")]
        {
            if linux_cleanup_done {
                return;
            }

            if matches!(_run_event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
                linux_cleanup_done = true;
                cleanup_linux_shortcuts_on_exit();
            }
        }
    });
}
