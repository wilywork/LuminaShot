use std::{
    env, fs,
    path::{Path, PathBuf},
};

use serde::Serialize;
use tauri::{Manager, Runtime, State, WebviewWindow};

use crate::service_mode;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceCapabilities {
    pub can_install_service_mode: bool,
    pub can_toggle_launch_at_login: bool,
    pub can_minimize_to_tray: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceStatus {
    pub os: String,
    pub service_mode_enabled: bool,
    pub launch_at_login_enabled: bool,
    pub capabilities: ServiceCapabilities,
    pub detail: String,
}

fn service_mode_state_path() -> PathBuf {
    #[cfg(target_os = "windows")]
    if let Some(app_data) = env::var_os("APPDATA") {
        return PathBuf::from(app_data)
            .join("LuminaShot")
            .join("service-mode.state");
    }

    #[cfg(target_os = "macos")]
    if let Some(home) = env::var_os("HOME") {
        return PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("LuminaShot")
            .join("service-mode.state");
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    if let Some(config_home) = env::var_os("XDG_CONFIG_HOME") {
        return PathBuf::from(config_home)
            .join("luminashot")
            .join("service-mode.state");
    }

    if let Some(home) = env::var_os("HOME") {
        return PathBuf::from(home)
            .join(".config")
            .join("luminashot")
            .join("service-mode.state");
    }

    env::temp_dir()
        .join("luminashot")
        .join("service-mode.state")
}

fn ensure_parent_directory(path: &Path) -> Result<(), String> {
    let Some(parent) = path.parent() else {
        return Ok(());
    };
    fs::create_dir_all(parent).map_err(|error| error.to_string())
}

#[cfg(target_os = "windows")]
fn launch_at_login_marker_path() -> PathBuf {
    if let Some(app_data) = env::var_os("APPDATA") {
        return PathBuf::from(app_data)
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs")
            .join("Startup")
            .join("LuminaShot-LaunchAtLogin.enabled");
    }
    env::temp_dir().join("LuminaShot-LaunchAtLogin.enabled")
}

#[cfg(target_os = "windows")]
fn set_launch_at_login_windows(app_executable: &str, enabled: bool) -> Result<(), String> {
    use windows::{
        core::w,
        Win32::System::Registry::{
            RegCloseKey, RegCreateKeyW, RegDeleteValueW, RegSetValueExW, HKEY,
            HKEY_CURRENT_USER, REG_SZ,
        },
    };

    let marker = launch_at_login_marker_path();
    if marker.exists() {
        let _ = fs::remove_file(&marker);
    }

    unsafe {
        let mut hkey = HKEY::default();
        RegCreateKeyW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"),
            &mut hkey,
        )
        .ok()
        .map_err(|e| format!("Falha ao abrir chave de registro do Windows: {e}"))?;

        let result = if enabled {
            let formatted_path = format!("\"{app_executable}\" --autostart");
            let wide_path: Vec<u16> = formatted_path
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let byte_slice = std::slice::from_raw_parts(
                wide_path.as_ptr() as *const u8,
                wide_path.len() * 2,
            );
            RegSetValueExW(
                hkey,
                w!("LuminaShot"),
                None,
                REG_SZ,
                Some(byte_slice),
            )
        } else {
            RegDeleteValueW(hkey, w!("LuminaShot"))
        };

        let _ = RegCloseKey(hkey);
        if enabled && result.is_err() {
            return Err(format!("Falha ao salvar inicializacao no registro: {:?}", result));
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn is_launch_at_login_enabled_windows() -> bool {
    use windows::{
        core::w,
        Win32::System::Registry::{
            RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
        },
    };
    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"),
            None,
            KEY_READ,
            &mut hkey,
        )
        .is_ok()
        {
            let res = RegQueryValueExW(hkey, w!("LuminaShot"), None, None, None, None);
            let _ = RegCloseKey(hkey);
            res.is_ok()
        } else {
            false
        }
    }
}

#[cfg(target_os = "macos")]
fn launch_agent_plist_path() -> PathBuf {
    if let Some(home) = env::var_os("HOME") {
        return PathBuf::from(home)
            .join("Library")
            .join("LaunchAgents")
            .join("com.wilywork.luminashot.launch-at-login.plist");
    }
    env::temp_dir().join("com.wilywork.luminashot.launch-at-login.plist")
}

#[cfg(target_os = "macos")]
fn set_launch_at_login_macos(app_executable: &str, enabled: bool) -> Result<(), String> {
    let plist_path = launch_agent_plist_path();
    if enabled {
        ensure_parent_directory(&plist_path)?;
        let plist = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.wilywork.luminashot.launch-at-login</string>
  <key>ProgramArguments</key>
  <array>
    <string>{app_executable}</string>
    <string>--autostart</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
</dict>
</plist>
"#,
        );
        fs::write(&plist_path, plist).map_err(|error| error.to_string())?;
    } else if plist_path.exists() {
        fs::remove_file(&plist_path).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn is_launch_at_login_enabled_macos() -> bool {
    launch_agent_plist_path().exists()
}

#[cfg(target_os = "linux")]
fn autostart_desktop_path() -> PathBuf {
    if let Some(config_home) = env::var_os("XDG_CONFIG_HOME") {
        return PathBuf::from(config_home)
            .join("autostart")
            .join("luminashot.desktop");
    }

    if let Some(home) = env::var_os("HOME") {
        return PathBuf::from(home)
            .join(".config")
            .join("autostart")
            .join("luminashot.desktop");
    }

    env::temp_dir().join("luminashot.desktop")
}

#[cfg(target_os = "linux")]
fn set_launch_at_login_linux(app_executable: &str, enabled: bool) -> Result<(), String> {
    let desktop_path = autostart_desktop_path();
    if enabled {
        ensure_parent_directory(&desktop_path)?;
        let desktop_entry = format!(
            "[Desktop Entry]\nType=Application\nVersion=1.0\nName=LuminaShot\nComment=LuminaShot background service mode\nExec=\"{app_executable}\" --autostart\nX-GNOME-Autostart-enabled=true\nTerminal=false\n"
        );
        fs::write(&desktop_path, desktop_entry).map_err(|error| error.to_string())?;
    } else if desktop_path.exists() {
        fs::remove_file(&desktop_path).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn is_launch_at_login_enabled_linux() -> bool {
    autostart_desktop_path().exists()
}

fn current_os() -> String {
    if cfg!(target_os = "windows") {
        return "windows".into();
    }
    if cfg!(target_os = "macos") {
        return "macos".into();
    }
    if cfg!(target_os = "linux") {
        return "linux".into();
    }
    "unknown".into()
}

fn get_launch_at_login_enabled() -> bool {
    #[cfg(target_os = "windows")]
    {
        return is_launch_at_login_enabled_windows();
    }
    #[cfg(target_os = "macos")]
    {
        return is_launch_at_login_enabled_macos();
    }
    #[cfg(target_os = "linux")]
    {
        return is_launch_at_login_enabled_linux();
    }
    #[allow(unreachable_code)]
    false
}

fn set_launch_at_login(enabled: bool, app_executable: &str) -> Result<(), String> {
    let _ = app_executable;
    #[cfg(target_os = "windows")]
    {
        return set_launch_at_login_windows(app_executable, enabled);
    }
    #[cfg(target_os = "macos")]
    {
        return set_launch_at_login_macos(app_executable, enabled);
    }
    #[cfg(target_os = "linux")]
    {
        return set_launch_at_login_linux(app_executable, enabled);
    }
    #[allow(unreachable_code)]
    Err("Plataforma sem suporte para autostart.".into())
}

fn write_service_mode_enabled(enabled: bool) -> Result<(), String> {
    let state_path = service_mode_state_path();
    ensure_parent_directory(&state_path)?;
    let content = if enabled { "enabled=1" } else { "enabled=0" };
    fs::write(state_path, content).map_err(|error| error.to_string())
}

fn install_defaults_marker_path() -> PathBuf {
    service_mode_state_path().with_file_name("install-defaults.v1")
}

/// Applies the defaults for a fresh installation exactly once.
pub(crate) fn initialize_install_defaults(app_state: &AppState) -> Result<(), String> {
    let marker_path = install_defaults_marker_path();
    if marker_path.exists() {
        return Ok(());
    }

    let app_executable = std::env::current_exe()
        .map_err(|error| error.to_string())?
        .to_string_lossy()
        .into_owned();

    set_launch_at_login(true, &app_executable)?;
    write_service_mode_enabled(true)?;
    ensure_parent_directory(&marker_path)?;
    let _ = fs::write(&marker_path, "1");

    if let Ok(mut service_enabled) = app_state.service_mode_enabled.lock() {
        *service_enabled = true;
    }

    Ok(())
}

/// Synchronizes the existing autostart entry so any older autostart entry
/// without `--autostart` is upgraded to include the flag.
pub(crate) fn sync_launch_at_login_command() -> Result<(), String> {
    if get_launch_at_login_enabled() {
        let app_executable = std::env::current_exe()
            .map_err(|error| error.to_string())?
            .to_string_lossy()
            .into_owned();
        set_launch_at_login(true, &app_executable)?;
    }
    Ok(())
}

fn build_service_status(state: &State<'_, AppState>) -> Result<ServiceStatus, String> {
    let service_mode_enabled = *state
        .service_mode_enabled
        .lock()
        .map_err(|_| "Falha ao ler estado de modo servico.".to_string())?;
    let launch_at_login_enabled = get_launch_at_login_enabled();
    let os = current_os();

    let detail = match os.as_str() {
        "windows" => {
            "Windows: modo servico simulado com minimizacao em bandeja e marcador de inicializacao."
        }
        "macos" => "macOS: usa LaunchAgents para login automatico e modo servico em background.",
        "linux" => "Linux: usa arquivo .desktop em autostart e modo servico em background.",
        _ => "Plataforma sem suporte completo para modo servico.",
    };

    Ok(ServiceStatus {
        os,
        service_mode_enabled,
        launch_at_login_enabled,
        capabilities: ServiceCapabilities {
            can_install_service_mode: true,
            can_toggle_launch_at_login: true,
            can_minimize_to_tray: true,
        },
        detail: detail.into(),
    })
}

#[tauri::command]
pub async fn save_clipboard_history_before_update<R: Runtime>(
    window: WebviewWindow<R>,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("Atualize o LuminaShot pela janela principal.".into());
    }

    tauri::async_runtime::spawn_blocking(crate::clipboard_history::save_before_update)
        .await
        .map_err(|_| "Não foi possível preparar o histórico do clipboard para a atualização.")?
}

#[tauri::command]
pub fn restart_after_update<R: Runtime>(window: WebviewWindow<R>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Reinicie o LuminaShot pela janela principal.".into());
    }

    window.app_handle().request_restart();
    Ok(())
}

#[tauri::command]
pub fn get_service_status(state: State<'_, AppState>) -> Result<ServiceStatus, String> {
    build_service_status(&state)
}

#[tauri::command]
pub fn set_service_mode_enabled<R: Runtime>(
    enabled: bool,
    window: WebviewWindow<R>,
    state: State<'_, AppState>,
) -> Result<ServiceStatus, String> {
    {
        let mut service_mode_enabled = state
            .service_mode_enabled
            .lock()
            .map_err(|_| "Falha ao atualizar estado de modo servico.".to_string())?;
        *service_mode_enabled = enabled;
    }

    write_service_mode_enabled(enabled)?;
    service_mode::set_service_tray_visible(window.app_handle(), enabled)?;

    build_service_status(&state)
}

#[tauri::command]
pub fn set_launch_at_login_enabled<R: Runtime>(
    enabled: bool,
    _window: WebviewWindow<R>,
    state: State<'_, AppState>,
) -> Result<ServiceStatus, String> {
    let app_executable = std::env::current_exe()
        .map_err(|error| error.to_string())?
        .to_string_lossy()
        .into_owned();

    set_launch_at_login(enabled, &app_executable)?;
    build_service_status(&state)
}
