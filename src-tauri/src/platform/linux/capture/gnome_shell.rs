use std::fs;

use zbus::blocking::{Connection, Proxy};

use crate::platform::NativeWorkspaceCapture;

use super::bounds::WorkspaceBounds;
use super::util::temp_capture_path;

/// Captures the workspace through `org.gnome.Shell.Screenshot`.
///
/// GNOME >= 41 restricts this interface to allowlisted callers, so on modern
/// systems it usually fails with AccessDenied. It is kept as a fallback for
/// older GNOME sessions where the portal is unavailable.
pub fn capture_workspace(
    connection: &Connection,
    bounds: WorkspaceBounds,
) -> Result<NativeWorkspaceCapture, String> {
    let proxy = Proxy::new(
        connection,
        "org.gnome.Shell.Screenshot",
        "/org/gnome/Shell/Screenshot",
        "org.gnome.Shell.Screenshot",
    )
    .map_err(|error| format!("Falha ao conectar no gnome-shell screenshot: {error}"))?;

    let path = temp_capture_path("wayland-shell");
    let parent = path
        .parent()
        .ok_or_else(|| "Caminho temporario invalido para captura D-Bus.".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|error| format!("Falha ao preparar pasta temporaria D-Bus: {error}"))?;

    let file_name = path.to_string_lossy().to_string();
    proxy
        .call_method(
            "ScreenshotArea",
            &(
                bounds.x,
                bounds.y,
                bounds.width as i32,
                bounds.height as i32,
                false,
                file_name.as_str(),
            ),
        )
        .map_err(|error| format!("Falha ao solicitar ScreenshotArea no gnome-shell: {error}"))?;

    let (image_width, image_height) = image::image_dimensions(&path).map_err(|error| {
        format!(
            "Falha ao ler as dimensoes da captura gnome-shell em {}: {error}",
            path.display()
        )
    })?;

    Ok(NativeWorkspaceCapture {
        width: image_width,
        height: image_height,
        image: None,
        image_path: Some(path.to_string_lossy().into_owned()),
        virtual_x: bounds.x,
        virtual_y: bounds.y,
    })
}
