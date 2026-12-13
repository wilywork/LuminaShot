use std::{
    process::Command,
    sync::{Mutex, OnceLock},
};

#[derive(Debug, Clone)]
struct GsettingsBinding {
    schema: &'static str,
    key: &'static str,
}

const PRINTSCREEN_BINDINGS: &[GsettingsBinding] = &[
    GsettingsBinding {
        schema: "org.gnome.shell.keybindings",
        key: "show-screenshot-ui",
    },
    GsettingsBinding {
        schema: "org.gnome.shell.keybindings",
        key: "screenshot",
    },
    GsettingsBinding {
        schema: "org.gnome.shell.keybindings",
        key: "screenshot-window",
    },
    GsettingsBinding {
        schema: "org.gnome.settings-daemon.plugins.media-keys",
        key: "screenshot",
    },
    GsettingsBinding {
        schema: "org.gnome.settings-daemon.plugins.media-keys",
        key: "window-screenshot",
    },
    GsettingsBinding {
        schema: "org.gnome.settings-daemon.plugins.media-keys",
        key: "area-screenshot",
    },
    GsettingsBinding {
        schema: "org.gnome.settings-daemon.plugins.media-keys",
        key: "screenshot-clip",
    },
    GsettingsBinding {
        schema: "org.gnome.settings-daemon.plugins.media-keys",
        key: "window-screenshot-clip",
    },
    GsettingsBinding {
        schema: "org.gnome.settings-daemon.plugins.media-keys",
        key: "area-screenshot-clip",
    },
    GsettingsBinding {
        schema: "org.cinnamon.desktop.keybindings.media-keys",
        key: "screenshot",
    },
    GsettingsBinding {
        schema: "org.cinnamon.desktop.keybindings.media-keys",
        key: "screenshot-area",
    },
    GsettingsBinding {
        schema: "org.cinnamon.desktop.keybindings.media-keys",
        key: "screenshot-window",
    },
    GsettingsBinding {
        schema: "org.mate.Marco.global-keybindings",
        key: "screenshot",
    },
    GsettingsBinding {
        schema: "org.mate.settings-daemon.plugins.media-keys",
        key: "screenshot",
    },
];

#[derive(Debug, Clone)]
struct BindingBackup {
    schema: String,
    key: String,
    value: String,
}

#[derive(Debug, Default)]
struct RuntimeState {
    active: bool,
    backups: Vec<BindingBackup>,
}

static PRINTSCREEN_STATE: OnceLock<Mutex<RuntimeState>> = OnceLock::new();

fn runtime_state() -> &'static Mutex<RuntimeState> {
    PRINTSCREEN_STATE.get_or_init(|| Mutex::new(RuntimeState::default()))
}

#[derive(Debug, Default, Clone)]
pub struct NativePrintscreenTakeoverReport {
    pub changed_entries: Vec<String>,
    pub errors: Vec<String>,
}

#[derive(Debug, Default, Clone)]
pub struct NativePrintscreenRestoreReport {
    pub restored_entries: Vec<String>,
    pub errors: Vec<String>,
}

const MEDIA_KEYS_SCHEMA: &str = "org.gnome.settings-daemon.plugins.media-keys";

pub fn has_gsettings() -> bool {
    static AVAILABLE: OnceLock<bool> = OnceLock::new();
    *AVAILABLE.get_or_init(|| {
        if !has_gsettings_command() {
            return false;
        }
        Command::new("gsettings")
            .arg("list-keys")
            .arg(MEDIA_KEYS_SCHEMA)
            .output()
            .map(|output| output.status.success())
            .unwrap_or(false)
    })
}

fn parse_gsettings_string_array(raw: &str) -> Vec<String> {
    let mut entries = Vec::new();
    let trimmed = raw.trim();
    let content = trimmed.strip_prefix("@as").map(|s| s.trim()).unwrap_or(trimmed);
    if content.starts_with('[') && content.ends_with(']') {
        let inner = &content[1..content.len() - 1];
        for item in inner.split(',') {
            let path = item.trim().trim_matches('\'').trim_matches('"');
            if !path.is_empty() {
                entries.push(path.to_string());
            }
        }
    }
    entries
}

static MESSAGE_TRAY_BACKUP: OnceLock<Mutex<Option<String>>> = OnceLock::new();

pub fn take_over_gnome_super_v_if_needed() {
    if !has_gsettings_command() {
        return;
    }
    if let Ok(current) = gsettings_get("org.gnome.shell.keybindings", "toggle-message-tray") {
        if current.contains("<Super>v") || current.contains("<super>v") {
            let backup_lock = MESSAGE_TRAY_BACKUP.get_or_init(|| Mutex::new(None));
            if let Ok(mut guard) = backup_lock.lock() {
                if guard.is_none() {
                    *guard = Some(current.clone());
                }
            }
            let entries = parse_gsettings_string_array(&current);
            let filtered: Vec<String> = entries.into_iter().filter(|e| !e.eq_ignore_ascii_case("<super>v")).collect();
            let formatted = if filtered.is_empty() {
                "@as []".to_string()
            } else {
                format!(
                    "[{}]",
                    filtered
                        .iter()
                        .map(|p| format!("'{p}'"))
                        .collect::<Vec<_>>()
                        .join(", ")
                )
            };
            let _ = gsettings_set("org.gnome.shell.keybindings", "toggle-message-tray", &formatted);
            println!("[LuminaShot][shortcuts/linux/native_printscreen] temporarily disabled <Super>v in org.gnome.shell.keybindings toggle-message-tray");
        }
    }
}

pub fn restore_gnome_super_v_if_needed() {
    if !has_gsettings_command() {
        return;
    }
    let backup_lock = MESSAGE_TRAY_BACKUP.get_or_init(|| Mutex::new(None));
    if let Ok(mut guard) = backup_lock.lock() {
        if let Some(original) = guard.take() {
            let _ = gsettings_set("org.gnome.shell.keybindings", "toggle-message-tray", &original);
            println!("[LuminaShot][shortcuts/linux/native_printscreen] restored org.gnome.shell.keybindings toggle-message-tray to {}", original);
        }
    }
}

pub fn install_gnome_action_keybinding(action: &str, binding: &str) -> Result<(), String> {
    if !has_gsettings_command() {
        return Err("gsettings nao disponivel no sistema.".to_string());
    }

    if binding.contains("<Super>v") || binding.contains("<super>v") {
        take_over_gnome_super_v_if_needed();
    }

    let executable = std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| "luminashot".to_string());
    let escaped_exe = executable.replace('\\', "\\\\").replace('"', "\\\"");
    let command = format!("\"{escaped_exe}\" --{action}");
    let gvariant_command = format!("'{}'", command.replace('\'', "\\'"));
    let gvariant_binding = format!("'{}'", binding.replace('\'', "\\'"));

    let sanitized_action = action.replace('_', "-");
    let path = format!("/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/luminashot-{sanitized_action}/");
    let schema = format!("org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:{path}");

    let display_name = format!("'LuminaShot {action}'");
    let _ = gsettings_set(&schema, "name", &display_name);
    let _ = gsettings_set(&schema, "command", &gvariant_command);
    let _ = gsettings_set(&schema, "binding", &gvariant_binding);

    let current_list = gsettings_get(MEDIA_KEYS_SCHEMA, "custom-keybindings").unwrap_or_default();
    let mut entries = parse_gsettings_string_array(&current_list);

    if !entries.iter().any(|e| e == &path) {
        entries.push(path.clone());
        let formatted = format!(
            "[{}]",
            entries
                .iter()
                .map(|p| format!("'{p}'"))
                .collect::<Vec<_>>()
                .join(", ")
        );
        gsettings_set(MEDIA_KEYS_SCHEMA, "custom-keybindings", &formatted)?;
    }

    println!(
        "[LuminaShot][shortcuts/linux/native_printscreen] installed GNOME custom keybinding action='{}' binding='{}' command='{}'",
        action, binding, command
    );

    Ok(())
}

pub fn install_gnome_custom_keybinding(binding: &str) -> Result<(), String> {
    install_gnome_action_keybinding("capture-region", binding)
}

pub fn remove_all_gnome_custom_keybindings() -> Result<(), String> {
    if !has_gsettings_command() {
        return Ok(());
    }

    restore_gnome_super_v_if_needed();

    let current_list = gsettings_get(MEDIA_KEYS_SCHEMA, "custom-keybindings").unwrap_or_default();
    let entries: Vec<String> = parse_gsettings_string_array(&current_list)
        .into_iter()
        .filter(|path| !path.contains("/luminashot"))
        .collect();

    let formatted = if entries.is_empty() {
        "@as []".to_string()
    } else {
        format!(
            "[{}]",
            entries
                .iter()
                .map(|p| format!("'{p}'"))
                .collect::<Vec<_>>()
                .join(", ")
        )
    };

    let _ = gsettings_set(MEDIA_KEYS_SCHEMA, "custom-keybindings", &formatted);
    println!("[LuminaShot][shortcuts/linux/native_printscreen] removed all LuminaShot GNOME custom keybindings");

    Ok(())
}

pub fn remove_gnome_custom_keybinding() -> Result<(), String> {
    remove_all_gnome_custom_keybindings()
}

fn binding_reference(schema: &str, key: &str) -> String {
    format!("{schema}/{key}")
}

fn has_gsettings_command() -> bool {
    Command::new("gsettings")
        .arg("--version")
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

fn gsettings_get(schema: &str, key: &str) -> Result<String, String> {
    let output = Command::new("gsettings")
        .arg("get")
        .arg(schema)
        .arg(key)
        .output()
        .map_err(|error| {
            format!(
                "Falha ao executar gsettings get em {}: {}",
                binding_reference(schema, key),
                error
            )
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!(
            "gsettings get falhou em {}: {}",
            binding_reference(schema, key),
            stderr
        ));
    }

    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn gsettings_set(schema: &str, key: &str, value: &str) -> Result<(), String> {
    let output = Command::new("gsettings")
        .arg("set")
        .arg(schema)
        .arg(key)
        .arg(value)
        .output()
        .map_err(|error| {
            format!(
                "Falha ao executar gsettings set em {} para valor {}: {}",
                binding_reference(schema, key),
                value,
                error
            )
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!(
            "gsettings set falhou em {} para valor {}: {}",
            binding_reference(schema, key),
            value,
            stderr
        ));
    }

    Ok(())
}

fn is_missing_schema_or_key_error(error: &str) -> bool {
    let lower = error.to_ascii_lowercase();
    lower.contains("no such schema")
        || lower.contains("schema is not installed")
        || lower.contains("no such key")
}

fn value_mentions_printscreen(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    lower.contains("print") || lower.contains("prtsc")
}

fn is_disabled_value(value: &str) -> bool {
    let normalized = value.trim().to_ascii_lowercase();
    normalized == "[]"
        || normalized == "@as []"
        || normalized == "''"
        || normalized == "'disabled'"
        || normalized == "disabled"
}

fn disable_value_candidates(current: &str) -> Vec<&'static str> {
    let trimmed = current.trim();

    if trimmed.starts_with('[') || trimmed.starts_with("@as") {
        return vec!["[]", "@as []"];
    }

    if trimmed.starts_with('\'') && trimmed.ends_with('\'') {
        return vec!["''", "'disabled'"];
    }

    vec!["[]", "@as []", "''", "'disabled'"]
}

fn disable_binding(schema: &str, key: &str, current: &str) -> Result<(), String> {
    let mut last_error = String::new();

    for candidate in disable_value_candidates(current) {
        match gsettings_set(schema, key, candidate) {
            Ok(()) => match gsettings_get(schema, key) {
                Ok(next) if is_disabled_value(&next) => return Ok(()),
                Ok(next) => {
                    last_error = format!(
                        "valor apos gsettings set ainda ativo em {}: {}",
                        binding_reference(schema, key),
                        next
                    );
                }
                Err(error) => {
                    last_error = error;
                }
            },
            Err(error) => {
                last_error = error;
            }
        }
    }

    if last_error.is_empty() {
        return Err(format!(
            "Nao foi possivel desativar binding nativo em {}.",
            binding_reference(schema, key)
        ));
    }

    Err(last_error)
}

pub fn take_over_native_printscreen_bindings() -> NativePrintscreenTakeoverReport {
    let mut report = NativePrintscreenTakeoverReport::default();

    let Ok(mut state) = runtime_state().lock() else {
        report
            .errors
            .push("Falha ao obter lock do takeover de PrintScreen nativo.".to_string());
        return report;
    };

    if state.active {
        return report;
    }

    if !has_gsettings_command() {
        report.errors.push(
            "gsettings indisponivel; nao foi possivel substituir automaticamente o PrintScreen nativo."
                .to_string(),
        );
        return report;
    }

    let mut all_bindings: Vec<(String, String)> = PRINTSCREEN_BINDINGS
        .iter()
        .map(|b| (b.schema.to_string(), b.key.to_string()))
        .collect();

    if let Ok(custom_list) = gsettings_get("org.gnome.settings-daemon.plugins.media-keys", "custom-keybindings") {
        for path in parse_gsettings_string_array(&custom_list) {
            if path.starts_with('/') {
                all_bindings.push((
                    format!("org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:{path}"),
                    "binding".to_string(),
                ));
            }
        }
    }

    for (schema, key) in &all_bindings {
        let current = match gsettings_get(schema, key) {
            Ok(value) => value,
            Err(error) => {
                if !is_missing_schema_or_key_error(&error) {
                    report.errors.push(error);
                }
                continue;
            }
        };

        if is_disabled_value(&current) || !value_mentions_printscreen(&current) {
            continue;
        }

        match disable_binding(schema, key, &current) {
            Ok(()) => {
                let reference = binding_reference(schema, key);
                state.backups.push(BindingBackup {
                    schema: schema.clone(),
                    key: key.clone(),
                    value: current.clone(),
                });
                report.changed_entries.push(reference.clone());

                println!(
                    "[LuminaShot][shortcuts/linux/native_printscreen] disabled native binding entry={} previous={}",
                    reference, current
                );
            }
            Err(error) => {
                report.errors.push(error);
            }
        }
    }

    state.active = !state.backups.is_empty();

    report
}

pub fn restore_native_printscreen_bindings() -> NativePrintscreenRestoreReport {
    let mut report = NativePrintscreenRestoreReport::default();

    let backups = {
        let Ok(mut state) = runtime_state().lock() else {
            report
                .errors
                .push("Falha ao obter lock da restauracao de PrintScreen nativo.".to_string());
            return report;
        };

        if state.backups.is_empty() {
            state.active = false;
            return report;
        }

        std::mem::take(&mut state.backups)
    };

    if !has_gsettings_command() {
        let mut state = runtime_state().lock().ok();
        if let Some(state) = state.as_mut() {
            state.active = true;
            state.backups = backups;
        }
        report.errors.push(
            "gsettings indisponivel durante restauracao do PrintScreen nativo.".to_string(),
        );
        return report;
    }

    let mut pending_backups = Vec::new();

    for backup in backups {
        let reference = binding_reference(&backup.schema, &backup.key);

        match gsettings_set(&backup.schema, &backup.key, &backup.value) {
            Ok(()) => {
                println!(
                    "[LuminaShot][shortcuts/linux/native_printscreen] restored native binding entry={} value={}",
                    reference, backup.value
                );
                report.restored_entries.push(reference);
            }
            Err(error) => {
                report.errors.push(error);
                pending_backups.push(backup);
            }
        }
    }

    if let Ok(mut state) = runtime_state().lock() {
        state.backups = pending_backups;
        state.active = !state.backups.is_empty();
    } else {
        report.errors.push(
            "Falha ao persistir estado da restauracao de PrintScreen nativo.".to_string(),
        );
    }

    report
}
