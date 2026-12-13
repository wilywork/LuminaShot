use tauri::{AppHandle, Runtime};
use tauri_plugin_global_shortcut::ShortcutState;

use crate::platform::shortcut::PlatformShortcutSyncResult;

pub fn expand_shortcut_variants(action: &str, shortcut: &str) -> Vec<String> {
    println!(
        "[LuminaShot][shortcuts/macos] canonical shortcut action={} shortcut={}",
        action, shortcut
    );
    vec![shortcut.to_string()]
}

pub fn should_emit_event(action: &str, shortcut: &str, state: ShortcutState) -> bool {
    let should_emit = state == ShortcutState::Pressed;

    println!(
        "[LuminaShot][shortcuts/macos] event state={:?} action={} shortcut={} should_emit={}",
        state, action, shortcut, should_emit
    );

    should_emit
}

pub fn prepare_for_emit<R: Runtime>(
    _app_handle: &AppHandle<R>,
    action: &str,
    shortcut: &str,
) -> u64 {
    println!(
        "[LuminaShot][shortcuts/macos] no pre-emit window adjustments action={} shortcut={}",
        action, shortcut
    );
    0
}

pub fn sync_platform_shortcuts<R: Runtime>(
    _app_handle: &AppHandle<R>,
    shortcuts: &[(String, String)],
) -> PlatformShortcutSyncResult {
    println!(
        "[LuminaShot][shortcuts/macos] no platform-specific sync needed shortcuts_count={}",
        shortcuts.len()
    );
    PlatformShortcutSyncResult::default()
}
