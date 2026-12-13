use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

use image::RgbaImage;

pub fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default()
}

pub fn temp_capture_path(suffix: &str) -> PathBuf {
    env::temp_dir()
        .join("luminashot")
        .join("linux-native")
        .join(format!("{suffix}-{}.png", now_millis()))
}

pub fn binary_exists(program: &str) -> bool {
    let Some(path) = env::var_os("PATH") else {
        return false;
    };

    for dir in env::split_paths(&path) {
        let full = dir.join(program);
        if full.is_file() {
            return true;
        }
    }

    false
}

pub fn wayland_session() -> bool {
    env::var_os("WAYLAND_DISPLAY").is_some()
        || env::var("XDG_SESSION_TYPE").ok().as_deref() == Some("wayland")
}

pub fn decode_image_file(path: &Path) -> Result<RgbaImage, String> {
    let bytes = fs::read(path).map_err(|error| {
        format!(
            "Falha ao ler imagem capturada pelo sistema em {}: {error}",
            path.display()
        )
    })?;

    image::load_from_memory(&bytes)
        .map(|img| img.to_rgba8())
        .map_err(|error| format!("Falha ao decodificar imagem capturada no Linux: {error}"))
}

pub fn run_capture_to_file(program: &str, args: &[&str], path: &Path) -> Result<RgbaImage, String> {
    println!(
        "[LuminaShot][linux-capture] run_capture_to_file program={} args={:?} path={}",
        program,
        args,
        path.display()
    );

    let parent = path
        .parent()
        .ok_or_else(|| "Caminho temporario invalido para captura.".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|error| format!("Falha ao preparar pasta temporaria de captura: {error}"))?;

    let mut command_args = args.iter().map(|arg| arg.to_string()).collect::<Vec<_>>();
    command_args.push(path.to_string_lossy().to_string());

    let output = Command::new(program)
        .args(&command_args)
        .output()
        .map_err(|error| format!("Nao foi possivel executar '{program}': {error}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        println!(
            "[LuminaShot][linux-capture] command failed program={} stderr={}",
            program, stderr
        );
        return Err(if stderr.is_empty() {
            format!("'{program}' retornou erro na captura.")
        } else {
            format!("'{program}' falhou na captura: {stderr}")
        });
    }

    let result = decode_image_file(path);
    let _ = fs::remove_file(path);
    result
}
