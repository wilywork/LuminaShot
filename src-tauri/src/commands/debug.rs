use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

use tauri::{AppHandle, Manager, Runtime};

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default()
}

fn debug_log_directory<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path()
        .app_log_dir()
        .map_err(|error| format!("Falha ao localizar a pasta de logs: {error}"))
}

fn ensure_debug_log_directory<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let directory = debug_log_directory(app)?;
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Falha ao preparar a pasta de logs: {error}"))?;
    Ok(directory)
}

pub fn log_debug_line<R: Runtime>(app: &AppHandle<R>, source: &str, message: &str) {
    let timestamp = now_millis();
    let line = format!("[LuminaShot][{timestamp}][{source}] {message}");
    println!("{line}");

    if let Ok(directory) = ensure_debug_log_directory(app) {
        let log_path = directory.join("luminashot-debug.log");
        if let Ok(mut log_file) = OpenOptions::new().create(true).append(true).open(&log_path) {
            let _ = writeln!(log_file, "{line}");
        }
    }
}

#[tauri::command]
pub fn debug_log<R: Runtime>(
    app: AppHandle<R>,
    source: String,
    message: String,
) -> Result<String, String> {
    log_debug_line(&app, &source, &message);
    let log_path = ensure_debug_log_directory(&app)?.join("luminashot-debug.log");
    Ok(log_path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn open_debug_log_folder<R: Runtime>(app: AppHandle<R>) -> Result<String, String> {
    let directory = ensure_debug_log_directory(&app)?;
    tauri_plugin_opener::open_path(&directory, None::<String>)
        .map_err(|error| format!("Falha ao abrir a pasta de logs: {error}"))?;
    Ok(directory.to_string_lossy().into_owned())
}
