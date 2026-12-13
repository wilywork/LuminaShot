use tauri::{AppHandle, Runtime};
#[cfg(not(target_os = "linux"))]
use tauri_plugin_global_shortcut::ShortcutState;

#[cfg(not(target_os = "linux"))]
#[derive(Debug, Default, Clone)]
pub struct PlatformShortcutSyncResult {
    pub registered: Vec<String>,
    pub failed: Vec<String>,
}

#[cfg(target_os = "linux")]
use super::linux::shortcut as platform_impl;
#[cfg(target_os = "macos")]
use super::macos::shortcut as platform_impl;
#[cfg(target_os = "windows")]
use super::windows::shortcut as platform_impl;

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
mod platform_impl {
    use tauri::{AppHandle, Runtime};
    use tauri_plugin_global_shortcut::ShortcutState;

    pub fn expand_shortcut_variants(_action: &str, shortcut: &str) -> Vec<String> {
        vec![shortcut.to_string()]
    }

    pub fn should_emit_event(_action: &str, _shortcut: &str, state: ShortcutState) -> bool {
        state == ShortcutState::Pressed
    }

    pub fn prepare_for_emit<R: Runtime>(
        _app_handle: &AppHandle<R>,
        _action: &str,
        _shortcut: &str,
    ) -> u64 {
        0
    }

    pub fn sync_platform_shortcuts<R: Runtime>(
        _app_handle: &AppHandle<R>,
        _shortcuts: &[(String, String)],
    ) -> crate::platform::shortcut::PlatformShortcutSyncResult {
        crate::platform::shortcut::PlatformShortcutSyncResult::default()
    }
}

#[cfg(not(target_os = "linux"))]
pub fn expand_shortcut_variants(action: &str, shortcut: &str) -> Vec<String> {
    platform_impl::expand_shortcut_variants(action, shortcut)
}

#[cfg(not(target_os = "linux"))]
pub fn should_emit_event(action: &str, shortcut: &str, state: ShortcutState) -> bool {
    platform_impl::should_emit_event(action, shortcut, state)
}

pub fn prepare_for_emit<R: Runtime>(app_handle: &AppHandle<R>, action: &str, shortcut: &str) -> u64 {
    platform_impl::prepare_for_emit(app_handle, action, shortcut)
}

#[cfg(not(target_os = "linux"))]
pub fn sync_platform_shortcuts<R: Runtime>(
    app_handle: &AppHandle<R>,
    shortcuts: &[(String, String)],
) -> PlatformShortcutSyncResult {
    platform_impl::sync_platform_shortcuts(app_handle, shortcuts)
}
