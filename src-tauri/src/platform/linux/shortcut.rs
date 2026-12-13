use tauri::{AppHandle, Manager, Runtime};

pub fn prepare_for_emit<R: Runtime>(app_handle: &AppHandle<R>, action: &str, shortcut: &str) -> u64 {
    // The hidden/minimized main webview keeps processing Tauri events (the
    // per-monitor overlays depend on that same behaviour), so the window must
    // stay in the background: restoring it here pops the app open on every
    // shortcut press taken while it is hidden or minimized.
    let Some(main_window) = app_handle.get_webview_window("main") else {
        println!(
            "[LuminaShot][shortcuts/linux] main window unavailable before emit action={} shortcut={}",
            action, shortcut
        );
        return 0;
    };

    let minimized = main_window.is_minimized().unwrap_or(false);
    let visible = main_window.is_visible().unwrap_or(true);

    println!(
        "[LuminaShot][shortcuts/linux] pre-emit window state action={} shortcut={} minimized={} visible={}",
        action, shortcut, minimized, visible
    );

    0
}
