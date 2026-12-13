pub mod accelerator;
pub mod detect;
pub mod diagnostics;
pub mod evdev_fallback;
pub mod gnome_keybinding;
pub mod manager;
pub mod native_printscreen;
pub mod portal_identity;
pub mod wayland_portal;
pub mod x11;


use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::platform;

use accelerator::Accelerator;
use detect::LinuxShortcutBackendKind;
use diagnostics::ShortcutDiagnostics;
use manager::{LinuxHotkeyManager, ShortcutDefinition};
use native_printscreen::{
    NativePrintscreenTakeoverReport, restore_native_printscreen_bindings,
    take_over_native_printscreen_bindings,
};
use portal_identity::{
    LinuxPortalIdentityStatus, ensure_portal_identity,
};

const SHORTCUT_TRIGGERED_EVENT: &str = "shortcut-triggered";
const LEGACY_SHORTCUT_TRIGGERED_EVENT: &str = "global-shortcut-triggered";
const SHORTCUT_REGISTRATION_FAILED_EVENT: &str = "shortcut-registration-failed";
const SHORTCUT_CONFLICT_DETECTED_EVENT: &str = "shortcut-conflict-detected";
const SHORTCUT_BACKEND_CHANGED_EVENT: &str = "shortcut-backend-changed";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ShortcutTriggeredPayload {
    shortcut: String,
    backend: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ShortcutFailurePayload {
    shortcut: String,
    backend: String,
    error: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ShortcutBackendChangedPayload {
    previous_backend: String,
    current_backend: String,
}

struct ShortcutRuntimeState {
    manager: LinuxHotkeyManager,
    current_shortcut: Option<String>,
}

impl Default for ShortcutRuntimeState {
    fn default() -> Self {
        Self {
            manager: LinuxHotkeyManager::new(None),
            current_shortcut: None,
        }
    }
}

static SHORTCUT_RUNTIME_STATE: OnceLock<Mutex<ShortcutRuntimeState>> = OnceLock::new();

fn runtime_state() -> &'static Mutex<ShortcutRuntimeState> {
    SHORTCUT_RUNTIME_STATE.get_or_init(|| Mutex::new(ShortcutRuntimeState::default()))
}

fn merge_identity_status(
    diagnostics: &mut ShortcutDiagnostics,
    identity: &LinuxPortalIdentityStatus,
) {
    diagnostics.app_id_current = identity.app_id.clone();
    diagnostics.desktop_file_detected = identity.desktop_file_detected;
    diagnostics.desktop_file_ok = identity.desktop_file_valid;
    diagnostics.portal_available = identity.portal_available;
    diagnostics.portal_registered = identity.portal_registered;
    diagnostics.app_id_ok = identity.metadata_valid;

    if diagnostics.registration_error.is_none() {
        diagnostics.registration_error = identity.registration_error.clone();
    }

    if !identity.metadata_valid {
        diagnostics.notes.push(
            "A identidade Linux do aplicativo nao esta corretamente registrada (App ID / .desktop file)."
                .to_string(),
        );
    }
}

fn is_wayland_session() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some()
        || std::env::var("XDG_SESSION_TYPE").ok().as_deref() == Some("wayland")
}

fn append_takeover_notes(
    diagnostics: &mut ShortcutDiagnostics,
    takeover: &NativePrintscreenTakeoverReport,
) {
    if !takeover.changed_entries.is_empty() {
        diagnostics.notes.push(format!(
            "Bindings nativos de PrintScreen foram desativados automaticamente: {}.",
            takeover.changed_entries.join(", ")
        ));
    }

    if !takeover.errors.is_empty() {
        diagnostics.notes.push(format!(
            "Nao foi possivel ajustar alguns bindings nativos de PrintScreen: {}.",
            takeover.errors.join(" | ")
        ));
    }
}

pub fn set_preferred_backend(preferred_backend: Option<&str>) -> Result<(), String> {
    let parsed = preferred_backend
        .map(|value| {
            LinuxShortcutBackendKind::parse(value)
                .ok_or_else(|| format!("Backend invalido para Linux: {}", value))
        })
        .transpose()?;

    let mut state = runtime_state()
        .lock()
        .map_err(|_| "Falha ao obter lock do runtime de atalhos.".to_string())?;
    state.manager.set_preferred_backend(parsed);
    Ok(())
}

pub fn register_shortcuts<R: Runtime>(
    app_handle: &AppHandle<R>,
    shortcuts: &[(String, String)],
) -> Result<ShortcutDiagnostics, String> {
    let mut definitions = Vec::new();
    let mut has_printscreen = false;

    for (action, shortcut_str) in shortcuts {
        if shortcut_str.trim().is_empty() {
            continue;
        }
        let accelerator = match Accelerator::parse(shortcut_str) {
            Ok(acc) => acc,
            Err(err) => {
                println!(
                    "[LuminaShot][shortcuts] ignoring invalid shortcut for action={} shortcut={} error={}",
                    action, shortcut_str, err
                );
                continue;
            }
        };

        if accelerator.is_printscreen() {
            has_printscreen = true;
        }

        definitions.push(ShortcutDefinition {
            action: action.clone(),
            accelerator,
        });
    }

    if definitions.is_empty() {
        return Err("Nenhum atalho válido fornecido para registro.".to_string());
    }

    let identity_status = ensure_portal_identity(app_handle, true);

    if is_wayland_session() && !identity_status.metadata_valid {
        println!(
            "[LuminaShot][shortcuts] portal identity metadata invalid, continuing shortcut registration with best-effort backend fallback app_id={}",
            identity_status.app_id
        );
    }

    let app_handle = app_handle.clone();
    let callback_app_handle = app_handle.clone();

    let mut state = runtime_state()
        .lock()
        .map_err(|_| "Falha ao obter lock do runtime de atalhos.".to_string())?;

    let previous_was_printscreen = state
        .current_shortcut
        .as_deref()
        .map(|s| s.contains("PrintScreen") || s.contains("printscreen"))
        .unwrap_or(false);

    if previous_was_printscreen && !has_printscreen {
        let restore_report = restore_native_printscreen_bindings();
        if !restore_report.restored_entries.is_empty() {
            println!(
                "[LuminaShot][shortcuts] restored native PrintScreen bindings before new shortcut registration entries={}",
                restore_report.restored_entries.join(", ")
            );
        }
        if !restore_report.errors.is_empty() {
            println!(
                "[LuminaShot][shortcuts] failed to restore native PrintScreen bindings before new shortcut registration errors={}",
                restore_report.errors.join(" | ")
            );
        }
    }

    let takeover_report = if has_printscreen {
        let report = take_over_native_printscreen_bindings();
        if !report.changed_entries.is_empty() {
            println!(
                "[LuminaShot][shortcuts] native PrintScreen takeover applied entries={}",
                report.changed_entries.join(", ")
            );
        }
        if !report.errors.is_empty() {
            println!(
                "[LuminaShot][shortcuts] native PrintScreen takeover reported errors={}",
                report.errors.join(" | ")
            );
        }
        Some(report)
    } else {
        None
    };

    let previous_backend = state.manager.backend_name().to_string();
    let callback = std::sync::Arc::new(move |action: &str| {
        println!("[LuminaShot][shortcuts] linux global action triggered action={}", action);

        if action == "clipboard-history" {
            if crate::clipboard_history::is_enabled() {
                let _ = crate::clipboard_history::toggle_clipboard_window(&callback_app_handle);
            }
        } else if action == "capture-region" {
            let pre_emit_delay = platform::shortcut::prepare_for_emit(
                &callback_app_handle,
                "capture-region",
                "",
            );
            if pre_emit_delay > 0 {
                std::thread::sleep(Duration::from_millis(pre_emit_delay));
            }
        }

        let payload = ShortcutTriggeredPayload {
            shortcut: action.to_string(),
            backend: "linux".to_string(),
        };

        if let Err(error) = callback_app_handle.emit(SHORTCUT_TRIGGERED_EVENT, &payload) {
            println!(
                "[LuminaShot][shortcuts] failed to emit shortcut-triggered action={} error={}",
                action, error
            );
        }

        let legacy_payload = serde_json::json!({
            "action": action,
            "shortcut": action,
        });
        if let Some(main_window) = callback_app_handle.get_webview_window("main") {
            let _ = main_window.emit(LEGACY_SHORTCUT_TRIGGERED_EVENT, &legacy_payload);
        }
        let _ = callback_app_handle.emit(LEGACY_SHORTCUT_TRIGGERED_EVENT, &legacy_payload);
    });

    match state.manager.register_shortcuts(definitions, callback) {
        Ok(()) => {
            let summary = shortcuts
                .iter()
                .map(|(act, sc)| format!("{act}:{sc}"))
                .collect::<Vec<_>>()
                .join(", ");
            state.current_shortcut = Some(summary);
            let mut diagnostics = state.manager.diagnostics();
            merge_identity_status(&mut diagnostics, &identity_status);
            if let Some(report) = takeover_report.as_ref() {
                append_takeover_notes(&mut diagnostics, report);
            }
            let current_backend = state.manager.backend_name().to_string();

            if current_backend != previous_backend {
                let payload = ShortcutBackendChangedPayload {
                    previous_backend,
                    current_backend,
                };
                let _ = app_handle.emit(SHORTCUT_BACKEND_CHANGED_EVENT, payload);
            }

            Ok(diagnostics)
        }
        Err(error) => {
            if has_printscreen {
                let restore_report = restore_native_printscreen_bindings();
                if !restore_report.restored_entries.is_empty() {
                    println!(
                        "[LuminaShot][shortcuts] restored native PrintScreen bindings after registration failure entries={}",
                        restore_report.restored_entries.join(", ")
                    );
                }
            }

            let backend = state.manager.backend_name().to_string();

            let failure_payload = ShortcutFailurePayload {
                shortcut: "linux-shortcuts".to_string(),
                backend: backend.clone(),
                error: error.clone(),
            };
            let _ = app_handle.emit(SHORTCUT_REGISTRATION_FAILED_EVENT, failure_payload);

            if let Some(conflict) = state.manager.conflict_status() {
                let conflict_payload = ShortcutFailurePayload {
                    shortcut: "linux-shortcuts".to_string(),
                    backend,
                    error: conflict,
                };
                let _ = app_handle.emit(SHORTCUT_CONFLICT_DETECTED_EVENT, conflict_payload);
            }

            Err(error)
        }
    }
}

pub fn register_shortcut<R: Runtime>(
    app_handle: &AppHandle<R>,
    shortcut: &str,
) -> Result<ShortcutDiagnostics, String> {
    register_shortcuts(
        app_handle,
        &[("capture-region".to_string(), shortcut.to_string())],
    )
}

pub fn unregister_shortcut() -> Result<(), String> {
    let unregister_result = {
        let mut state = runtime_state()
            .lock()
            .map_err(|_| "Falha ao obter lock do runtime de atalhos.".to_string())?;
        state.current_shortcut = None;
        state.manager.unregister_shortcut()
    };

    let restore_report = restore_native_printscreen_bindings();
    if !restore_report.restored_entries.is_empty() {
        println!(
            "[LuminaShot][shortcuts] restored native PrintScreen bindings on unregister entries={}",
            restore_report.restored_entries.join(", ")
        );
    }
    if !restore_report.errors.is_empty() {
        println!(
            "[LuminaShot][shortcuts] failed restoring native PrintScreen bindings on unregister errors={}",
            restore_report.errors.join(" | ")
        );
    }

    unregister_result
}

pub fn backend_name() -> Result<String, String> {
    let state = runtime_state()
        .lock()
        .map_err(|_| "Falha ao obter lock do runtime de atalhos.".to_string())?;
    Ok(state.manager.backend_name().to_string())
}

pub fn diagnostics_with_identity<R: Runtime>(
    app_handle: &AppHandle<R>,
) -> Result<ShortcutDiagnostics, String> {
    let identity = ensure_portal_identity(app_handle, false);
    let state = runtime_state()
        .lock()
        .map_err(|_| "Falha ao obter lock do runtime de atalhos.".to_string())?;
    let mut diagnostics = state.manager.diagnostics();
    merge_identity_status(&mut diagnostics, &identity);
    Ok(diagnostics)
}

pub fn portal_identity_status<R: Runtime>(
    app_handle: &AppHandle<R>,
) -> LinuxPortalIdentityStatus {
    ensure_portal_identity(app_handle, true)
}
