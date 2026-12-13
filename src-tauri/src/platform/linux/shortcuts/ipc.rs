use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvdevIpcMessage {
    pub accelerator: String,
    pub timestamp_ms: u128,
}

pub const EVDEV_SOCKET_PATH: &str = "/tmp/luminashot-evdev.sock";
