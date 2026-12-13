use std::{
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::Duration,
};

use ashpd::desktop::{
    Session,
    global_shortcuts::{GlobalShortcuts, NewShortcut},
};
use futures_util::StreamExt;

use super::{
    accelerator::Accelerator,
    diagnostics::{ShortcutDiagnostics, ShortcutHealth},
    manager::{ActionTriggeredCallback, HotkeyBackend, ShortcutDefinition, ShortcutTriggeredCallback},
    portal_identity,
};

const BIND_RETRY_BACKOFF_MS: [u64; 3] = [120, 260, 540];
const PORTAL_CALL_TIMEOUT_SECS: u64 = 8;
const PRINTSCREEN_PORTAL_FALLBACK: &str = "Ctrl+Shift+Alt+S";

static ACTIVE_LISTENER_GENERATION: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone)]
struct PortalBinding {
    id: String,
    action: String,
    preferred_trigger: String,
    description: String,
}

struct ActivePortalRegistration {
    session: Session<'static, GlobalShortcuts<'static>>,
    generation: u64,
}

pub struct WaylandPortalHotkeyBackend {
    active: Option<ActivePortalRegistration>,
    diagnostics: ShortcutDiagnostics,
    conflict: Option<String>,
}

impl WaylandPortalHotkeyBackend {
    pub fn new() -> Self {
        let diagnostics = ShortcutDiagnostics {
            selected_backend: "wayland-portal".to_string(),
            backend_selected: "wayland-portal".to_string(),
            backend_supported: true,
            ..Default::default()
        };

        Self {
            active: None,
            diagnostics,
            conflict: None,
        }
    }
}

impl Default for WaylandPortalHotkeyBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl WaylandPortalHotkeyBackend {
    fn is_wayland_session() -> bool {
        std::env::var_os("WAYLAND_DISPLAY").is_some()
            || std::env::var("XDG_SESSION_TYPE").ok().as_deref() == Some("wayland")
    }

    fn binding_id_for_action(action: &str) -> String {
        format!(
            "luminashot_{}",
            action
                .chars()
                .map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '_' })
                .collect::<String>()
                .to_lowercase()
        )
    }

    fn description_for_action(action: &str) -> &'static str {
        match action {
            "clipboard-history" | "clipboard" => "Histórico da Área de Transferência LuminaShot",
            "capture-fullscreen" => "Captura de Tela Inteira LuminaShot",
            "capture-monitor" => "Captura de Monitor LuminaShot",
            _ => "Captura de Região LuminaShot",
        }
    }

    fn with_portal_session(
        bindings: &[PortalBinding],
    ) -> Result<(
        GlobalShortcuts<'static>,
        Session<'static, GlobalShortcuts<'static>>,
        String,
        String,
    ), String> {
        let portal: GlobalShortcuts<'static> = tauri::async_runtime::block_on(async {
            match tokio::time::timeout(Duration::from_secs(PORTAL_CALL_TIMEOUT_SECS), GlobalShortcuts::new()).await {
                Ok(result) => result
                    .map_err(|error| format!("Falha ao conectar no GlobalShortcuts (ashpd): {error}")),
                Err(_) => Err(
                    "Tempo esgotado ao conectar no GlobalShortcuts (ashpd).".to_string(),
                ),
            }
        })?;

        let session: Session<'static, GlobalShortcuts<'static>> = tauri::async_runtime::block_on(async {
            match tokio::time::timeout(Duration::from_secs(PORTAL_CALL_TIMEOUT_SECS), portal.create_session()).await {
                Ok(result) => result
                    .map_err(|error| format!("Falha ao criar sessao GlobalShortcuts (ashpd): {error}")),
                Err(_) => Err(
                    "Tempo esgotado ao criar sessao GlobalShortcuts (ashpd).".to_string(),
                ),
            }
        })?;

        let shortcuts: Vec<NewShortcut> = bindings
            .iter()
            .map(|binding| {
                NewShortcut::new(&binding.id, &binding.description)
                    .preferred_trigger(Some(binding.preferred_trigger.as_str()))
            })
            .collect();

        let mut last_bind_dump = String::new();
        let mut last_list_dump = String::new();

        for (attempt, backoff) in BIND_RETRY_BACKOFF_MS.iter().enumerate() {
            let bind_dump = tauri::async_runtime::block_on(async {
                let request = match tokio::time::timeout(
                    Duration::from_secs(PORTAL_CALL_TIMEOUT_SECS),
                    portal.bind_shortcuts(&session, &shortcuts, None),
                )
                .await
                {
                    Ok(result) => result.map_err(|error| {
                        format!("Falha ao solicitar BindShortcuts via ashpd: {error}")
                    })?,
                    Err(_) => {
                        return Err(
                            "Tempo esgotado ao solicitar BindShortcuts via ashpd.".to_string(),
                        );
                    }
                };

                let response = match tokio::time::timeout(
                    Duration::from_secs(PORTAL_CALL_TIMEOUT_SECS),
                    async { request.response() },
                )
                .await
                {
                    Ok(result) => result.map_err(|error| {
                        format!("Falha na resposta de BindShortcuts via ashpd: {error}")
                    })?,
                    Err(_) => {
                        return Err(
                            "Tempo esgotado aguardando resposta de BindShortcuts via ashpd."
                                .to_string(),
                        );
                    }
                };

                Ok::<String, String>(format!("{:?}", response.shortcuts()))
            })?;

            let list_dump = tauri::async_runtime::block_on(async {
                let request = match tokio::time::timeout(
                    Duration::from_secs(PORTAL_CALL_TIMEOUT_SECS),
                    portal.list_shortcuts(&session),
                )
                .await
                {
                    Ok(result) => result
                        .map_err(|error| format!("Falha ao solicitar ListShortcuts via ashpd: {error}"))?,
                    Err(_) => {
                        return Err(
                            "Tempo esgotado ao solicitar ListShortcuts via ashpd.".to_string(),
                        );
                    }
                };

                let response = match tokio::time::timeout(
                    Duration::from_secs(PORTAL_CALL_TIMEOUT_SECS),
                    async { request.response() },
                )
                .await
                {
                    Ok(result) => result.map_err(|error| {
                        format!("Falha na resposta de ListShortcuts via ashpd: {error}")
                    })?,
                    Err(_) => {
                        return Err(
                            "Tempo esgotado aguardando resposta de ListShortcuts via ashpd."
                                .to_string(),
                        );
                    }
                };

                Ok::<String, String>(format!("{:?}", response.shortcuts()))
            })?;

            let granted = bindings
                .iter()
                .any(|b| bind_dump.contains(&b.id) || list_dump.contains(&b.id));
            println!(
                "[LuminaShot][shortcuts/linux/wayland_portal] bind attempt={} granted={} bind={} list={}",
                attempt + 1,
                granted,
                bind_dump,
                list_dump
            );

            last_bind_dump = bind_dump;
            last_list_dump = list_dump;

            if granted {
                return Ok((portal, session, last_bind_dump, last_list_dump));
            }

            if attempt + 1 < BIND_RETRY_BACKOFF_MS.len() {
                thread::sleep(Duration::from_millis(*backoff));
            }
        }

        tauri::async_runtime::block_on(async {
            let _ = session.close().await;
        });

        Err(format!(
            "Portal nao concedeu o atalho global solicitado. bind={} list={}",
            last_bind_dump, last_list_dump
        ))
    }

    fn spawn_listener(
        generation: u64,
        bindings: Vec<PortalBinding>,
        callback: ActionTriggeredCallback,
    ) {
        tauri::async_runtime::spawn(async move {
            let portal = match GlobalShortcuts::new().await {
                Ok(portal) => portal,
                Err(error) => {
                    println!(
                        "[LuminaShot][shortcuts/linux/wayland_portal] listener failed to create portal proxy error={}",
                        error
                    );
                    return;
                }
            };

            let mut activations = match portal.receive_activated().await {
                Ok(stream) => stream,
                Err(error) => {
                    println!(
                        "[LuminaShot][shortcuts/linux/wayland_portal] listener failed to subscribe Activated signal error={}",
                        error
                    );
                    return;
                }
            };

            println!(
                "[LuminaShot][shortcuts/linux/wayland_portal] listener active generation={} bindings={:?}",
                generation,
                bindings.iter().map(|b| (&b.id, &b.action)).collect::<Vec<_>>()
            );

            while let Some(activated) = activations.next().await {
                if ACTIVE_LISTENER_GENERATION.load(Ordering::Relaxed) != generation {
                    println!(
                        "[LuminaShot][shortcuts/linux/wayland_portal] listener stopping by generation generation={}",
                        generation
                    );
                    return;
                }

                let activated_id = activated.shortcut_id();
                if let Some(binding) = bindings.iter().find(|b| b.id == activated_id) {
                    println!(
                        "[LuminaShot][shortcuts/linux/wayland_portal] activated shortcut_id={} action={}",
                        activated_id, binding.action
                    );
                    callback(&binding.action);
                }
            }

            println!(
                "[LuminaShot][shortcuts/linux/wayland_portal] listener stream closed generation={}",
                generation
            );
        });
    }
}

impl HotkeyBackend for WaylandPortalHotkeyBackend {
    fn register_shortcut(
        &mut self,
        accelerator: &Accelerator,
        callback: ShortcutTriggeredCallback,
    ) -> Result<(), String> {
        let def = ShortcutDefinition {
            action: "capture-region".to_string(),
            accelerator: accelerator.clone(),
        };
        let cb = std::sync::Arc::new(move |_action: &str| callback());
        self.register_shortcuts(&[def], cb)
    }

    fn register_shortcuts(
        &mut self,
        shortcuts: &[ShortcutDefinition],
        callback: ActionTriggeredCallback,
    ) -> Result<(), String> {
        self.unregister_shortcut()?;

        if shortcuts.is_empty() {
            return Err("Nenhum atalho informado para registro.".to_string());
        }

        println!(
            "[LuminaShot][shortcuts/linux/wayland_portal] register requested shortcuts={:?}",
            shortcuts
                .iter()
                .map(|s| (&s.action, s.accelerator.canonical_string()))
                .collect::<Vec<_>>()
        );

        if !Self::is_wayland_session() {
            return Err("Backend Wayland portal so funciona em sessoes Wayland.".to_string());
        }

        let identity = portal_identity::ensure_with_cached_app_id(true);
        self.diagnostics.app_id_current = identity.app_id.clone();
        self.diagnostics.desktop_file_detected = identity.desktop_file_detected;
        self.diagnostics.portal_available = identity.portal_available;
        self.diagnostics.portal_registered = identity.portal_registered;
        self.diagnostics.app_id_ok = identity.metadata_valid;
        self.diagnostics.desktop_file_ok = identity.desktop_file_valid;

        if !identity.metadata_valid {
            let message =
                "A identidade Linux do aplicativo nao esta corretamente registrada (App ID / .desktop file); tentando bind mesmo assim."
                    .to_string();
            println!(
                "[LuminaShot][shortcuts/linux/wayland_portal] {} app_id={}",
                message, identity.app_id
            );
            self.diagnostics.notes.push(message);
        }

        if !identity.portal_registered {
            let message = identity.registration_error.clone().unwrap_or_else(|| {
                "Registro do app no host portal nao foi confirmado; tentando bind mesmo assim."
                    .to_string()
            });
            println!(
                "[LuminaShot][shortcuts/linux/wayland_portal] host registration not confirmed, continuing bind attempt error={}",
                message
            );
            self.diagnostics.notes.push(format!(
                "Registro host portal nao confirmado antes do bind: {}",
                message
            ));
        }

        let bindings: Vec<PortalBinding> = shortcuts
            .iter()
            .map(|s| {
                let trigger = if s.accelerator.is_printscreen() {
                    PRINTSCREEN_PORTAL_FALLBACK.to_string()
                } else {
                    s.accelerator.to_portal_trigger()
                };
                PortalBinding {
                    id: Self::binding_id_for_action(&s.action),
                    action: s.action.clone(),
                    preferred_trigger: trigger,
                    description: Self::description_for_action(&s.action).to_string(),
                }
            })
            .collect();

        let (portal, session, bind_dump, list_dump) = match Self::with_portal_session(&bindings) {
            Ok(res) => res,
            Err(error) => {
                self.conflict = Some(error.clone());
                self.diagnostics.key_conflict = self.conflict.clone();
                self.diagnostics.conflict_detected = true;
                self.diagnostics.status = ShortcutHealth::Conflict;
                self.diagnostics.registration_error = Some(error.clone());
                return Err(error);
            }
        };

        let generation = ACTIVE_LISTENER_GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
        Self::spawn_listener(generation, bindings.clone(), callback);

        self.active = Some(ActivePortalRegistration {
            session,
            generation,
        });
        self.conflict = None;

        self.diagnostics.shortcut_registered = true;
        self.diagnostics.status = ShortcutHealth::Working;
        self.diagnostics.registration_error = None;
        self.diagnostics.portal_available = true;
        self.diagnostics.portal_registered = true;
        self.diagnostics.permissions_status = "portal-granted".to_string();
        self.diagnostics.portal_bind_response = Some(bind_dump);
        self.diagnostics.portal_list_response = Some(list_dump);
        self.diagnostics.key_conflict = None;
        self.diagnostics.conflict_detected = false;
        self.diagnostics.effective_accelerator = shortcuts
            .iter()
            .map(|s| s.accelerator.canonical_string())
            .collect::<Vec<_>>()
            .join(", ");

        drop(portal);

        Ok(())
    }

    fn unregister_shortcut(&mut self) -> Result<(), String> {
        if let Some(active) = self.active.take() {
            ACTIVE_LISTENER_GENERATION.store(active.generation.saturating_add(1), Ordering::Relaxed);
            tauri::async_runtime::block_on(async {
                let _ = active.session.close().await;
            });
        }

        self.diagnostics.shortcut_registered = false;
        Ok(())
    }

    fn is_supported(&self) -> bool {
        Self::is_wayland_session()
    }

    fn backend_name(&self) -> &'static str {
        "wayland-portal"
    }

    fn conflict_status(&self) -> Option<String> {
        self.conflict.clone()
    }

    fn diagnostics(&self) -> ShortcutDiagnostics {
        self.diagnostics.clone()
    }
}
