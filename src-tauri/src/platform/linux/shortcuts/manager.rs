use std::sync::Arc;

use super::{
    accelerator::Accelerator,
    detect::{
        LinuxShortcutBackendKind, LinuxShortcutEnvironment, choose_backend,
        detect_shortcut_environment,
    },
    diagnostics::{ShortcutDiagnostics, ShortcutHealth},
    evdev_fallback::EvdevFallbackBackend,
    gnome_keybinding::GnomeKeybindingBackend,
    native_printscreen,
    wayland_portal::WaylandPortalHotkeyBackend,
    x11::X11HotkeyBackend,
};

#[derive(Debug, Clone)]
pub struct ShortcutDefinition {
    pub action: String,
    pub accelerator: Accelerator,
}

pub type ShortcutTriggeredCallback = Arc<dyn Fn() + Send + Sync + 'static>;
pub type ActionTriggeredCallback = Arc<dyn Fn(&str) + Send + Sync + 'static>;

pub trait HotkeyBackend: Send {
    fn register_shortcut(
        &mut self,
        accelerator: &Accelerator,
        callback: ShortcutTriggeredCallback,
    ) -> Result<(), String> {
        let def = ShortcutDefinition {
            action: "capture-region".to_string(),
            accelerator: accelerator.clone(),
        };
        let cb = Arc::new(move |_action: &str| callback());
        self.register_shortcuts(&[def], cb)
    }

    fn register_shortcuts(
        &mut self,
        shortcuts: &[ShortcutDefinition],
        callback: ActionTriggeredCallback,
    ) -> Result<(), String>;

    fn unregister_shortcut(&mut self) -> Result<(), String>;
    fn is_supported(&self) -> bool;
    fn backend_name(&self) -> &'static str;
    fn conflict_status(&self) -> Option<String>;
    fn diagnostics(&self) -> ShortcutDiagnostics;
}

pub struct LinuxHotkeyManager {
    backend_kind: LinuxShortcutBackendKind,
    backend: Box<dyn HotkeyBackend>,
    current_shortcuts: Vec<ShortcutDefinition>,
    last_requested_shortcuts: Vec<String>,
    environment: LinuxShortcutEnvironment,
    preferred_backend: Option<LinuxShortcutBackendKind>,
}

impl LinuxHotkeyManager {
    pub fn new(preferred_backend: Option<LinuxShortcutBackendKind>) -> Self {
        let environment = detect_shortcut_environment(preferred_backend);
        let (backend_kind, reason) = choose_backend(&environment);
        println!(
            "[LuminaShot][shortcuts/manager] backend selected backend={} reason={} session={}",
            backend_kind.as_str(),
            reason,
            environment.session_type.as_str()
        );

        Self {
            backend_kind,
            backend: Self::build_backend(backend_kind),
            current_shortcuts: Vec::new(),
            last_requested_shortcuts: Vec::new(),
            environment,
            preferred_backend,
        }
    }

    fn build_backend(kind: LinuxShortcutBackendKind) -> Box<dyn HotkeyBackend> {
        match kind {
            LinuxShortcutBackendKind::GnomeCustomKeybinding => {
                Box::new(GnomeKeybindingBackend::new())
            }
            LinuxShortcutBackendKind::X11 => Box::new(X11HotkeyBackend::new()),
            LinuxShortcutBackendKind::WaylandPortal => Box::new(WaylandPortalHotkeyBackend::new()),
            LinuxShortcutBackendKind::EvdevFallback => Box::new(EvdevFallbackBackend::new()),
        }
    }

    fn refresh_environment(&mut self) {
        self.environment = detect_shortcut_environment(self.preferred_backend);
    }

    fn ensure_backend(&mut self, kind: LinuxShortcutBackendKind) {
        if self.backend_kind == kind {
            return;
        }

        if let Err(error) = self.backend.unregister_shortcut() {
            println!(
                "[LuminaShot][shortcuts/manager] backend cleanup failed before switch from={} to={} error={}",
                self.backend_kind.as_str(),
                kind.as_str(),
                error
            );
        }

        println!(
            "[LuminaShot][shortcuts/manager] backend switch from={} to={}",
            self.backend_kind.as_str(),
            kind.as_str()
        );

        self.backend_kind = kind;
        self.backend = Self::build_backend(kind);
    }

    fn backend_candidates(&self) -> Vec<LinuxShortcutBackendKind> {
        let mut candidates = vec![self.backend_kind];

        if native_printscreen::has_gsettings()
            && !candidates.contains(&LinuxShortcutBackendKind::GnomeCustomKeybinding)
        {
            candidates.push(LinuxShortcutBackendKind::GnomeCustomKeybinding);
        }

        if self.backend_kind == LinuxShortcutBackendKind::WaylandPortal
            && self.environment.x11_display.is_some()
            && !candidates.contains(&LinuxShortcutBackendKind::X11)
        {
            candidates.push(LinuxShortcutBackendKind::X11);
        }

        if self.backend_kind != LinuxShortcutBackendKind::EvdevFallback
            && !candidates.contains(&LinuxShortcutBackendKind::EvdevFallback)
        {
            candidates.push(LinuxShortcutBackendKind::EvdevFallback);
        }
        candidates
    }

    pub fn register_shortcuts(
        &mut self,
        shortcuts: Vec<ShortcutDefinition>,
        callback: ActionTriggeredCallback,
    ) -> Result<(), String> {
        self.unregister_shortcut()?;
        self.refresh_environment();
        self.last_requested_shortcuts = shortcuts
            .iter()
            .map(|s| format!("{}:{}", s.action, s.accelerator.canonical_string()))
            .collect();

        let (preferred, reason) = choose_backend(&self.environment);
        println!(
            "[LuminaShot][shortcuts/manager] register_shortcuts count={} preferred_backend={} reason={}",
            shortcuts.len(),
            preferred.as_str(),
            reason
        );

        self.ensure_backend(preferred);

        let mut attempts = Vec::new();
        for candidate in self.backend_candidates() {
            self.ensure_backend(candidate);
            if !self.backend.is_supported() {
                attempts.push(format!(
                    "{}: backend nao suportado neste ambiente",
                    candidate.as_str()
                ));
                continue;
            }

            let register_result = self
                .backend
                .register_shortcuts(&shortcuts, callback.clone());
            match register_result {
                Ok(()) => {
                    self.current_shortcuts = shortcuts;
                    println!(
                        "[LuminaShot][shortcuts/manager] register_shortcuts succeeded backend={}",
                        candidate.as_str()
                    );
                    return Ok(());
                }
                Err(error) => {
                    println!(
                        "[LuminaShot][shortcuts/manager] register_shortcuts failed backend={} error={}",
                        candidate.as_str(),
                        error
                    );
                    attempts.push(format!("{}: {}", candidate.as_str(), error));
                }
            }
        }

        self.current_shortcuts.clear();
        Err(format!(
            "Nao foi possivel registrar atalhos globais. Tentativas: {}",
            attempts.join(" | ")
        ))
    }

    pub fn register_shortcut(
        &mut self,
        accelerator: Accelerator,
        callback: ShortcutTriggeredCallback,
    ) -> Result<(), String> {
        let def = ShortcutDefinition {
            action: "capture-region".to_string(),
            accelerator,
        };
        let cb = Arc::new(move |_action: &str| callback());
        self.register_shortcuts(vec![def], cb)
    }

    pub fn unregister_shortcut(&mut self) -> Result<(), String> {
        self.current_shortcuts.clear();
        self.backend.unregister_shortcut()
    }

    pub fn set_preferred_backend(&mut self, preferred_backend: Option<LinuxShortcutBackendKind>) {
        self.preferred_backend = preferred_backend;
    }

    pub fn backend_name(&self) -> &'static str {
        self.backend.backend_name()
    }

    pub fn conflict_status(&self) -> Option<String> {
        self.backend.conflict_status()
    }

    pub fn diagnostics(&self) -> ShortcutDiagnostics {
        let mut diagnostics = self.backend.diagnostics();
        diagnostics.session_type = self.environment.session_type;
        diagnostics.portal_available = self.environment.portal_available;
        diagnostics.portal_backend_name = self.environment.portal_backend_name.clone();
        diagnostics.selected_backend = self.backend_name().to_string();
        diagnostics.backend_selected = diagnostics.selected_backend.clone();
        diagnostics.requested_accelerator = self
            .last_requested_shortcuts
            .first()
            .cloned()
            .unwrap_or_else(|| diagnostics.requested_accelerator.clone());
        if diagnostics.effective_accelerator.is_empty() {
            diagnostics.effective_accelerator = self
                .current_shortcuts
                .iter()
                .map(|s| format!("{}:{}", s.action, s.accelerator.canonical_string()))
                .collect::<Vec<_>>()
                .join(", ");
        }
        diagnostics.key_conflict = self.backend.conflict_status();
        diagnostics.conflict_detected = diagnostics.key_conflict.is_some();

        if diagnostics.shortcut_registered {
            diagnostics.status = ShortcutHealth::Working;
        } else if diagnostics.registration_error.is_some() {
            diagnostics.status = ShortcutHealth::PermissionPending;
        }

        diagnostics
    }
}
