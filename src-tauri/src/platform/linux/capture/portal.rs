use std::{collections::HashMap, fmt, path::PathBuf, sync::Mutex};

use url::Url;
use zbus::{
    blocking::{Connection, Proxy},
    zvariant::{OwnedValue, Value},
};

use crate::platform::linux::shortcuts::portal_identity;
use crate::platform::NativeWorkspaceCapture;

use super::bounds::WorkspaceBounds;
use super::permissions;
use super::util::now_millis;

const PORTAL_BUS: &str = "org.freedesktop.portal.Desktop";
const PORTAL_PATH: &str = "/org/freedesktop/portal/desktop";
const HOST_REGISTRY_INTERFACE: &str = "org.freedesktop.host.portal.Registry";
const SCREENSHOT_INTERFACE: &str = "org.freedesktop.portal.Screenshot";
const REQUEST_INTERFACE: &str = "org.freedesktop.portal.Request";

const RESPONSE_SUCCESS: u32 = 0;
const RESPONSE_CANCELLED: u32 = 1;

static PORTAL_CONNECTION: Mutex<Option<Connection>> = Mutex::new(None);

enum PortalFailure {
    /// Response code 2: the portal refused the non-interactive request,
    /// typically because the screenshot permission is missing or revoked.
    Denied,
    Cancelled,
    Other(String),
}

impl fmt::Display for PortalFailure {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PortalFailure::Denied => write!(
                formatter,
                "O portal negou a captura nao interativa (sem permissao de screenshot)."
            ),
            PortalFailure::Cancelled => write!(formatter, "A captura foi cancelada pelo portal."),
            PortalFailure::Other(message) => write!(formatter, "{message}"),
        }
    }
}

fn register_connection_identity(connection: &Connection, app_id: &str) {
    let proxy = match Proxy::new(connection, PORTAL_BUS, PORTAL_PATH, HOST_REGISTRY_INTERFACE) {
        Ok(proxy) => proxy,
        Err(error) => {
            println!(
                "[LuminaShot][linux-capture/portal] host registry proxy unavailable error={error}"
            );
            return;
        }
    };

    let options: HashMap<&str, Value> = HashMap::new();
    match proxy.call_method("Register", &(app_id, options)) {
        Ok(_) => println!(
            "[LuminaShot][linux-capture/portal] connection registered app_id={app_id}"
        ),
        // xdg-desktop-portal < 1.18 does not expose the host Registry; the
        // portal then falls back to guessing the app id from the cgroup.
        Err(error) => println!(
            "[LuminaShot][linux-capture/portal] host registry register failed app_id={app_id} error={error}"
        ),
    }
}

/// Returns the cached session connection used for portal capture calls.
///
/// The connection registers itself with the host portal Registry before any
/// other portal call. Without it, xdg-desktop-portal derives the app id from
/// the launcher cgroup (`code` when started from a VSCode terminal,
/// `LuminaShot`/empty when launched from the desktop), so the screenshot
/// permission lookup hits the wrong entry and the capture is denied.
pub fn portal_connection() -> Result<Connection, String> {
    let mut cache = PORTAL_CONNECTION
        .lock()
        .map_err(|_| "Falha ao adquirir o cache de conexao do portal.".to_string())?;

    if let Some(connection) = cache.as_ref() {
        return Ok(connection.clone());
    }

    let connection = Connection::session()
        .map_err(|error| format!("Falha ao abrir conexao D-Bus da sessao: {error}"))?;
    register_connection_identity(&connection, &portal_identity::cached_app_id());
    *cache = Some(connection.clone());
    Ok(connection)
}

fn extract_string_from_owned_value(value: &OwnedValue) -> Option<String> {
    let value_ref: &Value<'_> = value;
    match value_ref {
        Value::Str(text) => Some(text.to_string()),
        Value::ObjectPath(path) => Some(path.to_string()),
        Value::Value(inner) => match inner.as_ref() {
            Value::Str(text) => Some(text.to_string()),
            Value::ObjectPath(path) => Some(path.to_string()),
            _ => None,
        },
        _ => None,
    }
}

fn extract_first_string_from_array(value: &OwnedValue) -> Option<String> {
    Vec::<OwnedValue>::try_from(value.clone())
        .ok()
        .and_then(|items| items.iter().find_map(extract_string_from_owned_value))
}

fn extract_capture_uri(body: &HashMap<String, OwnedValue>) -> Option<String> {
    if let Some(value) = body.get("uri") {
        if let Some(uri) = extract_string_from_owned_value(value) {
            return Some(uri);
        }
    }

    if let Some(value) = body.get("file") {
        if let Some(path) = extract_string_from_owned_value(value) {
            return Some(path);
        }
    }

    if let Some(value) = body.get("uris") {
        if let Some(uri) = extract_first_string_from_array(value) {
            return Some(uri);
        }
    }

    None
}

fn create_request_proxy<'a>(
    connection: &'a Connection,
    handle_token: &str,
) -> Result<Proxy<'a>, String> {
    let unique_identifier = connection
        .unique_name()
        .ok_or_else(|| "Nao foi possivel obter o identificador D-Bus da sessao.".to_string())?
        .trim_start_matches(':')
        .replace('.', "_");

    let path =
        format!("/org/freedesktop/portal/desktop/request/{unique_identifier}/{handle_token}");

    Proxy::new(connection, PORTAL_BUS, path, REQUEST_INTERFACE)
        .map_err(|error| format!("Falha ao preparar request do portal: {error}"))
}

struct GnomeAnimationGuard {
    settings: Option<gtk::gio::Settings>,
    previously_enabled: bool,
}

impl GnomeAnimationGuard {
    fn new() -> Self {
        use gtk::gio::{Settings, SettingsSchemaSource};
        use gtk::prelude::SettingsExt;

        let has_schema = SettingsSchemaSource::default()
            .map(|source| source.lookup("org.gnome.desktop.interface", true).is_some())
            .unwrap_or(false);

        if !has_schema {
            return Self {
                settings: None,
                previously_enabled: false,
            };
        }

        let settings = Settings::new("org.gnome.desktop.interface");
        let previously_enabled = settings.boolean("enable-animations");

        if previously_enabled {
            let _ = settings.set_boolean("enable-animations", false);
            Settings::sync();
        }

        Self {
            settings: Some(settings),
            previously_enabled,
        }
    }
}

impl Drop for GnomeAnimationGuard {
    fn drop(&mut self) {
        if self.previously_enabled {
            if let Some(ref settings) = self.settings {
                use gtk::gio::Settings;
                use gtk::prelude::SettingsExt;
                let _ = settings.set_boolean("enable-animations", true);
                Settings::sync();
            }
        }
    }
}

fn request_screenshot(
    connection: &Connection,
    bounds: WorkspaceBounds,
    interactive: bool,
) -> Result<NativeWorkspaceCapture, PortalFailure> {
    let _anim_guard = GnomeAnimationGuard::new();

    let handle_token = format!("luminashot_{}", now_millis());
    let request_proxy =
        create_request_proxy(connection, &handle_token).map_err(PortalFailure::Other)?;
    let mut response = request_proxy.receive_signal("Response").map_err(|error| {
        PortalFailure::Other(format!("Falha ao aguardar resposta do portal: {error}"))
    })?;

    let mut options = HashMap::new();
    options.insert("handle_token", Value::from(handle_token.as_str()));
    options.insert("modal", Value::from(true));
    options.insert("interactive", Value::from(interactive));

    let screenshot_proxy = Proxy::new(connection, PORTAL_BUS, PORTAL_PATH, SCREENSHOT_INTERFACE)
        .map_err(|error| {
            PortalFailure::Other(format!("Falha ao conectar no portal de screenshot: {error}"))
        })?;

    screenshot_proxy
        .call_method("Screenshot", &("", options))
        .map_err(|error| {
            let err_str = error.to_string();
            if err_str.contains("NotAllowed")
                || err_str.contains("PermissionDenied")
                || err_str.to_lowercase().contains("denied")
            {
                PortalFailure::Denied
            } else {
                PortalFailure::Other(format!("Falha ao solicitar screenshot ao portal: {error}"))
            }
        })?;

    let message = response.next().ok_or_else(|| {
        PortalFailure::Other("O portal nao retornou resposta para a captura.".to_string())
    })?;

    let (code, body): (u32, HashMap<String, OwnedValue>) =
        message.body().deserialize().map_err(|error| {
            PortalFailure::Other(format!("Falha ao decodificar resposta do portal: {error}"))
        })?;

    match code {
        RESPONSE_SUCCESS => {}
        RESPONSE_CANCELLED => return Err(PortalFailure::Cancelled),
        _ => return Err(PortalFailure::Denied),
    }

    let uri_value = extract_capture_uri(&body).ok_or_else(|| {
        let keys = body.keys().cloned().collect::<Vec<_>>();
        PortalFailure::Other(format!(
            "Resposta do portal nao trouxe URI da captura. Chaves retornadas: {keys:?}"
        ))
    })?;
    let file_path = match Url::parse(&uri_value) {
        Ok(uri) => uri.to_file_path().map_err(|_| {
            PortalFailure::Other(
                "A URI de captura do portal nao aponta para um arquivo local.".to_string(),
            )
        })?,
        Err(_) => PathBuf::from(&uri_value),
    };

    if !file_path.exists() {
        return Err(PortalFailure::Other(format!(
            "Arquivo retornado pelo portal nao existe em disco: {}",
            file_path.display()
        )));
    }

    let (image_width, image_height) = image::image_dimensions(&file_path).map_err(|error| {
        PortalFailure::Other(format!(
            "Falha ao ler as dimensoes da captura do portal em {}: {error}",
            file_path.display()
        ))
    })?;

    // The portal always captures the whole workspace. Any difference between
    // the physical image size and the logical bounds comes from Wayland
    // fractional scaling, so the image is kept untouched.
    Ok(NativeWorkspaceCapture {
        width: image_width,
        height: image_height,
        image: None,
        image_path: Some(file_path.to_string_lossy().into_owned()),
        virtual_x: bounds.x,
        virtual_y: bounds.y,
    })
}

pub fn capture_workspace(bounds: WorkspaceBounds) -> Result<NativeWorkspaceCapture, String> {
    let connection = portal_connection()?;
    let app_id = portal_identity::cached_app_id();

    if let Err(error) = permissions::ensure_screenshot_permission(&connection, &app_id) {
        println!("[LuminaShot][linux-capture/portal] permission pre-grant failed error={error}");
    }

    // Attempt 1: Non-interactive screenshot (silent & instant)
    match request_screenshot(&connection, bounds, false) {
        Ok(capture) => Ok(capture),
        Err(PortalFailure::Denied) => {
            println!("[LuminaShot][linux-capture/portal] non-interactive capture denied; refreshing permissions and retrying...");
            // Permission cache may be stale; refresh all candidate permissions
            permissions::invalidate_cache();
            if let Err(error) = permissions::ensure_screenshot_permission(&connection, &app_id) {
                println!("[LuminaShot][linux-capture/portal] retry permission grant failed error={error}");
            }

            // Attempt 2: Retry non-interactive screenshot once
            match request_screenshot(&connection, bounds, false) {
                Ok(capture) => Ok(capture),
                Err(PortalFailure::Denied) => {
                    println!("[LuminaShot][linux-capture/portal] non-interactive capture still denied; falling back to interactive portal dialog...");
                    // Attempt 3: Interactive fallback (shows system confirmation dialog and captures)
                    request_screenshot(&connection, bounds, true).map_err(|error| error.to_string())
                }
                Err(failure) => Err(failure.to_string()),
            }
        }
        Err(failure) => Err(failure.to_string()),
    }
}
