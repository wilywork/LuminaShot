// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    {
        // Workaround for WebKitGTK 2.42+ bug where DMABUF renderer causes a completely
        // black/blank window on Ubuntu 24+, NVIDIA, Intel, and Wayland/Mesa drivers.
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }

        // Handle CLI arguments (e.g. triggered by GNOME PrintScreen keybinding)
        let args: Vec<String> = std::env::args().collect();
        let mut cli_action = None;
        for arg in &args[1..] {
            match arg.as_str() {
                "--capture-region" | "--capture" | "-c" | "--region" => {
                    cli_action = Some("capture-region");
                }
                "--capture-fullscreen" | "--fullscreen" | "-f" => {
                    cli_action = Some("capture-fullscreen");
                }
                "--capture-monitor" | "--monitor" | "-m" => {
                    cli_action = Some("capture-monitor");
                }
                "--clipboard-history" | "--clipboard" | "--history" | "-v" => {
                    cli_action = Some("clipboard-history");
                }
                "--show" => {
                    cli_action = Some("show");
                }
                _ => {}
            }
        }

        let is_autostart = args.iter().any(|arg| {
            matches!(
                arg.as_str(),
                "--autostart" | "--background" | "--silent"
            )
        });

        if let Some(action) = cli_action {
            if luminashot_lib::platform::linux::ipc::try_send_command_to_running_instance(action) {
                std::process::exit(0);
            }
            std::env::set_var("LUMINASHOT_INITIAL_ACTION", action);
        } else if !is_autostart {
            // User manually launched the app (e.g. from desktop or application menu).
            // If an instance is already running in background, bring it to front and exit.
            if luminashot_lib::platform::linux::ipc::try_send_command_to_running_instance("show") {
                std::process::exit(0);
            }
        } else {
            // Launched with --autostart: if already running, exit cleanly.
            if luminashot_lib::platform::linux::ipc::try_send_command_to_running_instance("ping") {
                std::process::exit(0);
            }
        }
    }

    luminashot_lib::run()
}
