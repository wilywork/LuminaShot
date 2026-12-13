use std::env;

use serde::{Deserialize, Serialize};
#[cfg(target_os = "linux")]
use zbus::blocking::{Connection, Proxy};

use super::diagnostics::SessionType;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum LinuxShortcutBackendKind {
    WaylandPortal,
    GnomeCustomKeybinding,
    X11,
    EvdevFallback,
}

impl LinuxShortcutBackendKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::WaylandPortal => "wayland-portal",
            Self::GnomeCustomKeybinding => "gnome-custom-keybinding",
            Self::X11 => "x11",
            Self::EvdevFallback => "evdev-fallback",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "wayland-portal" | "wayland" | "portal" => Some(Self::WaylandPortal),
            "gnome-custom-keybinding" | "gnome" | "gsettings" => Some(Self::GnomeCustomKeybinding),
            "x11" => Some(Self::X11),
            "evdev-fallback" | "evdev" => Some(Self::EvdevFallback),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinuxShortcutEnvironment {
    pub session_type: SessionType,
    pub wayland_display: Option<String>,
    pub x11_display: Option<String>,
    pub portal_available: bool,
    pub portal_global_shortcuts_version: Option<u32>,
    pub portal_backend_name: Option<String>,
    pub preferred_backend: Option<LinuxShortcutBackendKind>,
    pub gsettings_available: bool,
    pub evdev_feature_enabled: bool,
}

impl Default for LinuxShortcutEnvironment {
    fn default() -> Self {
        Self {
            session_type: SessionType::Unknown,
            wayland_display: None,
            x11_display: None,
            portal_available: false,
            portal_global_shortcuts_version: None,
            portal_backend_name: None,
            preferred_backend: None,
            gsettings_available: false,
            evdev_feature_enabled: cfg!(feature = "linux-evdev-fallback"),
        }
    }
}

pub fn detect_shortcut_environment(
    preferred_backend: Option<LinuxShortcutBackendKind>,
) -> LinuxShortcutEnvironment {
    let session_type = detect_session_type();
    let wayland_display = env::var("WAYLAND_DISPLAY").ok();
    let x11_display = env::var("DISPLAY").ok();
    let (portal_available, portal_version, portal_backend_name) = detect_portal_support();
    let gsettings_available = super::native_printscreen::has_gsettings();

    LinuxShortcutEnvironment {
        session_type,
        wayland_display,
        x11_display,
        portal_available,
        portal_global_shortcuts_version: portal_version,
        portal_backend_name,
        preferred_backend,
        gsettings_available,
        evdev_feature_enabled: cfg!(feature = "linux-evdev-fallback"),
    }
}

pub fn backend_supported_in_environment(
    backend: LinuxShortcutBackendKind,
    environment: &LinuxShortcutEnvironment,
) -> bool {
    match backend {
        LinuxShortcutBackendKind::WaylandPortal => {
            environment.session_type == SessionType::Wayland
                && environment.portal_available
        }
        LinuxShortcutBackendKind::GnomeCustomKeybinding => environment.gsettings_available,
        LinuxShortcutBackendKind::X11 => environment.session_type == SessionType::X11,
        LinuxShortcutBackendKind::EvdevFallback => environment.evdev_feature_enabled,
    }
}

pub fn choose_backend(
    environment: &LinuxShortcutEnvironment,
) -> (LinuxShortcutBackendKind, &'static str) {
    if let Some(preferred) = environment.preferred_backend {
        if backend_supported_in_environment(preferred, environment) {
            return (preferred, "preferred-backend");
        }
    }

    // On GNOME environments (both Wayland and X11), use native gsettings custom keybindings.
    // This configures shortcuts silently without showing the intrusive XDG Desktop Portal modal.
    if environment.gsettings_available {
        return (
            LinuxShortcutBackendKind::GnomeCustomKeybinding,
            "gnome-desktop-binding",
        );
    }

    if environment.session_type == SessionType::Wayland && environment.portal_available {
        return (LinuxShortcutBackendKind::WaylandPortal, "wayland-portal-available");
    }

    if environment.session_type == SessionType::X11 {
        return (LinuxShortcutBackendKind::X11, "x11-session");
    }

    if environment.evdev_feature_enabled {
        return (
            LinuxShortcutBackendKind::EvdevFallback,
            "evdev-fallback-enabled",
        );
    }

    (LinuxShortcutBackendKind::WaylandPortal, "fallback-no-supported-backend")
}

fn detect_session_type() -> SessionType {
    let from_env = env::var("XDG_SESSION_TYPE")
        .ok()
        .unwrap_or_default()
        .to_ascii_lowercase();

    if from_env == "wayland" || env::var_os("WAYLAND_DISPLAY").is_some() {
        return SessionType::Wayland;
    }

    if from_env == "x11" || env::var_os("DISPLAY").is_some() {
        return SessionType::X11;
    }

    SessionType::Unknown
}

#[cfg(target_os = "linux")]
fn detect_portal_support() -> (bool, Option<u32>, Option<String>) {
    let connection = match Connection::session() {
        Ok(connection) => connection,
        Err(error) => {
            println!(
                "[LuminaShot][shortcuts/linux] portal detection failed opening session bus error={}",
                error
            );
            return (false, None, None);
        }
    };

    let proxy = match Proxy::new(
        &connection,
        "org.freedesktop.portal.Desktop",
        "/org/freedesktop/portal/desktop",
        "org.freedesktop.portal.GlobalShortcuts",
    ) {
        Ok(proxy) => proxy,
        Err(error) => {
            println!(
                "[LuminaShot][shortcuts/linux] portal detection missing GlobalShortcuts interface error={}",
                error
            );
            return (false, None, None);
        }
    };

    let version = proxy.get_property::<u32>("version").ok();
    let backend_name = proxy.get_property::<String>("backend").ok();

    (version.is_some(), version, backend_name)
}

#[cfg(not(target_os = "linux"))]
fn detect_portal_support() -> (bool, Option<u32>, Option<String>) {
    (false, None, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_wayland_portal_first() {
        let environment = LinuxShortcutEnvironment {
            session_type: SessionType::Wayland,
            portal_available: true,
            ..LinuxShortcutEnvironment::default()
        };
        let (backend, _) = choose_backend(&environment);
        assert_eq!(backend, LinuxShortcutBackendKind::WaylandPortal);
    }

    #[test]
    fn selects_x11_when_available() {
        let environment = LinuxShortcutEnvironment {
            session_type: SessionType::X11,
            ..LinuxShortcutEnvironment::default()
        };
        let (backend, _) = choose_backend(&environment);
        assert_eq!(backend, LinuxShortcutBackendKind::X11);
    }

    #[test]
    fn falls_back_to_evdev_only_when_enabled() {
        let enabled = LinuxShortcutEnvironment {
            session_type: SessionType::Unknown,
            evdev_feature_enabled: true,
            ..LinuxShortcutEnvironment::default()
        };
        let (backend_enabled, _) = choose_backend(&enabled);
        assert_eq!(backend_enabled, LinuxShortcutBackendKind::EvdevFallback);

        let disabled = LinuxShortcutEnvironment {
            session_type: SessionType::Unknown,
            evdev_feature_enabled: false,
            ..LinuxShortcutEnvironment::default()
        };
        let (_, reason) = choose_backend(&disabled);
        assert_eq!(reason, "fallback-no-supported-backend");
    }

    #[test]
    fn selects_gnome_custom_keybinding_on_wayland() {
        let environment = LinuxShortcutEnvironment {
            session_type: SessionType::Wayland,
            portal_available: true,
            gsettings_available: true,
            ..LinuxShortcutEnvironment::default()
        };
        let (backend, reason) = choose_backend(&environment);
        assert_eq!(backend, LinuxShortcutBackendKind::GnomeCustomKeybinding);
        assert_eq!(reason, "gnome-desktop-binding");
    }

    #[test]
    fn accepts_preferred_backend_when_supported() {
        let environment = LinuxShortcutEnvironment {
            session_type: SessionType::X11,
            preferred_backend: Some(LinuxShortcutBackendKind::X11),
            ..LinuxShortcutEnvironment::default()
        };
        let (backend, reason) = choose_backend(&environment);
        assert_eq!(backend, LinuxShortcutBackendKind::X11);
        assert_eq!(reason, "preferred-backend");
    }
}
