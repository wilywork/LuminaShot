use std::process::Command;
use std::sync::OnceLock;

use image::RgbaImage;

use super::util::{binary_exists, run_capture_to_file, temp_capture_path};

static HAS_GRIM_BINARY: OnceLock<bool> = OnceLock::new();
static HAS_GNOME_SCREENSHOT_BINARY: OnceLock<bool> = OnceLock::new();

pub fn has_grim() -> bool {
    *HAS_GRIM_BINARY.get_or_init(|| binary_exists("grim"))
}

pub fn has_gnome_screenshot() -> bool {
    *HAS_GNOME_SCREENSHOT_BINARY.get_or_init(|| binary_exists("gnome-screenshot"))
}

pub fn capture_workspace_with_grim() -> Result<RgbaImage, String> {
    if !has_grim() {
        return Err("A ferramenta 'grim' nao esta instalada.".into());
    }

    let output = Command::new("grim")
        .arg("-")
        .output()
        .map_err(|error| format!("Nao foi possivel executar 'grim': {error}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        println!("[LuminaShot][linux-capture] grim failed stderr={}", stderr);
        return Err(if stderr.is_empty() {
            "'grim' retornou erro na captura Wayland.".to_string()
        } else {
            format!("'grim' falhou na captura Wayland: {stderr}")
        });
    }

    image::load_from_memory(&output.stdout)
        .map(|img| img.to_rgba8())
        .map_err(|error| format!("Falha ao decodificar imagem do 'grim': {error}"))
}

pub fn capture_workspace_with_gnome_screenshot() -> Result<RgbaImage, String> {
    if !has_gnome_screenshot() {
        return Err("A ferramenta 'gnome-screenshot' nao esta instalada.".into());
    }

    run_capture_to_file("gnome-screenshot", &["-f"], &temp_capture_path("workspace"))
}

pub fn capture_active_window_with_gnome_screenshot() -> Result<RgbaImage, String> {
    run_capture_to_file(
        "gnome-screenshot",
        &["-w", "-f"],
        &temp_capture_path("active-window"),
    )
}
