use super::{
    diagnostics::{ShortcutDiagnostics, ShortcutHealth},
    manager::HotkeyBackend,
    native_printscreen, portal_identity,
};

pub struct GnomeKeybindingBackend {
    diagnostics: ShortcutDiagnostics,
    active_binding: Option<String>,
}

impl GnomeKeybindingBackend {
    pub fn new() -> Self {
        let diagnostics = ShortcutDiagnostics {
            selected_backend: "gnome-custom-keybinding".to_string(),
            backend_selected: "gnome-custom-keybinding".to_string(),
            backend_supported: native_printscreen::has_gsettings(),
            ..Default::default()
        };

        Self {
            diagnostics,
            active_binding: None,
        }
    }
}

impl Default for GnomeKeybindingBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl HotkeyBackend for GnomeKeybindingBackend {
    fn register_shortcuts(
        &mut self,
        shortcuts: &[super::manager::ShortcutDefinition],
        _callback: super::manager::ActionTriggeredCallback,
    ) -> Result<(), String> {
        let _ = self.unregister_shortcut();

        let has_printscreen = shortcuts.iter().any(|s| s.accelerator.is_printscreen());
        if has_printscreen {
            let takeover_report = native_printscreen::take_over_native_printscreen_bindings();
            if !takeover_report.changed_entries.is_empty() {
                println!(
                    "[LuminaShot][shortcuts/linux/gnome_keybinding] disabled native bindings: {}",
                    takeover_report.changed_entries.join(", ")
                );
            }
        }

        let mut installed_bindings = Vec::new();
        for item in shortcuts {
            let binding_str = item.accelerator.to_gnome_binding();
            if let Err(error) = native_printscreen::install_gnome_action_keybinding(&item.action, &binding_str) {
                println!(
                    "[LuminaShot][shortcuts/linux/gnome_keybinding] failed to install keybinding for {} ({}): {}",
                    item.action, binding_str, error
                );
            } else {
                installed_bindings.push(format!("{}:{}", item.action, binding_str));
            }
        }

        if installed_bindings.is_empty() && !shortcuts.is_empty() {
            let _ = native_printscreen::restore_native_printscreen_bindings();
            return Err("Nao foi possivel instalar nenhum atalho customizado no GNOME.".to_string());
        }

        self.active_binding = installed_bindings.first().cloned();

        let identity = portal_identity::ensure_with_cached_app_id(true);
        self.diagnostics.app_id_current = identity.app_id;
        self.diagnostics.desktop_file_detected = identity.desktop_file_detected;
        self.diagnostics.desktop_file_ok = identity.desktop_file_valid;
        self.diagnostics.shortcut_registered = true;
        self.diagnostics.status = ShortcutHealth::Working;
        self.diagnostics.registration_error = None;
        self.diagnostics.selected_backend = "gnome-custom-keybinding".to_string();
        self.diagnostics.backend_selected = "gnome-custom-keybinding".to_string();
        self.diagnostics.backend_supported = true;
        self.diagnostics.effective_accelerator = installed_bindings.join(", ");
        self.diagnostics.permissions_status = "gnome-keybinding-configured".to_string();

        Ok(())
    }

    fn unregister_shortcut(&mut self) -> Result<(), String> {
        self.active_binding = None;
        let _ = native_printscreen::remove_all_gnome_custom_keybindings();
        let restore_report = native_printscreen::restore_native_printscreen_bindings();
        if !restore_report.restored_entries.is_empty() {
            println!(
                "[LuminaShot][shortcuts/linux/gnome_keybinding] restored native bindings: {}",
                restore_report.restored_entries.join(", ")
            );
        }
        self.diagnostics.shortcut_registered = false;
        Ok(())
    }

    fn is_supported(&self) -> bool {
        native_printscreen::has_gsettings()
    }

    fn backend_name(&self) -> &'static str {
        "gnome-custom-keybinding"
    }

    fn conflict_status(&self) -> Option<String> {
        None
    }

    fn diagnostics(&self) -> ShortcutDiagnostics {
        self.diagnostics.clone()
    }
}
