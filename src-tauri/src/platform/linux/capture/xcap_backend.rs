use image::RgbaImage;
use x11rb::{connection::Connection, protocol::randr::ConnectionExt};
use xcap::Monitor;

/// Captures every monitor with xcap and composes them by their real virtual
/// desktop positions. Works on X11; on Wayland it depends on compositor
/// protocols GNOME does not expose, so it normally fails there.
pub fn capture_workspace() -> Result<RgbaImage, String> {
    let monitors =
        Monitor::all().map_err(|error| format!("Falha ao listar monitores para xcap: {error}"))?;

    if monitors.is_empty() {
        return Err("Nenhum monitor encontrado para xcap".into());
    }

    // xcap crops in native XRandR pixels, but its public x()/y() already
    // divide and truncate by the desktop DPI. Read the original coordinates
    // to place captures without losing offsets under fractional scaling.
    let (connection, screen) = x11rb::connect(None).map_err(|error| error.to_string())?;
    let root = connection.setup().roots[screen].root;
    let geometry = connection
        .randr_get_monitors(root, true)
        .map_err(|error| error.to_string())?
        .reply()
        .map_err(|error| error.to_string())?;

    let mut captured = Vec::with_capacity(monitors.len());
    let mut min_x = i32::MAX;
    let mut min_y = i32::MAX;
    let mut max_x = i32::MIN;
    let mut max_y = i32::MIN;

    for monitor in monitors {
        let output = monitor.id().map_err(|error| error.to_string())?;
        let rect = geometry
            .monitors
            .iter()
            .find(|monitor| monitor.outputs.contains(&output))
            .ok_or("O monitor mudou durante a captura XRandR.")?;
        let (x, y) = (i32::from(rect.x), i32::from(rect.y));
        let image = monitor.capture_image().map_err(|error| error.to_string())?;
        if image.dimensions() != (u32::from(rect.width), u32::from(rect.height)) {
            return Err("A imagem nao corresponde a geometria do monitor XRandR.".into());
        }

        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x + image.width() as i32);
        max_y = max_y.max(y + image.height() as i32);
        captured.push((x, y, image));
    }

    let total_width = (max_x - min_x) as u32;
    let total_height = (max_y - min_y) as u32;

    if total_width == 0 || total_height == 0 {
        return Err("Dimensoes invalidas para composicao de xcap".into());
    }

    let mut workspace_image = RgbaImage::new(total_width, total_height);

    for (x, y, image) in captured {
        image::imageops::overlay(
            &mut workspace_image,
            &image,
            (x - min_x) as i64,
            (y - min_y) as i64,
        );
    }

    Ok(workspace_image)
}
