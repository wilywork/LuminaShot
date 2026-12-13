mod bounds;
mod gnome_shell;
mod permissions;
mod portal;
mod tools;
mod util;
mod xcap_backend;

use std::{
    sync::{
        atomic::{AtomicU8, Ordering},
        Mutex,
    },
    time::Instant,
};

use image::RgbaImage;

use crate::platform::linux::shortcuts::portal_identity;
use crate::platform::{NativeWindowCapture, NativeWorkspaceCapture};

use bounds::{detect_workspace_bounds, WorkspaceBounds};
use util::wayland_session;

const TOOL_UNKNOWN: u8 = 0;

static WORKSPACE_TOOL_PREF: AtomicU8 = AtomicU8::new(TOOL_UNKNOWN);
// Serializes D-Bus capture calls: portal and gnome-shell write the capture to
// a file the compositor controls, so overlapping requests can clobber state.
static DBUS_CAPTURE_LOCK: Mutex<()> = Mutex::new(());

struct WorkspaceBackend {
    id: u8,
    name: &'static str,
    capture: fn(WorkspaceBounds) -> Result<NativeWorkspaceCapture, String>,
}

const PORTAL_BACKEND: WorkspaceBackend = WorkspaceBackend {
    id: 1,
    name: "portal-dbus",
    capture: capture_with_portal,
};
const GNOME_SHELL_BACKEND: WorkspaceBackend = WorkspaceBackend {
    id: 2,
    name: "gnome-shell-dbus",
    capture: capture_with_gnome_shell,
};
const XCAP_BACKEND: WorkspaceBackend = WorkspaceBackend {
    id: 3,
    name: "xcap",
    capture: capture_with_xcap,
};
const GRIM_BACKEND: WorkspaceBackend = WorkspaceBackend {
    id: 4,
    name: "grim",
    capture: capture_with_grim,
};
const GNOME_SCREENSHOT_BACKEND: WorkspaceBackend = WorkspaceBackend {
    id: 5,
    name: "gnome-screenshot",
    capture: capture_with_gnome_screenshot,
};

const WAYLAND_BACKENDS: [WorkspaceBackend; 5] = [
    PORTAL_BACKEND,
    GNOME_SHELL_BACKEND,
    GNOME_SCREENSHOT_BACKEND,
    GRIM_BACKEND,
    XCAP_BACKEND,
];

const X11_BACKENDS: [WorkspaceBackend; 4] = [
    XCAP_BACKEND,
    GNOME_SCREENSHOT_BACKEND,
    GRIM_BACKEND,
    PORTAL_BACKEND,
];

fn eager_workspace_capture(bounds: WorkspaceBounds, image: RgbaImage) -> NativeWorkspaceCapture {
    NativeWorkspaceCapture {
        width: image.width(),
        height: image.height(),
        image: Some(image),
        image_path: None,
        virtual_x: bounds.x,
        virtual_y: bounds.y,
    }
}

fn capture_with_portal(bounds: WorkspaceBounds) -> Result<NativeWorkspaceCapture, String> {
    let _lock = DBUS_CAPTURE_LOCK
        .lock()
        .map_err(|_| "Falha ao adquirir exclusao mutua do D-Bus de captura.".to_string())?;
    portal::capture_workspace(bounds)
}

fn capture_with_gnome_shell(bounds: WorkspaceBounds) -> Result<NativeWorkspaceCapture, String> {
    let _lock = DBUS_CAPTURE_LOCK
        .lock()
        .map_err(|_| "Falha ao adquirir exclusao mutua do D-Bus de captura.".to_string())?;
    let connection = portal::portal_connection()?;
    gnome_shell::capture_workspace(&connection, bounds)
}

fn capture_with_xcap(bounds: WorkspaceBounds) -> Result<NativeWorkspaceCapture, String> {
    xcap_backend::capture_workspace().map(|image| eager_workspace_capture(bounds, image))
}

fn capture_with_grim(bounds: WorkspaceBounds) -> Result<NativeWorkspaceCapture, String> {
    tools::capture_workspace_with_grim().map(|image| eager_workspace_capture(bounds, image))
}

fn capture_with_gnome_screenshot(bounds: WorkspaceBounds) -> Result<NativeWorkspaceCapture, String> {
    tools::capture_workspace_with_gnome_screenshot()
        .map(|image| eager_workspace_capture(bounds, image))
}

fn session_backends() -> &'static [WorkspaceBackend] {
    if wayland_session() {
        &WAYLAND_BACKENDS
    } else {
        &X11_BACKENDS
    }
}

/// Pre-opens the registered portal connection and self-grants the screenshot
/// permission so the first shortcut-triggered capture is immediate and never
/// falls back to the interactive GNOME dialog. Cheap and safe to call from a
/// background thread at startup.
pub fn warm_up() {
    if !wayland_session() {
        return;
    }

    match portal::portal_connection() {
        Ok(connection) => {
            let app_id = portal_identity::cached_app_id();
            if let Err(error) = permissions::ensure_screenshot_permission(&connection, &app_id) {
                println!("[LuminaShot][linux-capture] warm-up permission grant failed error={error}");
            } else {
                println!("[LuminaShot][linux-capture] warm-up done app_id={app_id}");
            }
        }
        Err(error) => {
            println!("[LuminaShot][linux-capture] warm-up connection failed error={error}");
        }
    }
}

pub fn capture_workspace() -> Result<NativeWorkspaceCapture, String> {
    println!(
        "[LuminaShot][linux-capture] capture_workspace start session={}",
        if wayland_session() { "wayland" } else { "x11" }
    );

    let bounds = detect_workspace_bounds()?;
    let backends = session_backends();
    let preferred = WORKSPACE_TOOL_PREF.load(Ordering::Relaxed);

    let ordered = backends
        .iter()
        .filter(|backend| backend.id == preferred)
        .chain(backends.iter().filter(|backend| backend.id != preferred));

    let mut failures = Vec::new();

    for backend in ordered {
        let started = Instant::now();

        let result = (backend.capture)(bounds).and_then(|capture| {
            if bounds.raster_scale(capture.width, capture.height).is_some() {
                return Ok(capture);
            }
            if let Some(path) = capture.image_path {
                let _ = std::fs::remove_file(path);
            }
            Err(format!(
                "Captura {}x{} incompativel com o desktop {}x{}.",
                capture.width, capture.height, bounds.width, bounds.height,
            ))
        });
        match result {
            Ok(capture) => {
                WORKSPACE_TOOL_PREF.store(backend.id, Ordering::Relaxed);
                println!(
                    "[LuminaShot][linux-capture] workspace tool={} bounds={bounds:?} image={}x{} elapsed_ms={}",
                    backend.name,
                    capture.width,
                    capture.height,
                    started.elapsed().as_millis()
                );
                return Ok(capture);
            }
            Err(error) => {
                println!(
                    "[LuminaShot][linux-capture] workspace tool={} failed elapsed_ms={} error={}",
                    backend.name,
                    started.elapsed().as_millis(),
                    error
                );
                failures.push(format!("Falha no backend {}: {error}", backend.name));
            }
        }
    }

    Err(failures.join(". "))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Manual integration check against the real session portal. Run with:
    // cargo test --lib -- --ignored capture_workspace_via_real_session
    #[test]
    #[ignore]
    fn capture_workspace_via_real_session() {
        let capture = capture_workspace().expect("workspace capture failed");
        assert!(capture.width > 0 && capture.height > 0);

        if let Some(path) = capture.image_path {
            let _ = std::fs::remove_file(path);
        }
    }
}

pub fn capture_active_window() -> Result<NativeWindowCapture, String> {
    println!(
        "[LuminaShot][linux-capture] capture_active_window start session={}",
        if wayland_session() { "wayland" } else { "x11" }
    );

    let image = tools::capture_active_window_with_gnome_screenshot().map_err(|error| {
        if wayland_session() {
            format!(
                "No Wayland, a captura de janela depende do portal/shell grafico. Erro atual: {error}"
            )
        } else {
            error
        }
    })?;

    Ok(NativeWindowCapture { image, x: 0, y: 0 })
}
