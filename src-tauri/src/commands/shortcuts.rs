use serde::{Deserialize, Serialize};
#[cfg(not(target_os = "linux"))]
use std::time::Duration;
#[cfg(not(target_os = "linux"))]
use tauri::Emitter;
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
#[cfg(not(target_os = "linux"))]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutEvent};

#[cfg(not(target_os = "linux"))]
use crate::platform;
#[cfg(not(target_os = "linux"))]
use crate::state::AppState;
#[cfg(target_os = "linux")]
use crate::platform::linux::shortcuts as linux_shortcuts;
#[cfg(target_os = "linux")]
use crate::platform::linux::shortcuts::diagnostics::ShortcutDiagnostics;
#[cfg(target_os = "linux")]
use crate::platform::linux::shortcuts::portal_identity::LinuxPortalIdentityStatus;

#[cfg(not(target_os = "linux"))]
type ShortcutDiagnostics = serde_json::Value;
#[cfg(not(target_os = "linux"))]
type LinuxPortalIdentityStatus = serde_json::Value;

#[cfg(not(target_os = "linux"))]
const GLOBAL_SHORTCUT_TRIGGERED_EVENT: &str = "global-shortcut-triggered";

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutBindings {
    pub capture_region: String,
    pub capture_fullscreen: String,
    pub capture_monitor: String,
    #[serde(default)]
    pub clipboard_history: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutRegistrationResult {
    pub registered: Vec<String>,
    pub failed: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinuxShortcutRequest {
    pub shortcut: String,
    pub preferred_backend: Option<String>,
}

fn normalize_shortcut(shortcut: &str) -> String {
    fn normalize_token(token: &str) -> String {
        let trimmed = token.trim();
        if trimmed.is_empty() {
            return String::new();
        }

        let lowered = trimmed.to_lowercase();
        match lowered.as_str() {
            "cmd" | "command" => "CommandOrControl".to_string(),
            "ctrl" | "control" => "Ctrl".to_string(),
            "opt" | "option" => "Alt".to_string(),
            "esc" => "Escape".to_string(),
            "return" | "enter" => "Enter".to_string(),
            "printsc" | "prtsc" | "prtscr" | "prtscn" | "printscreen" => {
                "PrintScreen".to_string()
            }
            "win" | "meta" | "super" => "Super".to_string(),
            _ => trimmed.to_string(),
        }
    }

    shortcut
        .split('+')
        .map(normalize_token)
        .filter(|token| !token.is_empty())
        .collect::<Vec<_>>()
        .join("+")
}

fn canonical_shortcuts(bindings: &ShortcutBindings) -> Vec<(String, String)> {
    let mut list = vec![
        ("capture-region".to_string(), normalize_shortcut(&bindings.capture_region)),
        (
            "capture-fullscreen".to_string(),
            normalize_shortcut(&bindings.capture_fullscreen),
        ),
        (
            "capture-monitor".to_string(),
            normalize_shortcut(&bindings.capture_monitor),
        ),
    ];

    if let Some(clip_shortcut) = &bindings.clipboard_history {
        let normalized = normalize_shortcut(clip_shortcut);
        if !normalized.is_empty() {
            list.push(("clipboard-history".to_string(), normalized));
        }
    }

    list
}

#[cfg(not(target_os = "linux"))]
fn dedupe_shortcuts(shortcuts: &[(String, String)]) -> Vec<(String, String)> {
    let mut unique = Vec::<(String, String)>::new();
    for (action, shortcut) in shortcuts {
        for variant in platform::shortcut::expand_shortcut_variants(action, shortcut) {
            if variant.is_empty() || unique.iter().any(|(_, existing)| existing == &variant) {
                println!(
                    "[LuminaShot][shortcuts] skipping duplicate/empty action={} shortcut={} variant={}",
                    action, shortcut, variant
                );
                continue;
            }

            println!(
                "[LuminaShot][shortcuts] enqueueing shortcut variant action={} shortcut={} variant={}",
                action, shortcut, variant
            );
            unique.push((action.clone(), variant));
        }
    }

    unique
}

#[tauri::command]
pub fn register_global_shortcuts<R: Runtime>(
    bindings: ShortcutBindings,
    window: WebviewWindow<R>,
) -> Result<ShortcutRegistrationResult, String> {
    let app = window.app_handle();
    #[cfg(not(target_os = "linux"))]
    let shortcut_manager = {
        let manager = app.global_shortcut();
        let _ = manager.unregister_all();
        manager
    };
    #[cfg(not(target_os = "linux"))]
    let state = app.state::<AppState>();
    let mut failed = Vec::new();
    let mut registered = Vec::new();
    #[cfg(not(target_os = "linux"))]
    let mut registered_plugin_shortcuts = Vec::new();
    let canonical = canonical_shortcuts(&bindings);

    println!(
        "[LuminaShot][shortcuts] register_global_shortcuts start bindings={{region:{}, fullscreen:{}, monitor:{}}}",
        bindings.capture_region, bindings.capture_fullscreen, bindings.capture_monitor
    );

    #[cfg(not(target_os = "linux"))]
    {
        let mut current_shortcuts = state
            .global_shortcuts
            .lock()
            .map_err(|_| "Falha ao acessar atalhos globais.".to_string())?;

        for existing in current_shortcuts.iter() {
            println!(
                "[LuminaShot][shortcuts] unregister existing shortcut={}",
                existing
            );
            let _ = shortcut_manager.unregister(existing.as_str());
        }
        current_shortcuts.clear();
    }

    #[cfg(target_os = "linux")]
    {
        if let Err(error) = linux_shortcuts::unregister_shortcut() {
            println!(
                "[LuminaShot][shortcuts] linux unregister before register failed error={}",
                error
            );
        }
    }

    #[cfg(not(target_os = "linux"))]
    for (action, shortcut_text) in dedupe_shortcuts(&canonical) {

        #[cfg(target_os = "windows")]
        if platform::windows::shortcut::is_native_hook_shortcut(&shortcut_text) {
            println!(
                "[LuminaShot][shortcuts] shortcut handled by windows native hook action={} shortcut={}",
                action, shortcut_text
            );
            registered.push(format!("{action}:{shortcut_text}"));
            registered_plugin_shortcuts.push(shortcut_text.clone());
            continue;
        }

        println!(
            "[LuminaShot][shortcuts] registering action={} shortcut={}",
            action, shortcut_text
        );

        let parsed_shortcut = match shortcut_text.parse::<Shortcut>() {
            Ok(value) => value,
            Err(error) => {
                println!(
                    "[LuminaShot][shortcuts] parse failed action={} shortcut={} error={}",
                    action, shortcut_text, error
                );
                failed.push(format!("{shortcut_text} ({error})"));
                continue;
            }
        };

        let _ = shortcut_manager.unregister(parsed_shortcut);

        let callback_action = action.clone();
        let callback_shortcut = shortcut_text.clone();
        let register_result = shortcut_manager.on_shortcut(
            parsed_shortcut,
            move |app_handle: &AppHandle<R>, active_shortcut: &Shortcut, event: ShortcutEvent| {
                println!(
                    "[LuminaShot][shortcuts] callback action={} shortcut={} active={} state={:?}",
                    callback_action,
                    callback_shortcut,
                    active_shortcut,
                    event.state
                );

                if !platform::shortcut::should_emit_event(
                    &callback_action,
                    &callback_shortcut,
                    event.state,
                ) {
                    println!(
                        "[LuminaShot][shortcuts] platform rejected callback action={} shortcut={} state={:?}",
                        callback_action, callback_shortcut, event.state
                    );
                    return;
                }

                let pre_emit_delay_ms =
                    platform::shortcut::prepare_for_emit(app_handle, &callback_action, &callback_shortcut);
                if pre_emit_delay_ms > 0 {
                    println!(
                        "[LuminaShot][shortcuts] applying pre-emit delay action={} shortcut={} delay_ms={}",
                        callback_action, callback_shortcut, pre_emit_delay_ms
                    );
                    std::thread::sleep(Duration::from_millis(pre_emit_delay_ms));
                }

                let payload = serde_json::json!({
                    "action": callback_action,
                    "shortcut": active_shortcut.to_string(),
                });

                if callback_action == "clipboard-history" {
                    if crate::clipboard_history::is_enabled() {
                        let _ = crate::clipboard_history::toggle_clipboard_window(app_handle);
                    }
                }

                if let Some(main_window) = app_handle.get_webview_window("main") {
                    if let Err(error) = main_window.emit(GLOBAL_SHORTCUT_TRIGGERED_EVENT, payload) {
                        println!(
                            "[LuminaShot][shortcuts] emit to main failed action={} shortcut={} error={}",
                            callback_action, callback_shortcut, error
                        );
                    } else {
                        println!(
                            "[LuminaShot][shortcuts] emitted to main action={} shortcut={}",
                            callback_action, callback_shortcut
                        );
                    }
                } else {
                    if let Err(error) = app_handle.emit(GLOBAL_SHORTCUT_TRIGGERED_EVENT, payload) {
                        println!(
                            "[LuminaShot][shortcuts] app-level emit failed action={} shortcut={} error={}",
                            callback_action, callback_shortcut, error
                        );
                    } else {
                        println!(
                            "[LuminaShot][shortcuts] emitted app-level action={} shortcut={}",
                            callback_action, callback_shortcut
                        );
                    }
                }
            },
        );

        match register_result {
            Ok(()) => {
                println!(
                    "[LuminaShot][shortcuts] registered action={} shortcut={}",
                    action, shortcut_text
                );
                registered.push(format!("{action}:{shortcut_text}"));
                registered_plugin_shortcuts.push(shortcut_text.clone());
            }
            Err(error) => {
                let err_str = error.to_string();
                if err_str.to_lowercase().contains("already registered") {
                    println!(
                        "[LuminaShot][shortcuts] shortcut already registered; ensuring active handler action={} shortcut={}",
                        action, shortcut_text
                    );
                    let _ = shortcut_manager.unregister(shortcut_text.as_str());
                    let _ = shortcut_manager.unregister(parsed_shortcut);

                    let retry_action = action.clone();
                    let retry_shortcut = shortcut_text.clone();
                    let retry_result = shortcut_manager.on_shortcut(
                        parsed_shortcut,
                        move |app_handle: &AppHandle<R>, active_shortcut: &Shortcut, event: ShortcutEvent| {
                            if !platform::shortcut::should_emit_event(
                                &retry_action,
                                &retry_shortcut,
                                event.state,
                            ) {
                                return;
                            }
                            let pre_emit_delay_ms = platform::shortcut::prepare_for_emit(
                                app_handle,
                                &retry_action,
                                &retry_shortcut,
                            );
                            if pre_emit_delay_ms > 0 {
                                std::thread::sleep(Duration::from_millis(pre_emit_delay_ms));
                            }
                            let payload = serde_json::json!({
                                "action": retry_action,
                                "shortcut": active_shortcut.to_string(),
                            });
                            if retry_action == "clipboard-history" {
                                if crate::clipboard_history::is_enabled() {
                                    let _ = crate::clipboard_history::toggle_clipboard_window(app_handle);
                                }
                            }
                            if let Some(main_window) = app_handle.get_webview_window("main") {
                                let _ = main_window.emit(GLOBAL_SHORTCUT_TRIGGERED_EVENT, payload);
                            } else {
                                let _ = app_handle.emit(GLOBAL_SHORTCUT_TRIGGERED_EVENT, payload);
                            }
                        },
                    );

                    if retry_result.is_ok() || shortcut_manager.is_registered(parsed_shortcut) {
                        println!(
                            "[LuminaShot][shortcuts] shortcut confirmed active action={} shortcut={}",
                            action, shortcut_text
                        );
                        registered.push(format!("{action}:{shortcut_text}"));
                        registered_plugin_shortcuts.push(shortcut_text.clone());
                        continue;
                    }
                }

                println!(
                    "[LuminaShot][shortcuts] registration failed action={} shortcut={} error={}",
                    action, shortcut_text, error
                );
                failed.push(format!("{shortcut_text} ({error})"));
            }
        }
    }

    #[cfg(not(target_os = "linux"))]
    {
        let mut current_shortcuts = state
            .global_shortcuts
            .lock()
            .map_err(|_| "Falha ao persistir atalhos globais.".to_string())?;
        *current_shortcuts = registered_plugin_shortcuts;

        println!(
            "[LuminaShot][shortcuts] persisted registered shortcuts count={}",
            current_shortcuts.len()
        );
    }

    #[cfg(target_os = "linux")]
    {
        match linux_shortcuts::register_shortcuts(app, &canonical) {
            Ok(diagnostics) => {
                for (action, shortcut) in &canonical {
                    if !shortcut.is_empty() {
                        registered.push(format!(
                            "linux:{}:{}:{}",
                            diagnostics.selected_backend, action, shortcut
                        ));
                    }
                }
            }
            Err(error) => {
                println!(
                    "[LuminaShot][shortcuts] linux register_shortcuts failed error={}",
                    error
                );
                failed.push(format!("linux_shortcuts ({error})"));
            }
        }
    }

    #[cfg(not(target_os = "linux"))]
    {
        let platform_sync = platform::shortcut::sync_platform_shortcuts(app, &canonical);
        if !platform_sync.registered.is_empty() {
            println!(
                "[LuminaShot][shortcuts] platform sync registered entries={:?}",
                platform_sync.registered
            );
            registered.extend(platform_sync.registered);
        }
        if !platform_sync.failed.is_empty() {
            println!(
                "[LuminaShot][shortcuts] platform sync failed entries={:?}",
                platform_sync.failed
            );
            failed.extend(platform_sync.failed);
        }
    }

    println!(
        "[LuminaShot][shortcuts] register_global_shortcuts done registered={} failed={}",
        registered.len(),
        failed.len()
    );

    Ok(ShortcutRegistrationResult { registered, failed })
}

#[tauri::command]
pub fn linux_register_global_shortcut<R: Runtime>(
    request: LinuxShortcutRequest,
    app: AppHandle<R>,
) -> Result<ShortcutDiagnostics, String> {
    #[cfg(target_os = "linux")]
    {
        linux_shortcuts::set_preferred_backend(request.preferred_backend.as_deref())?;
        linux_shortcuts::register_shortcut(&app, &request.shortcut)
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = &request.shortcut;
        let _ = &request.preferred_backend;
        let _ = app;
        Err("Comando disponivel apenas no Linux.".to_string())
    }
}

#[tauri::command]
pub fn linux_unregister_global_shortcut() -> Result<bool, String> {
    #[cfg(target_os = "linux")]
    {
        linux_shortcuts::unregister_shortcut()?;
        Ok(true)
    }

    #[cfg(not(target_os = "linux"))]
    {
        Ok(false)
    }
}

#[tauri::command]
pub fn linux_get_shortcut_backend() -> Result<String, String> {
    #[cfg(target_os = "linux")]
    {
        linux_shortcuts::backend_name()
    }

    #[cfg(not(target_os = "linux"))]
    {
        Ok("unsupported".to_string())
    }
}

#[tauri::command]
pub fn linux_get_shortcut_diagnostics<R: Runtime>(
    app: AppHandle<R>,
) -> Result<ShortcutDiagnostics, String> {
    #[cfg(target_os = "linux")]
    {
        linux_shortcuts::diagnostics_with_identity(&app)
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Ok(ShortcutDiagnostics::default())
    }
}

#[tauri::command]
pub fn linux_get_portal_identity_status<R: Runtime>(
    app: AppHandle<R>,
) -> Result<LinuxPortalIdentityStatus, String> {
    #[cfg(target_os = "linux")]
    {
        Ok(linux_shortcuts::portal_identity_status(&app))
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Ok(LinuxPortalIdentityStatus::default())
    }
}

#[tauri::command]
pub fn linux_set_shortcut<R: Runtime>(
    request: LinuxShortcutRequest,
    app: AppHandle<R>,
) -> Result<ShortcutDiagnostics, String> {
    linux_register_global_shortcut(request, app)
}
