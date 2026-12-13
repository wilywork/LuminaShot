use image::RgbaImage;
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

use crate::platform::{NativeWindowCapture, NativeWorkspaceCapture};

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default()
}

fn temp_capture_path(suffix: &str) -> PathBuf {
    env::temp_dir()
        .join("luminashot")
        .join("macos-native")
        .join(format!("{suffix}-{}.png", now_millis()))
}

fn decode_image_file(path: &Path) -> Result<RgbaImage, String> {
    let bytes = fs::read(path).map_err(|error| {
        format!(
            "Falha ao ler imagem capturada pelo sistema em {}: {error}",
            path.display()
        )
    })?;

    image::load_from_memory(&bytes)
        .map(|img| img.to_rgba8())
        .map_err(|error| format!("Falha ao decodificar imagem capturada no macOS: {error}"))
}

fn run_capture_to_file(args: &[&str], path: &Path) -> Result<RgbaImage, String> {
    let parent = path
        .parent()
        .ok_or_else(|| "Caminho temporario invalido para captura.".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|error| format!("Falha ao preparar pasta temporaria de captura: {error}"))?;

    let mut command_args = args.iter().map(|arg| arg.to_string()).collect::<Vec<_>>();
    command_args.push(path.to_string_lossy().to_string());

    let output = Command::new("screencapture")
        .args(&command_args)
        .output()
        .map_err(|error| format!("Nao foi possivel executar 'screencapture': {error}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "'screencapture' retornou erro na captura.".to_string()
        } else {
            format!("'screencapture' falhou na captura: {stderr}")
        });
    }

    let result = decode_image_file(path);
    let _ = fs::remove_file(path);
    result
}

fn parse_frontmost_window_bounds() -> Result<(i32, i32, u32, u32), String> {
    let script = r#"
        tell application "System Events"
            tell (first process whose frontmost is true)
                set p to position of front window
                set s to size of front window
                return (item 1 of p as text) & "," & (item 2 of p as text) & "," & (item 1 of s as text) & "," & (item 2 of s as text)
            end tell
        end tell
    "#;

    let output = Command::new("osascript")
        .arg("-e")
        .arg(script)
        .output()
        .map_err(|error| format!("Nao foi possivel executar 'osascript': {error}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "Nao foi possivel obter a janela em foco no macOS.".to_string()
        } else {
            format!("Falha ao consultar janela em foco no macOS: {stderr}")
        });
    }

    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let values = text
        .split(',')
        .map(|value| value.trim().parse::<i32>())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Resposta invalida do 'osascript' para bounds da janela: {error}"))?;

    if values.len() != 4 || values[2] <= 0 || values[3] <= 0 {
        return Err("Bounds invalidos para janela em foco no macOS.".to_string());
    }

    Ok((values[0], values[1], values[2] as u32, values[3] as u32))
}

pub fn capture_workspace() -> Result<NativeWorkspaceCapture, String> {
    let image = run_capture_to_file(&["-x"], &temp_capture_path("workspace"))?;
    let width = image.width();
    let height = image.height();

    Ok(NativeWorkspaceCapture {
        image: Some(image),
        image_path: None,
        width,
        height,
        virtual_x: 0,
        virtual_y: 0,
    })
}

pub fn capture_active_window() -> Result<NativeWindowCapture, String> {
    let (x, y, width, height) = parse_frontmost_window_bounds()?;
    let region_arg = format!("{x},{y},{width},{height}");
    let image = run_capture_to_file(&["-x", "-R", &region_arg], &temp_capture_path("active-window"))?;

    Ok(NativeWindowCapture { image, x, y })
}
