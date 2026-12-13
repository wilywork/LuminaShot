use crate::bootstrap::{bootstrap_snapshot, command_catalog, BootstrapSnapshot, NativeCommandSpec};

#[tauri::command]
pub fn get_bootstrap_snapshot() -> BootstrapSnapshot {
    bootstrap_snapshot()
}

#[tauri::command]
pub fn get_command_catalog() -> Vec<NativeCommandSpec> {
    command_catalog()
}
