use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CaptureMode {
    FullScreen,
    Monitor,
    Window,
    Region,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorPosition {
    pub x: i32,
    pub y: i32,
    /// False when the platform cannot report where the pointer really is, so
    /// the coordinates above may be an old cached reading. See
    /// `cursor_position_is_trusted`.
    pub trusted: bool,
}

/// Which overlay window holds the pointer, and where inside it the pointer is.
///
/// `width`/`height` are that window's size, so the caller can scale x/y to CSS
/// pixels without caring about the display scale factor.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayPointerOwner {
    pub label: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturePayload {
    pub id: String,
    pub mode: CaptureMode,
    pub width: u32,
    pub height: u32,
    pub image_path: String,
    pub created_at: String,
    pub virtual_x: i32,
    pub virtual_y: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor_x: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor_y: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub id: u32,
    pub name: String,
    pub friendly_name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f32,
    pub is_primary: bool,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct CaptureViewport {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl CaptureViewport {
    pub fn raster_scale(&self, width: u32, height: u32) -> Option<(f64, f64)> {
        if self.width == 0 || self.height == 0 || width < self.width || height < self.height {
            return None;
        }
        let scale_x = f64::from(width) / f64::from(self.width);
        let scale_y = f64::from(height) / f64::from(self.height);
        // Compositors may round each raster dimension at a fractional scale.
        let rounding = 1.0 / f64::from(self.width) + 1.0 / f64::from(self.height);
        ((scale_x - scale_y).abs() <= rounding).then_some((scale_x, scale_y))
    }
}

#[derive(Serialize)]
pub struct CaptureOverlayMonitor {
    pub monitor: MonitorInfo,
    pub viewport: CaptureViewport,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedCapturePayload {
    pub path: String,
    pub directory: String,
    pub file_name: String,
}
