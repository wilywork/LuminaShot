use std::{
    env, fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use crate::models::SavedCapturePayload;

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default()
}

fn sanitize_file_name(file_name: &str) -> String {
    let sanitized = file_name
        .trim()
        .chars()
        .map(|character| match character {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            _ => character,
        })
        .collect::<String>();

    if sanitized.is_empty() {
        format!("luminashot-{}.png", now_millis())
    } else if sanitized.to_ascii_lowercase().ends_with(".png") {
        sanitized
    } else {
        format!("{sanitized}.png")
    }
}

fn default_export_directory() -> PathBuf {
    #[cfg(target_os = "windows")]
    if let Some(profile) = env::var_os("USERPROFILE") {
        return PathBuf::from(profile).join("Pictures").join("LuminaShot");
    }

    #[cfg(not(target_os = "windows"))]
    if let Some(home) = env::var_os("HOME") {
        return PathBuf::from(home).join("Pictures").join("LuminaShot");
    }

    env::temp_dir().join("luminashot").join("exports")
}

fn unique_target_path(directory: &Path, sanitized_name: &str) -> PathBuf {
    let file_path = PathBuf::from(sanitized_name);
    let stem = file_path
        .file_stem()
        .and_then(|value| value.to_str())
        .filter(|value| !value.trim().is_empty())
        .unwrap_or("luminashot")
        .to_string();
    let extension = file_path
        .extension()
        .and_then(|value| value.to_str())
        .filter(|value| !value.trim().is_empty())
        .unwrap_or("png")
        .to_string();

    for index in 0..10_000 {
        let candidate_name = if index == 0 {
            format!("{stem}.{extension}")
        } else {
            format!("{stem}-{index}.{extension}")
        };
        let candidate_path = directory.join(candidate_name);

        if !candidate_path.exists() {
            return candidate_path;
        }
    }

    directory.join(format!("{stem}-{}.{}", now_millis(), extension))
}

fn create_saved_payload(target_path: PathBuf, directory: &Path) -> SavedCapturePayload {
    SavedCapturePayload {
        path: target_path.to_string_lossy().into_owned(),
        directory: directory.to_string_lossy().into_owned(),
        file_name: target_path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("luminashot.png")
            .to_string(),
    }
}

fn prepare_export_target(file_name: String) -> Result<(PathBuf, PathBuf), String> {
    let export_directory = default_export_directory();
    fs::create_dir_all(&export_directory)
        .map_err(|error| format!("Falha ao preparar a pasta de exportacao: {error}"))?;

    let target_path = unique_target_path(&export_directory, &sanitize_file_name(&file_name));

    Ok((export_directory, target_path))
}

#[tauri::command]
pub fn save_capture_file(source_path: String, file_name: String) -> Result<SavedCapturePayload, String> {
    let source_path = PathBuf::from(&source_path);

    if !source_path.exists() {
        return Err("O arquivo temporario da captura nao foi encontrado.".into());
    }

    let (export_directory, target_path) = prepare_export_target(file_name)?;

    fs::copy(&source_path, &target_path)
        .map_err(|error| format!("Falha ao salvar a captura em disco: {error}"))?;

    Ok(create_saved_payload(target_path, &export_directory))
}

#[tauri::command]
pub fn save_capture_bytes(bytes: Vec<u8>, file_name: String) -> Result<SavedCapturePayload, String> {
    let (export_directory, target_path) = prepare_export_target(file_name)?;

    fs::write(&target_path, bytes)
        .map_err(|error| format!("Falha ao salvar a captura renderizada: {error}"))?;

    Ok(create_saved_payload(target_path, &export_directory))
}

#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    tauri_plugin_opener::reveal_item_in_dir(path)
        .map_err(|error| format!("Falha ao abrir a pasta da captura: {error}"))
}

#[tauri::command]
pub fn open_path_with_default_app(path: String) -> Result<(), String> {
    tauri_plugin_opener::open_path(path, None::<String>)
        .map_err(|error| format!("Falha ao abrir a captura no app padrao: {error}"))
}
