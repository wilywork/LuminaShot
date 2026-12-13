use std::{
    collections::HashMap,
    sync::atomic::{AtomicBool, Ordering},
};

use zbus::{
    blocking::{Connection, Proxy},
    zvariant::OwnedValue,
};

const PERMISSION_STORE_BUS: &str = "org.freedesktop.impl.portal.PermissionStore";
const PERMISSION_STORE_PATH: &str = "/org/freedesktop/impl/portal/PermissionStore";
const PERMISSION_STORE_INTERFACE: &str = "org.freedesktop.impl.portal.PermissionStore";

const SCREENSHOT_TABLE: &str = "screenshot";
const SCREENSHOT_PERMISSION_ID: &str = "screenshot";
const PERMISSION_GRANT: &str = "yes";

static PERMISSION_ENSURED: AtomicBool = AtomicBool::new(false);

/// Drops the in-process cache so the next capture re-checks the permission
/// store (used after the portal denies a request, e.g. permission revoked
/// from GNOME Settings while the app is running).
pub fn invalidate_cache() {
    PERMISSION_ENSURED.store(false, Ordering::Relaxed);
}

fn permission_store_proxy(connection: &Connection) -> Result<Proxy<'_>, String> {
    Proxy::new(
        connection,
        PERMISSION_STORE_BUS,
        PERMISSION_STORE_PATH,
        PERMISSION_STORE_INTERFACE,
    )
    .map_err(|error| format!("Falha ao conectar no PermissionStore do portal: {error}"))
}



/// Collects all candidate application IDs that xdg-desktop-portal might resolve
/// for this host process (unconfined empty string, binary names, package IDs).
pub fn candidate_app_ids(primary_app_id: &str) -> Vec<String> {
    let mut ids = Vec::new();

    let mut add = |val: &str| {
        let trimmed = val.trim();
        let s = trimmed.to_string();
        if !ids.iter().any(|i: &String| i == &s) {
            ids.push(s);
        }
    };

    add(primary_app_id);
    add(""); // empty string: unsandboxed / unconfined caller
    add("luminashot");
    add("LuminaShot");
    add("com.github.wilywork.luminashot");
    add("io.github.wilywork.luminashot");

    if let Ok(exe) = std::env::current_exe() {
        if let Some(stem) = exe.file_stem().and_then(|s| s.to_str()) {
            add(stem);
        }
        if let Some(name) = exe.file_name().and_then(|s| s.to_str()) {
            add(name);
        }
    }

    if let Ok(comm) = std::fs::read_to_string("/proc/self/comm") {
        add(comm.trim());
    }

    if let Ok(flatpak_id) = std::env::var("FLATPAK_ID") {
        add(&flatpak_id);
    }

    if let Ok(snap_name) = std::env::var("SNAP_NAME") {
        add(&snap_name);
    }

    if let Ok(appimage) = std::env::var("APPIMAGE") {
        let path = std::path::Path::new(&appimage);
        if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
            add(stem);
        }
        if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
            add(name);
        }
    }

    ids
}

/// Guarantees the screenshot permission table grants `yes` to all candidate app IDs, so
/// `org.freedesktop.portal.Screenshot` with `interactive=false` succeeds
/// silently instead of returning code 2 or opening the GNOME dialog.
///
/// Host (non-sandboxed) apps have full write access to the permission store,
/// which makes the self-grant legitimate from the portal's point of view.
pub fn ensure_screenshot_permission(connection: &Connection, app_id: &str) -> Result<(), String> {
    if PERMISSION_ENSURED.load(Ordering::Relaxed) {
        return Ok(());
    }

    let proxy = permission_store_proxy(connection)?;
    let candidates = candidate_app_ids(app_id);

    let current_permissions: HashMap<String, Vec<String>> = proxy
        .call_method("Lookup", &(SCREENSHOT_TABLE, SCREENSHOT_PERMISSION_ID))
        .ok()
        .and_then(|message| {
            let (permissions, _data): (HashMap<String, Vec<String>>, OwnedValue) =
                message.body().deserialize().ok()?;
            Some(permissions)
        })
        .unwrap_or_default();

    for candidate in &candidates {
        let already_granted = current_permissions
            .get(candidate)
            .map(|permissions| permissions.iter().any(|value| value == PERMISSION_GRANT))
            .unwrap_or(false);

        if !already_granted {
            if let Err(error) = proxy.call_method(
                "SetPermission",
                &(
                    SCREENSHOT_TABLE,
                    true,
                    SCREENSHOT_PERMISSION_ID,
                    candidate.as_str(),
                    vec![PERMISSION_GRANT],
                ),
            ) {
                println!(
                    "[LuminaShot][linux-capture/permissions] failed to set permission for app_id={candidate:?} error={error}"
                );
            } else {
                println!(
                    "[LuminaShot][linux-capture/permissions] screenshot permission granted app_id={candidate:?}"
                );
            }
        }
    }

    PERMISSION_ENSURED.store(true, Ordering::Relaxed);
    Ok(())
}
