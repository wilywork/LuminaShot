use image::RgbaImage;
use std::{collections::HashMap, collections::HashSet, env, fs, path::PathBuf, sync::Mutex};

pub struct StoredWorkspaceCapture {
    pub created_at: String,
    pub id: String,
    pub image: Option<RgbaImage>,
    pub image_path: String,
    pub virtual_x: i32,
    pub virtual_y: i32,
    pub width: u32,
    pub height: u32,
}

impl StoredWorkspaceCapture {
    /// Drops the in-memory pixel buffer so the OS can reclaim the memory.
    /// The image is still accessible from disk via [image_path] for any
    /// subsequent crop operation (at the cost of a file re-read).
    pub fn clear_image(&mut self) {
        self.image = None;
    }
}

pub struct AppState {
    pub latest_workspace_capture: Mutex<Option<StoredWorkspaceCapture>>,
    pub service_mode_enabled: Mutex<bool>,
    #[cfg(not(target_os = "linux"))]
    pub global_shortcuts: Mutex<Vec<String>>,
    /// Pointer position inside each overlay window, as reported by GTK crossing
    /// events. An entry exists only while the pointer is really inside that
    /// window, which makes this the authoritative answer to "which overlay has
    /// the cursor" — GDK's own pointer focus keeps naming a hidden window.
    #[allow(dead_code)]
    pub overlay_pointer: Mutex<HashMap<String, (f64, f64)>>,
    /// Overlay windows whose crossing events are already connected, so arming
    /// is idempotent.
    #[allow(dead_code)]
    pub overlay_pointer_watched: Mutex<HashSet<String>>,
}

pub(crate) fn service_mode_state_path() -> PathBuf {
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

pub(crate) fn install_defaults_marker_path() -> PathBuf {
    service_mode_state_path().with_file_name("install-defaults.v1")
}

fn read_service_mode_enabled() -> bool {
    let marker = install_defaults_marker_path();
    if !marker.exists() {
        // Fresh install / upgrade: default is always true.
        return true;
    }

    let path = service_mode_state_path();
    let Ok(content) = fs::read_to_string(path) else {
        // By default, service mode is enabled on install / first run.
        return true;
    };

    content.trim() == "enabled=1"
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            latest_workspace_capture: Mutex::new(None),
            service_mode_enabled: Mutex::new(read_service_mode_enabled()),
            #[cfg(not(target_os = "linux"))]
            global_shortcuts: Mutex::new(Vec::new()),
            overlay_pointer: Mutex::new(HashMap::new()),
            overlay_pointer_watched: Mutex::new(HashSet::new()),
        }
    }
}
