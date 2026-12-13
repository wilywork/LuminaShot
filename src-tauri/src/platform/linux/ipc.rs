use std::{
    env, fs,
    io::{BufRead, BufReader, Write},
    os::unix::net::{UnixListener, UnixStream},
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

use tauri::{AppHandle, Emitter, Manager, Runtime};

const IPC_SOCKET_NAME: &str = "luminashot.sock";
static IPC_SERVER_RUNNING: AtomicBool = AtomicBool::new(false);

pub fn socket_path() -> PathBuf {
    if let Some(runtime_dir) = env::var_os("XDG_RUNTIME_DIR") {
        return PathBuf::from(runtime_dir).join(IPC_SOCKET_NAME);
    }

    let user = env::var("USER").unwrap_or_else(|_| "default".to_string());
    env::temp_dir().join(format!("luminashot-{user}.sock"))
}

pub fn try_send_command_to_running_instance(command: &str) -> bool {
    let path = socket_path();
    if !path.exists() {
        return false;
    }

    let mut stream = match UnixStream::connect(&path) {
        Ok(stream) => stream,
        Err(_) => {
            // Stale socket file left over from a previous crash
            let _ = fs::remove_file(&path);
            return false;
        }
    };

    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));

    if writeln!(stream, "{command}").is_ok() {
        let _ = stream.flush();
        println!("[LuminaShot][ipc] sent command to running instance: {command}");
        true
    } else {
        false
    }
}

pub fn cleanup_socket() {
    let path = socket_path();
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    IPC_SERVER_RUNNING.store(false, Ordering::Relaxed);
}

pub fn start_ipc_server<R: Runtime>(app_handle: AppHandle<R>) {
    if IPC_SERVER_RUNNING.swap(true, Ordering::Relaxed) {
        return;
    }

    let path = socket_path();
    if path.exists() {
        if try_send_command_to_running_instance("ping") {
            println!(
                "[LuminaShot][ipc] server already running on socket {}",
                path.display()
            );
            return;
        }
        let _ = fs::remove_file(&path);
    }

    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    let listener = match UnixListener::bind(&path) {
        Ok(listener) => listener,
        Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => {
            let _ = fs::remove_file(&path);
            match UnixListener::bind(&path) {
                Ok(listener) => listener,
                Err(error) => {
                    println!(
                        "[LuminaShot][ipc] failed to bind socket {}: {error}",
                        path.display()
                    );
                    IPC_SERVER_RUNNING.store(false, Ordering::Relaxed);
                    return;
                }
            }
        }
        Err(error) => {
            println!(
                "[LuminaShot][ipc] failed to bind socket {}: {error}",
                path.display()
            );
            IPC_SERVER_RUNNING.store(false, Ordering::Relaxed);
            return;
        }
    };

    println!("[LuminaShot][ipc] server listening on {}", path.display());

    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let stream = match stream {
                Ok(stream) => stream,
                Err(_) => continue,
            };

            let mut reader = BufReader::new(stream);
            let mut line = String::new();
            if reader.read_line(&mut line).is_err() {
                continue;
            }

            let command = line.trim();
            crate::commands::debug::log_debug_line(
                &app_handle,
                "ipc",
                &format!("received command: {}", command),
            );

            match command {
                "capture-region" | "capture" => {
                    let payload = serde_json::json!({
                        "action": "capture-region",
                        "shortcut": "PrintScreen",
                    });
                    if let Some(main_window) = app_handle.get_webview_window("main") {
                        let _ = main_window.emit("global-shortcut-triggered", payload);
                    } else {
                        let _ = app_handle.emit("global-shortcut-triggered", payload);
                    }
                }
                "capture-fullscreen" => {
                    let payload = serde_json::json!({
                        "action": "capture-fullscreen",
                        "shortcut": "Ctrl+Shift+S",
                    });
                    if let Some(main_window) = app_handle.get_webview_window("main") {
                        let _ = main_window.emit("global-shortcut-triggered", payload);
                    } else {
                        let _ = app_handle.emit("global-shortcut-triggered", payload);
                    }
                }
                "capture-monitor" => {
                    let payload = serde_json::json!({
                        "action": "capture-monitor",
                        "shortcut": "Ctrl+Shift+M",
                    });
                    if let Some(main_window) = app_handle.get_webview_window("main") {
                        let _ = main_window.emit("global-shortcut-triggered", payload);
                    } else {
                        let _ = app_handle.emit("global-shortcut-triggered", payload);
                    }
                }
                "clipboard-history" | "clipboard" => {
                    crate::commands::debug::log_debug_line(
                        &app_handle,
                        "ipc",
                        "handling 'clipboard-history' command to toggle clipboard window",
                    );
                    if crate::clipboard_history::is_enabled() {
                        let _ = crate::clipboard_history::toggle_clipboard_window(&app_handle);
                    }
                    let payload = serde_json::json!({
                        "action": "clipboard-history",
                        "shortcut": "ipc",
                    });
                    if let Some(main_window) = app_handle.get_webview_window("main") {
                        let _ = main_window.emit("global-shortcut-triggered", payload);
                    } else {
                        let _ = app_handle.emit("global-shortcut-triggered", payload);
                    }
                }
                "show" => {
                    crate::commands::debug::log_debug_line(
                        &app_handle,
                        "ipc",
                        "handling 'show' command to bring main window to front",
                    );
                    if let Some(window) = app_handle.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                        let window_clone = window.clone();
                        let _ = app_handle.run_on_main_thread(move || {
                            use gtk::prelude::GtkWindowExt;
                            if let Ok(gtk_window) = window_clone.gtk_window() {
                                gtk_window.present();
                            }
                        });
                    }
                }
                "ping" => {}
                _ => {
                    crate::commands::debug::log_debug_line(
                        &app_handle,
                        "ipc",
                        &format!("unknown command: {}", command),
                    );
                }
            }
        }
    });
}
