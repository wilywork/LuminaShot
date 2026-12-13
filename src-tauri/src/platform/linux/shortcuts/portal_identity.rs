use std::{
    env, fs,
    path::{Path, PathBuf},
    str::FromStr,
    sync::{Mutex, OnceLock},
    time::Duration,
};

use ashpd::{AppID, register_host_app};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime};
use zbus::blocking::{Connection, Proxy};

pub const DEFAULT_APP_ID: &str = "com.github.wilywork.luminashot";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinuxPortalIdentityStatus {
    pub app_id: String,
    pub desktop_file_path: Option<String>,
    pub desktop_file_detected: bool,
    pub desktop_file_valid: bool,
    pub icon_detected: bool,
    pub portal_available: bool,
    pub portal_registered: bool,
    pub portal_name_owner: Option<String>,
    pub registration_error: Option<String>,
    pub metadata_valid: bool,
}

impl Default for LinuxPortalIdentityStatus {
    fn default() -> Self {
        Self {
            app_id: DEFAULT_APP_ID.to_string(),
            desktop_file_path: None,
            desktop_file_detected: false,
            desktop_file_valid: false,
            icon_detected: false,
            portal_available: false,
            portal_registered: false,
            portal_name_owner: None,
            registration_error: None,
            metadata_valid: false,
        }
    }
}

#[derive(Default)]
struct PortalIdentityRuntimeState {
    app_id: String,
    last_portal_owner: Option<String>,
    registered_owner: Option<String>,
    last_status: LinuxPortalIdentityStatus,
}

static PORTAL_IDENTITY_STATE: OnceLock<Mutex<PortalIdentityRuntimeState>> = OnceLock::new();

fn runtime_state() -> &'static Mutex<PortalIdentityRuntimeState> {
    PORTAL_IDENTITY_STATE.get_or_init(|| {
        let state = PortalIdentityRuntimeState {
            app_id: DEFAULT_APP_ID.to_string(),
            ..PortalIdentityRuntimeState::default()
        };
        Mutex::new(state)
    })
}

/// Last app id resolved by `ensure_portal_identity`, falling back to the
/// default identifier before the first resolution. Used by code paths without
/// an `AppHandle` (e.g. the capture portal connection).
pub fn cached_app_id() -> String {
    runtime_state()
        .lock()
        .map(|state| state.app_id.clone())
        .unwrap_or_else(|_| DEFAULT_APP_ID.to_string())
}

pub fn resolve_app_id<R: Runtime>(app_handle: &AppHandle<R>) -> String {
    let mut candidates = Vec::<String>::new();

    let mut push_unique = |value: String| {
        let normalized = value.trim();
        if normalized.is_empty() {
            return;
        }

        let normalized = normalized.to_string();
        if !candidates.iter().any(|item| item == &normalized) {
            candidates.push(normalized);
        }
    };

    push_unique(app_handle.config().identifier.clone());
    if let Ok(from_env) = env::var("LUMINASHOT_PORTAL_APP_ID") {
        push_unique(from_env);
    }
    if let Ok(flatpak_id) = env::var("FLATPAK_ID") {
        push_unique(flatpak_id);
    }
    push_unique(DEFAULT_APP_ID.to_string());

    candidates
        .into_iter()
        .find(|candidate| AppID::from_str(candidate).is_ok())
        .unwrap_or_else(|| DEFAULT_APP_ID.to_string())
}

fn primary_applications_dir() -> PathBuf {
    if let Some(data_home) = env::var_os("XDG_DATA_HOME") {
        return PathBuf::from(data_home).join("applications");
    }

    if let Some(home) = env::var_os("HOME") {
        return PathBuf::from(home)
            .join(".local")
            .join("share")
            .join("applications");
    }

    env::temp_dir().join("applications")
}

fn desktop_search_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![primary_applications_dir()];

    if let Some(data_dirs) = env::var_os("XDG_DATA_DIRS") {
        for dir in env::split_paths(&data_dirs) {
            let applications = dir.join("applications");
            if !dirs.iter().any(|existing| existing == &applications) {
                dirs.push(applications);
            }
        }
    }

    let system_default = PathBuf::from("/usr/share/applications");
    if !dirs.iter().any(|existing| existing == &system_default) {
        dirs.push(system_default);
    }

    dirs
}

fn find_desktop_file(app_id: &str) -> Option<PathBuf> {
    let mut candidate_names = vec![format!("{app_id}.desktop")];
    let defaults = ["luminashot.desktop", "LuminaShot.desktop", "com.github.wilywork.luminashot.desktop", "io.github.wilywork.luminashot.desktop"];
    for default_name in defaults {
        if !candidate_names.iter().any(|c| c == default_name) {
            candidate_names.push(default_name.to_string());
        }
    }

    for dir in desktop_search_dirs() {
        for file_name in &candidate_names {
            let candidate = dir.join(file_name);
            if candidate.exists() {
                return Some(candidate);
            }
        }
    }
    None
}

fn app_icon_value(app_id: &str) -> String {
    let icon_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("icons")
        .join("128x128.png");

    if icon_path.exists() {
        return icon_path.to_string_lossy().into_owned();
    }

    app_id.to_string()
}

fn desktop_entry_content(app_id: &str) -> String {
    let executable = std::env::current_exe()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| "luminashot".to_string());
    let icon = app_icon_value(app_id);

    // Runtime fallback used only to satisfy the GlobalShortcuts portal lookup
    // by AppID. NoDisplay=true keeps it out of the application menu so it does
    // not duplicate the launcher created by the installer (LuminaShot.desktop).
    format!(
        "[Desktop Entry]\nType=Application\nVersion=1.0\nName=LuminaShot\nComment=Modern screenshot workflow\nExec={executable} %U\nIcon={icon}\nTerminal=false\nCategories=Graphics;Utility;\nStartupNotify=true\nStartupWMClass=luminashot\nNoDisplay=true\nX-LuminaShot-PortalShim=true\n"
    )
}

fn ensure_desktop_file(app_id: &str) -> Result<PathBuf, String> {
    if let Some(path) = find_desktop_file(app_id) {
        let (desktop_file_valid, _) = validate_desktop_file(&path);
        let has_shim_marker = fs::read_to_string(&path)
            .map(|content| content.lines().any(|line| line.starts_with("X-LuminaShot-PortalShim=")))
            .unwrap_or(false);
        if desktop_file_valid && has_shim_marker {
            return Ok(path);
        }

        println!(
            "[LuminaShot][shortcuts/linux/portal_identity] desktop file outdated, regenerating app_id={} path={} shim_marker={}",
            app_id,
            path.display(),
            has_shim_marker
        );
    }

    let applications_dir = primary_applications_dir();
    fs::create_dir_all(&applications_dir).map_err(|error| {
        format!(
            "Falha ao preparar diretorio de desktop entries em {}: {error}",
            applications_dir.display()
        )
    })?;

    let desktop_path = applications_dir.join(format!("{app_id}.desktop"));
    fs::write(&desktop_path, desktop_entry_content(app_id)).map_err(|error| {
        format!(
            "Falha ao gerar desktop entry {}: {error}",
            desktop_path.display()
        )
    })?;

    println!(
        "[LuminaShot][shortcuts/linux/portal_identity] desktop file generated/refreshed path={}",
        desktop_path.display()
    );

    Ok(desktop_path)
}

fn validate_desktop_file(path: &Path) -> (bool, bool) {
    let Ok(content) = fs::read_to_string(path) else {
        return (false, false);
    };

    let has_name = content.lines().any(|line| line.starts_with("Name="));
    let has_exec = content.lines().any(|line| line.starts_with("Exec="));
    let has_icon = content.lines().any(|line| line.starts_with("Icon="));
    let has_categories = content
        .lines()
        .any(|line| line.starts_with("Categories="));
    let has_startup_notify = content
        .lines()
        .any(|line| line.starts_with("StartupNotify="));

    (
        has_name && has_exec && has_icon && has_categories && has_startup_notify,
        has_icon,
    )
}

fn get_portal_name_owner(connection: &Connection) -> Result<Option<String>, String> {
    let proxy = Proxy::new(
        connection,
        "org.freedesktop.DBus",
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus",
    )
    .map_err(|error| format!("Falha ao conectar em org.freedesktop.DBus: {error}"))?;

    match proxy.call_method("GetNameOwner", &("org.freedesktop.portal.Desktop",)) {
        Ok(message) => {
            let owner: String = message
                .body()
                .deserialize()
                .map_err(|error| format!("Falha ao ler owner do portal: {error}"))?;
            Ok(Some(owner))
        }
        Err(error) => {
            let text = error.to_string();
            if text.contains("NameHasNoOwner") || text.contains("org.freedesktop.DBus.Error") {
                return Ok(None);
            }
            Err(format!("Falha ao consultar owner do portal: {text}"))
        }
    }
}

fn register_host_identity(app_id: &str) -> Result<(), String> {
    let app_id = AppID::from_str(app_id).map_err(|error| {
        format!(
            "App ID invalido para registro no portal ({}): {}",
            app_id, error
        )
    })?;

    tauri::async_runtime::block_on(async move {
        match tokio::time::timeout(Duration::from_secs(5), register_host_app(app_id)).await {
            Ok(result) => result
                .map_err(|error| format!("Falha ao registrar app no host portal: {error}")),
            Err(_) => Err(
                "Tempo esgotado ao registrar app no host portal (register_host_app)."
                    .to_string(),
            ),
        }
    })
}

fn ensure_internal(app_id: &str, create_desktop_file: bool) -> LinuxPortalIdentityStatus {
    let mut status = LinuxPortalIdentityStatus {
        app_id: app_id.to_string(),
        ..LinuxPortalIdentityStatus::default()
    };

    let desktop_file = if create_desktop_file {
        ensure_desktop_file(app_id).ok().or_else(|| find_desktop_file(app_id))
    } else {
        find_desktop_file(app_id)
    };

    if let Some(path) = desktop_file {
        let (desktop_file_valid, icon_detected) = validate_desktop_file(&path);
        status.desktop_file_path = Some(path.to_string_lossy().into_owned());
        status.desktop_file_detected = true;
        status.desktop_file_valid = desktop_file_valid;
        status.icon_detected = icon_detected;
    }

    let connection = match Connection::session() {
        Ok(connection) => connection,
        Err(error) => {
            status.registration_error = Some(format!(
                "Falha ao abrir bus de sessao para o portal: {error}"
            ));
            status.metadata_valid = status.desktop_file_valid;
            return status;
        }
    };

    let owner = match get_portal_name_owner(&connection) {
        Ok(owner) => owner,
        Err(error) => {
            status.registration_error = Some(error);
            status.metadata_valid = status.desktop_file_valid;
            return status;
        }
    };

    status.portal_name_owner = owner.clone();
    status.portal_available = owner.is_some();

    let mut should_register = false;
    if let Ok(state) = runtime_state().lock() {
        if state.registered_owner != owner {
            should_register = true;
        }
    }

    if status.portal_available {
        if should_register {
            match register_host_identity(app_id) {
                Ok(()) => {
                    status.portal_registered = true;
                }
                Err(error) => {
                    status.registration_error = Some(error);
                    status.portal_registered = false;
                }
            }
        } else if let Ok(state) = runtime_state().lock() {
            status.portal_registered = state.registered_owner.is_some();
        }
    }

    status.metadata_valid = status.desktop_file_valid;

    if let Ok(mut state) = runtime_state().lock() {
        state.app_id = app_id.to_string();
        state.last_portal_owner = owner.clone();
        if status.portal_registered {
            state.registered_owner = owner;
        } else if should_register {
            state.registered_owner = None;
        }
        state.last_status = status.clone();
    }

    status
}

pub fn ensure_portal_identity<R: Runtime>(
    app_handle: &AppHandle<R>,
    create_desktop_file: bool,
) -> LinuxPortalIdentityStatus {
    let app_id = resolve_app_id(app_handle);
    ensure_internal(&app_id, create_desktop_file)
}

pub fn ensure_with_cached_app_id(create_desktop_file: bool) -> LinuxPortalIdentityStatus {
    let app_id = runtime_state()
        .lock()
        .map(|state| state.app_id.clone())
        .unwrap_or_else(|_| DEFAULT_APP_ID.to_string());

    ensure_internal(&app_id, create_desktop_file)
}
