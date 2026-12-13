use image::RgbaImage;

pub struct NativeWorkspaceCapture {
    pub image: Option<RgbaImage>,
    pub image_path: Option<String>,
    pub virtual_x: i32,
    pub virtual_y: i32,
    pub width: u32,
    pub height: u32,
}

pub struct NativeWindowCapture {
    pub image: RgbaImage,
    pub x: i32,
    pub y: i32,
}

pub mod shortcut;

#[cfg(target_os = "windows")]
pub mod windows;

#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(target_os = "linux")]
pub(crate) use linux::recording;
#[cfg(target_os = "windows")]
pub(crate) use windows::recording;

#[cfg(any(target_os = "windows", target_os = "linux"))]
pub(crate) const MAX_RECORDING_COUNTDOWN_SECONDS: u8 = 10;

#[cfg(any(target_os = "windows", target_os = "linux"))]
pub(crate) fn default_recording_countdown_seconds() -> u8 {
    3
}

#[cfg(target_os = "macos")]
pub mod macos;

#[cfg(target_os = "windows")]
pub fn capture_workspace_native() -> Result<NativeWorkspaceCapture, String> {
    windows::capture::capture_virtual_screen()
}

#[cfg(target_os = "linux")]
pub fn capture_workspace_native() -> Result<NativeWorkspaceCapture, String> {
    linux::capture::capture_workspace()
}

#[cfg(target_os = "macos")]
pub fn capture_workspace_native() -> Result<NativeWorkspaceCapture, String> {
    macos::capture::capture_workspace()
}

#[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
pub fn capture_workspace_native() -> Result<NativeWorkspaceCapture, String> {
    Err("Captura nativa nao implementada para esta plataforma.".into())
}

#[cfg(target_os = "windows")]
pub fn capture_active_window_native() -> Result<NativeWindowCapture, String> {
    windows::capture::capture_foreground_window()
}

#[cfg(target_os = "linux")]
pub fn capture_active_window_native() -> Result<NativeWindowCapture, String> {
    linux::capture::capture_active_window()
}

#[cfg(target_os = "macos")]
pub fn capture_active_window_native() -> Result<NativeWindowCapture, String> {
    macos::capture::capture_active_window()
}

#[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
pub fn capture_active_window_native() -> Result<NativeWindowCapture, String> {
    Err("Captura de janela nativa nao implementada para esta plataforma.".into())
}
