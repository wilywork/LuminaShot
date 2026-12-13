use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum SessionType {
    X11,
    Wayland,
    #[default]
    Unknown,
}

impl SessionType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::X11 => "x11",
            Self::Wayland => "wayland",
            Self::Unknown => "unknown",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum ShortcutHealth {
    #[default]
    WaitingSession,
    Working,
    Conflict,
    Unsupported,
    PermissionPending,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutDiagnostics {
    pub session_type: SessionType,
    pub selected_backend: String,
    pub backend_selected: String,
    pub app_id_current: String,
    pub desktop_file_detected: bool,
    pub portal_available: bool,
    pub portal_registered: bool,
    pub portal_backend_name: Option<String>,
    pub portal_bind_response: Option<String>,
    pub portal_list_response: Option<String>,
    pub shortcut_registered: bool,
    pub requested_accelerator: String,
    pub effective_accelerator: String,
    pub registration_error: Option<String>,
    pub key_conflict: Option<String>,
    pub conflict_detected: bool,
    pub startup_retry_count: u32,
    pub permissions_status: String,
    pub app_id_ok: bool,
    pub desktop_file_ok: bool,
    pub backend_supported: bool,
    pub status: ShortcutHealth,
    pub notes: Vec<String>,
}

impl Default for ShortcutDiagnostics {
    fn default() -> Self {
        Self {
            session_type: SessionType::Unknown,
            selected_backend: "none".to_string(),
            backend_selected: "none".to_string(),
            app_id_current: "".to_string(),
            desktop_file_detected: false,
            portal_available: false,
            portal_registered: false,
            portal_backend_name: None,
            portal_bind_response: None,
            portal_list_response: None,
            shortcut_registered: false,
            requested_accelerator: "PrintScreen".to_string(),
            effective_accelerator: "".to_string(),
            registration_error: None,
            key_conflict: None,
            conflict_detected: false,
            startup_retry_count: 0,
            permissions_status: "unknown".to_string(),
            app_id_ok: false,
            desktop_file_ok: false,
            backend_supported: false,
            status: ShortcutHealth::WaitingSession,
            notes: Vec::new(),
        }
    }
}
