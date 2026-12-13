use super::{
    accelerator::Accelerator,
    diagnostics::ShortcutDiagnostics,
    manager::{ActionTriggeredCallback, HotkeyBackend, ShortcutDefinition, ShortcutTriggeredCallback},
};

pub struct EvdevFallbackBackend {
    diagnostics: ShortcutDiagnostics,
}

impl EvdevFallbackBackend {
    pub fn new() -> Self {
        let diagnostics = ShortcutDiagnostics {
            selected_backend: "evdev-fallback".to_string(),
            backend_selected: "evdev-fallback".to_string(),
            backend_supported: cfg!(feature = "linux-evdev-fallback"),
            notes: vec![
                "Evdev fallback requer helper separado com IPC local e privilegio minimo.".to_string(),
            ],
            ..Default::default()
        };

        Self { diagnostics }
    }
}

impl Default for EvdevFallbackBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl HotkeyBackend for EvdevFallbackBackend {
    fn register_shortcut(
        &mut self,
        _accelerator: &Accelerator,
        _callback: ShortcutTriggeredCallback,
    ) -> Result<(), String> {
        Err(
            "Backend evdev fallback esta desativado por padrao. Ative a feature linux-evdev-fallback e configure helper dedicado."
                .to_string(),
        )
    }

    fn register_shortcuts(
        &mut self,
        _shortcuts: &[ShortcutDefinition],
        _callback: ActionTriggeredCallback,
    ) -> Result<(), String> {
        Err(
            "Backend evdev fallback esta desativado por padrao. Ative a feature linux-evdev-fallback e configure helper dedicado."
                .to_string(),
        )
    }

    fn unregister_shortcut(&mut self) -> Result<(), String> {
        Ok(())
    }

    fn is_supported(&self) -> bool {
        cfg!(feature = "linux-evdev-fallback")
    }

    fn backend_name(&self) -> &'static str {
        "evdev-fallback"
    }

    fn conflict_status(&self) -> Option<String> {
        None
    }

    fn diagnostics(&self) -> ShortcutDiagnostics {
        self.diagnostics.clone()
    }
}
