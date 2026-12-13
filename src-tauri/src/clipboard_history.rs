use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
    io::Cursor,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, OnceLock,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use base64::prelude::*;
use image::imageops::FilterType;
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use zeroize::{Zeroize, Zeroizing};

use crate::state::service_mode_state_path;

mod storage;
#[cfg(windows)]
pub(crate) mod windows_clipboard;

const MAX_TEXT_BYTES: usize = 1024 * 1024;
const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
const MAX_IMAGE_PIXELS: usize = 32 * 1024 * 1024;
const MAX_HISTORY_BYTES: usize = 56 * 1024 * 1024;

pub const CLIPBOARD_WINDOW_LABEL: &str = "clipboard-history";
pub const CLIPBOARD_HISTORY_UPDATED_EVENT: &str = "clipboard-history-updated";
pub const CLIPBOARD_CONFIG_UPDATED_EVENT: &str = "clipboard-config-updated";
pub const CLIPBOARD_EDITOR_EVENT: &str = "clipboard-image-ready-for-editor";
pub const CLIPBOARD_TOGGLE_REQUEST_EVENT: &str = "clipboard-toggle-requested";

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardItemMeta {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub char_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub word_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardItem {
    pub id: String,
    pub kind: String,    // "text" | "image" | "code" | "color" | "url"
    pub content: String, // Text or data:image/png;base64,...
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<String>,
    pub preview: String,
    pub byte_size: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    pub pinned: bool,
    pub copied_at: String,
    pub hash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meta: Option<ClipboardItemMeta>,
}

impl Drop for ClipboardItem {
    fn drop(&mut self) {
        self.content.zeroize();
        self.preview.zeroize();
        self.thumbnail.zeroize();
        self.hash.zeroize();
        self.id.zeroize();
        if let Some(meta) = &mut self.meta {
            meta.color_hex.zeroize();
            meta.url.zeroize();
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_persist_history() -> bool {
    cfg!(any(windows, target_os = "linux"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardHistoryConfig {
    pub enabled: bool,
    pub max_items: usize,
    pub clear_on_exit: bool,
    pub paused: bool,
    #[serde(default = "default_true")]
    pub auto_paste: bool,
    #[serde(default = "default_persist_history")]
    pub persist_history: bool,
}

impl Default for ClipboardHistoryConfig {
    fn default() -> Self {
        Self {
            enabled: false, // strictly disabled by default
            max_items: 50,
            clear_on_exit: false,
            paused: false,
            auto_paste: false,
            persist_history: default_persist_history(),
        }
    }
}

struct ClipboardHistoryState {
    config: ClipboardHistoryConfig,
    items: Vec<ClipboardItem>,
    app_handle: Option<AppHandle>,
    storage: HistoryStorage,
    capture_generation: u64,
    #[cfg(windows)]
    last_sequence: Option<u32>,
    #[cfg(not(windows))]
    last_hash: Option<String>,
}

static CLIPBOARD_MANAGER: OnceLock<Mutex<ClipboardHistoryState>> = OnceLock::new();
static MONITOR_THREAD_STARTED: AtomicBool = AtomicBool::new(false);
static HISTORY_ACTION_LOCK: Mutex<()> = Mutex::new(());

fn manager() -> &'static Mutex<ClipboardHistoryState> {
    CLIPBOARD_MANAGER.get_or_init(|| {
        let mut config = load_persisted_config();
        config.max_items = config.max_items.clamp(1, 500);
        let (storage, mut items) = HistoryStorage::load(&config);
        sort_pinned_first(&mut items);
        trim_history(&mut items, config.max_items);
        if !config.enabled {
            items.clear();
        }

        Mutex::new(ClipboardHistoryState {
            config,
            items,
            app_handle: None,
            storage,
            capture_generation: 0,
            #[cfg(windows)]
            last_sequence: Some(windows_clipboard::sequence()),
            #[cfg(not(windows))]
            last_hash: None,
        })
    })
}

fn config_file_path() -> PathBuf {
    service_mode_state_path().with_file_name("clipboard_config.json")
}

fn legacy_history_path() -> PathBuf {
    service_mode_state_path().with_file_name("clipboard_history.json")
}

fn load_persisted_config() -> ClipboardHistoryConfig {
    if let Ok(Some(bytes)) = storage::read_bounded(&config_file_path(), 16 * 1024) {
        if let Ok(mut config) = serde_json::from_slice::<ClipboardHistoryConfig>(&bytes) {
            config.persist_history &= default_persist_history();
            return config;
        }
    }
    ClipboardHistoryConfig::default()
}

fn save_persisted_config(config: &ClipboardHistoryConfig) -> Result<(), String> {
    let path = config_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|_| "Não foi possível preparar as opções do histórico.")?;
    }
    let json = serde_json::to_vec(config).map_err(|_| "Opções do histórico inválidas.")?;
    storage::atomic_write(&path, &json)
        .map_err(|_| "Não foi possível salvar as opções do histórico.".into())
}

const LEGACY_WARNING: &str = "Ainda existe um arquivo do histórico antigo sem criptografia. “Apagar histórico e itens fixados” apaga esse arquivo e todo o histórico do LuminaShot.";
#[cfg(target_os = "linux")]
const KEYRING_WARNING: &str = "Desbloqueie o chaveiro do sistema para recuperar o histórico salvo. O LuminaShot tentará carregá-lo novamente.";
const VAULT_OPEN_WARNING: &str =
    "Não foi possível abrir o armazenamento protegido. As novas cópias ficam na memória.";
const VAULT_READ_WARNING: &str =
    "O histórico salvo está inacessível. O cofre foi mantido e as novas cópias ficam na memória.";
const VAULT_WRITE_WARNING: &str = "Não foi possível salvar o histórico protegido. As mudanças recentes podem estar apenas na memória.";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardStorageStatus {
    persistent_available: bool,
    warning: Option<&'static str>,
}

struct HistoryStorage {
    #[cfg(any(windows, target_os = "linux"))]
    vault: Option<storage::Vault>,
    blocked: bool,
    #[cfg(any(windows, target_os = "linux"))]
    retry_load: bool,
    warning: Option<&'static str>,
}

impl HistoryStorage {
    fn load(config: &ClipboardHistoryConfig) -> (Self, Vec<ClipboardItem>) {
        let mut storage = Self {
            #[cfg(any(windows, target_os = "linux"))]
            vault: storage::Vault::open().ok(),
            blocked: false,
            #[cfg(any(windows, target_os = "linux"))]
            retry_load: false,
            warning: None,
        };
        let legacy_exists = legacy_history_path()
            .symlink_metadata()
            .is_ok_and(|meta| meta.is_file() || meta.is_symlink());
        #[cfg(any(windows, target_os = "linux"))]
        if config.persist_history {
            if storage.vault.is_some() {
                let items = storage.reload(config.clear_on_exit);
                return (storage, items);
            }
            storage.warning = Some(if legacy_exists {
                LEGACY_WARNING
            } else {
                VAULT_OPEN_WARNING
            });
            return (storage, Vec::new());
        }
        let _ = config;
        if legacy_exists {
            storage.warning = Some(LEGACY_WARNING);
        }
        #[cfg(any(windows, target_os = "linux"))]
        if storage.vault.is_none() && storage.warning.is_none() {
            storage.warning = Some(VAULT_OPEN_WARNING);
        }
        (storage, Vec::new())
    }

    fn status(&self) -> ClipboardStorageStatus {
        ClipboardStorageStatus {
            persistent_available: self.available(),
            warning: self.warning,
        }
    }

    fn available(&self) -> bool {
        #[cfg(any(windows, target_os = "linux"))]
        return self.vault.is_some() && !self.blocked;
        #[cfg(not(any(windows, target_os = "linux")))]
        false
    }

    fn reload(&mut self, pins_only: bool) -> Vec<ClipboardItem> {
        #[cfg(any(windows, target_os = "linux"))]
        if let Some(vault) = &self.vault {
            match load_or_migrate(vault, &legacy_history_path(), pins_only) {
                Ok((items, legacy)) => {
                    self.blocked = false;
                    self.retry_load = false;
                    self.warning = (legacy != LegacyFile::Absent).then_some(LEGACY_WARNING);
                    return items;
                }
                Err(error) => {
                    self.warning = Some(storage_warning(&error, VAULT_READ_WARNING));
                    self.blocked = true;
                    self.retry_load = matches!(
                        error.kind(),
                        std::io::ErrorKind::NotConnected
                            | std::io::ErrorKind::Interrupted
                            | std::io::ErrorKind::WouldBlock
                            | std::io::ErrorKind::PermissionDenied
                    );
                }
            }
        }
        let _ = pins_only;
        Vec::new()
    }

    fn save(
        &mut self,
        config: &ClipboardHistoryConfig,
        items: &[ClipboardItem],
    ) -> Result<(), String> {
        if !config.persist_history {
            return Ok(());
        }
        if !self.available() {
            return Err(self.warning.unwrap_or(VAULT_OPEN_WARNING).into());
        }
        #[cfg(any(windows, target_os = "linux"))]
        {
            let vault = self.vault.as_ref().ok_or(VAULT_OPEN_WARNING)?;
            if let Err(error) = persist_snapshot(vault, config.clear_on_exit, items) {
                let warning = storage_warning(&error, VAULT_WRITE_WARNING);
                if self.warning != Some(LEGACY_WARNING) {
                    self.warning = Some(warning);
                }
                return Err(warning.into());
            }
            if self.warning != Some(LEGACY_WARNING) {
                self.warning = None;
            }
        }
        let _ = items;
        Ok(())
    }

    fn clear(&mut self) -> Result<(), String> {
        #[cfg(any(windows, target_os = "linux"))]
        if self.vault.is_none() && (storage::Vault::exists() || legacy_history_path().exists()) {
            return Err(VAULT_OPEN_WARNING.into());
        }
        storage::remove_file(&legacy_history_path()).map_err(|_| LEGACY_WARNING)?;
        #[cfg(any(windows, target_os = "linux"))]
        if let Some(vault) = &self.vault {
            vault
                .clear()
                .map_err(|_| "Não foi possível remover o arquivo do histórico protegido.")?;
        }
        self.blocked = false;
        #[cfg(any(windows, target_os = "linux"))]
        {
            self.retry_load = false;
        }
        self.warning = None;
        Ok(())
    }

    #[cfg(any(windows, target_os = "linux"))]
    fn clear_vault(&mut self) -> Result<(), String> {
        self.vault
            .as_ref()
            .ok_or(VAULT_OPEN_WARNING)?
            .clear()
            .map_err(|_| "Não foi possível remover o arquivo do histórico protegido.")?;
        if self.warning != Some(LEGACY_WARNING) {
            self.warning = None;
        }
        Ok(())
    }
}

#[cfg(any(windows, target_os = "linux"))]
fn storage_warning(error: &std::io::Error, fallback: &'static str) -> &'static str {
    #[cfg(target_os = "linux")]
    if error.kind() == std::io::ErrorKind::NotConnected {
        return KEYRING_WARNING;
    }
    let _ = error;
    fallback
}

#[cfg(any(windows, target_os = "linux"))]
fn persist_snapshot(
    vault: &storage::Vault,
    pins_only: bool,
    items: &[ClipboardItem],
) -> std::io::Result<()> {
    use std::io::{self, Write};

    struct Bounded(Zeroizing<Vec<u8>>);
    impl Write for Bounded {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            if bytes.len() > storage::MAX_HISTORY_FILE - self.0.len() {
                return Err(io::ErrorKind::InvalidData.into());
            }
            self.0.extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    let items: Vec<_> = items
        .iter()
        .filter(|item| !pins_only || item.pinned)
        .collect();
    if items.is_empty() {
        return vault.clear();
    }
    let mut json = Bounded(Zeroizing::new(Vec::new()));
    serde_json::to_writer(&mut json, &items)?;
    vault.save(&json.0)
}

#[cfg(any(windows, target_os = "linux"))]
#[derive(Clone, Copy, PartialEq, Eq)]
enum LegacyFile {
    Absent,
    Preserved,
}

#[cfg(any(windows, target_os = "linux"))]
fn read_legacy(
    legacy: &std::path::Path,
    pins_only: bool,
) -> std::io::Result<Option<Vec<ClipboardItem>>> {
    let Some(bytes) = storage::read_bounded(legacy, storage::MAX_HISTORY_FILE)? else {
        return Ok(None);
    };
    let mut items: Vec<ClipboardItem> = serde_json::from_slice(&bytes)?;
    if pins_only {
        items.retain(|item| item.pinned);
    }
    Ok(Some(items))
}

#[cfg(any(windows, target_os = "linux"))]
fn load_or_migrate(
    vault: &storage::Vault,
    legacy: &std::path::Path,
    pins_only: bool,
) -> std::io::Result<(Vec<ClipboardItem>, LegacyFile)> {
    if let Some(bytes) = vault.load()? {
        let mut items: Vec<ClipboardItem> = serde_json::from_slice(&bytes)?;
        if pins_only {
            let initial_count = items.len();
            items.retain(|item| item.pinned);
            if items.len() != initial_count {
                persist_snapshot(vault, true, &items)?;
            }
        }
        let legacy = cleanup_matching_legacy(legacy, pins_only, &items);
        return Ok((items, legacy));
    }
    let Some(items) = read_legacy(legacy, pins_only)? else {
        return Ok((Vec::new(), LegacyFile::Absent));
    };
    persist_snapshot(vault, pins_only, &items)?;
    // Keep the only readable copy if encryption, replacement or verification fails.
    if !items.is_empty() {
        let verified = vault.load()?.ok_or(std::io::ErrorKind::InvalidData)?;
        let decoded: Vec<ClipboardItem> = serde_json::from_slice(&verified)?;
        if decoded != items {
            return Err(std::io::ErrorKind::InvalidData.into());
        }
    }
    let cleanup = cleanup_matching_legacy(legacy, pins_only, &items);
    Ok((items, cleanup))
}

#[cfg(any(windows, target_os = "linux"))]
fn cleanup_matching_legacy(
    path: &std::path::Path,
    pins_only: bool,
    verified: &[ClipboardItem],
) -> LegacyFile {
    match read_legacy(path, pins_only) {
        Ok(None) => LegacyFile::Absent,
        Ok(Some(previous)) if previous == verified && storage::remove_file(path).is_ok() => {
            LegacyFile::Absent
        }
        _ => LegacyFile::Preserved,
    }
}

#[cfg(any(windows, target_os = "linux"))]
fn contains_legacy_entry(items: &[ClipboardItem], original: &ClipboardItem) -> bool {
    items.iter().any(|item| {
        item.hash == original.hash
            && item.kind == original.kind
            && item.content == original.content
            && (!original.pinned || item.pinned)
    })
}

#[cfg(any(windows, target_os = "linux"))]
fn merge_saved_history(items: &mut Vec<ClipboardItem>, saved: Vec<ClipboardItem>) {
    for item in saved {
        if let Some(current) = items.iter_mut().find(|current| {
            current.hash == item.hash
                && current.kind == item.kind
                && current.content == item.content
        }) {
            current.pinned |= item.pinned;
        } else {
            items.push(item);
        }
    }
}

#[cfg(any(windows, target_os = "linux"))]
fn retry_saved_history() {
    let Ok(mut mgr) = manager().lock() else {
        return;
    };
    if !mgr.config.enabled || !mgr.config.persist_history {
        return;
    }
    let previous_warning = mgr.storage.warning;
    if mgr.storage.vault.is_none() {
        mgr.storage.vault = storage::Vault::open().ok();
        if mgr.storage.vault.is_none() {
            return;
        }
    } else if mgr.storage.available() {
        let retry_write = mgr.storage.warning == Some(VAULT_WRITE_WARNING);
        #[cfg(target_os = "linux")]
        let retry_write = retry_write || mgr.storage.warning == Some(KEYRING_WARNING);
        if retry_write {
            schedule_history_save();
        }
        return;
    } else if !mgr.storage.retry_load {
        return;
    }

    let pins_only = mgr.config.clear_on_exit;
    let saved = mgr.storage.reload(pins_only);
    if mgr.storage.available() {
        let max_items = mgr.config.max_items;
        merge_saved_history(&mut mgr.items, saved);
        sort_pinned_first(&mut mgr.items);
        trim_history(&mut mgr.items, max_items);
        schedule_history_save();
    }
    if mgr.storage.available() || mgr.storage.warning != previous_warning {
        notify_history_changed(&mgr);
    }
}

static HISTORY_WRITER: OnceLock<std::sync::mpsc::SyncSender<()>> = OnceLock::new();

fn schedule_history_save() {
    // A bounded notification queue coalesces rapid copies without retaining image
    // snapshots. All writes share the history lock with explicit deletions.
    let sender = HISTORY_WRITER.get_or_init(|| {
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        std::thread::spawn(move || {
            while receiver.recv().is_ok() {
                std::thread::sleep(Duration::from_millis(150));
                while receiver.try_recv().is_ok() {}
                flush_history();
            }
        });
        sender
    });
    let _ = sender.try_send(());
}

fn flush_history() {
    if let Ok(mut mgr) = manager().lock() {
        let _ = save_current_history(&mut mgr);
    }
}

fn save_current_history(mgr: &mut ClipboardHistoryState) -> Result<(), String> {
    let ClipboardHistoryState {
        config,
        items,
        storage,
        ..
    } = mgr;
    if !config.enabled {
        return Ok(());
    }
    let previous_warning = storage.warning;
    let result = storage.save(config, items);
    if previous_warning != storage.warning {
        notify_history_changed(mgr);
    }
    result
}

pub(crate) fn save_before_update() -> Result<bool, String> {
    let mut mgr = manager()
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    let store_item = |item: &ClipboardItem| {
        mgr.config.persist_history && (!mgr.config.clear_on_exit || item.pinned)
    };
    let has_session_only_items = mgr.items.iter().any(|item| !store_item(item));
    if mgr.items.iter().any(store_item) {
        save_current_history(&mut mgr)?;
    }
    Ok(has_session_only_items)
}

fn calculate_hash<T: Hash + ?Sized>(t: &T) -> String {
    let mut s = DefaultHasher::new();
    t.hash(&mut s);
    format!("{:016x}", s.finish())
}

fn text_preview(text: &str) -> String {
    let mut chars = text.chars();
    let preview: String = chars.by_ref().take(160).collect();
    if chars.next().is_some() {
        format!("{}...", preview.chars().take(157).collect::<String>())
    } else {
        preview
    }
}

/// Pinned entries always stay above the regular history. The sort is stable,
/// so recency order is preserved inside each group.
fn sort_pinned_first(items: &mut [ClipboardItem]) {
    items.sort_by_key(|item| !item.pinned);
}

fn trim_history(items: &mut Vec<ClipboardItem>, max_items: usize) {
    let size = |item: &ClipboardItem| {
        item.content.len()
            + item.preview.len()
            + item.id.len()
            + item.hash.len()
            + item.thumbnail.as_ref().map_or(0, String::len)
            + item.meta.as_ref().map_or(0, |meta| {
                meta.url.as_ref().map_or(0, String::len)
                    + meta.color_hex.as_ref().map_or(0, String::len)
            })
    };
    let mut bytes: usize = items.iter().map(size).sum();
    while items.len() > max_items || bytes > MAX_HISTORY_BYTES {
        if let Some(index) = items.iter().rposition(|item| !item.pinned) {
            bytes -= size(&items.remove(index));
        } else {
            break;
        }
    }
}

fn iso_now() -> String {
    let now = SystemTime::now();
    let duration = now.duration_since(UNIX_EPOCH).unwrap_or_default();
    let secs = duration.as_secs();
    let millis = duration.subsec_millis();
    format!("{secs}_{millis}")
}

fn classify_text(text: &str) -> (String, Option<ClipboardItemMeta>) {
    let trimmed = text.trim();
    let char_count = text.chars().count();
    let word_count = text.split_whitespace().count();
    let line_count = text.lines().count();

    // Check URL
    if trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || (trimmed.starts_with("www.") && trimmed.contains('.'))
    {
        return (
            "url".to_string(),
            Some(ClipboardItemMeta {
                char_count: Some(char_count),
                word_count: Some(word_count),
                line_count: Some(line_count),
                color_hex: None,
                url: Some(trimmed.to_string()),
            }),
        );
    }

    // Check Hex / RGB / HSL Color
    let is_hex_color = (trimmed.starts_with('#')
        && (trimmed.len() == 4 || trimmed.len() == 7 || trimmed.len() == 9)
        && trimmed[1..].chars().all(|c| c.is_ascii_hexdigit()))
        || (trimmed.starts_with("rgb(")
            || trimmed.starts_with("rgba(")
            || trimmed.starts_with("hsl("))
            && trimmed.ends_with(')');

    if is_hex_color {
        return (
            "color".to_string(),
            Some(ClipboardItemMeta {
                char_count: Some(char_count),
                word_count: Some(word_count),
                line_count: Some(line_count),
                color_hex: Some(trimmed.to_string()),
                url: None,
            }),
        );
    }

    // Check Code
    let code_indicators = [
        "const ",
        "let ",
        "var ",
        "function ",
        "return ",
        "import ",
        "export ",
        "class ",
        "def ",
        "fn ",
        "struct ",
        "impl ",
        "pub ",
        "interface ",
        "SELECT ",
        "UPDATE ",
        "INSERT ",
        "FROM ",
        "WHERE ",
        "async ",
        "await ",
        "=>",
        "::",
        "->",
        "/*",
        "*/",
        "<?php",
        "<!DOCTYPE",
        "{\n",
        "}\n",
    ];

    let has_code_token = code_indicators.iter().any(|&token| text.contains(token));
    let has_multiple_lines = line_count >= 2;
    let is_code = (has_code_token && has_multiple_lines)
        || (has_multiple_lines
            && text
                .lines()
                .filter(|line| line.starts_with("  ") || line.starts_with('\t'))
                .count()
                >= 2);

    let kind = if is_code {
        "code".to_string()
    } else {
        "text".to_string()
    };

    (
        kind,
        Some(ClipboardItemMeta {
            char_count: Some(char_count),
            word_count: Some(word_count),
            line_count: Some(line_count),
            color_hex: None,
            url: None,
        }),
    )
}

fn read_system_clipboard_text(clip: &mut Option<arboard::Clipboard>) -> Option<String> {
    if clip.is_none() {
        *clip = arboard::Clipboard::new().ok();
    }
    if let Some(c) = clip.as_mut() {
        if let Ok(text) = c.get_text() {
            if !text.is_empty() && text.len() <= MAX_TEXT_BYTES {
                return Some(text);
            }
        }
    }
    None
}

fn read_system_clipboard_image_bytes(
    clip: &mut Option<arboard::Clipboard>,
) -> Option<(Vec<u8>, image::DynamicImage)> {
    if clip.is_none() {
        *clip = arboard::Clipboard::new().ok();
    }
    if let Some(c) = clip.as_mut() {
        if let Ok(image_data) = c.get_image() {
            if !image_data
                .width
                .checked_mul(image_data.height)
                .is_some_and(|pixels| (1..=MAX_IMAGE_PIXELS).contains(&pixels))
            {
                return None;
            }
            let width = u32::try_from(image_data.width).ok()?;
            let height = u32::try_from(image_data.height).ok()?;
            if let Some(img_buffer) =
                image::RgbaImage::from_raw(width, height, image_data.bytes.into_owned())
            {
                let mut png_bytes = Vec::new();
                let img = image::DynamicImage::ImageRgba8(img_buffer);
                if img
                    .write_to(&mut Cursor::new(&mut png_bytes), image::ImageFormat::Png)
                    .is_ok()
                    && (1..=MAX_IMAGE_BYTES).contains(&png_bytes.len())
                {
                    return Some((png_bytes, img));
                }
            }
        }
    }
    None
}

fn create_thumbnail(img: &image::DynamicImage) -> Option<String> {
    let thumbnail = img.resize(240, 160, FilterType::Triangle);
    let mut thumb_bytes = Vec::new();
    if thumbnail
        .write_to(&mut Cursor::new(&mut thumb_bytes), image::ImageFormat::Png)
        .is_ok()
    {
        Some(format!(
            "data:image/png;base64,{}",
            BASE64_STANDARD.encode(&thumb_bytes)
        ))
    } else {
        None
    }
}

fn clipboard_window_builder<R: Runtime>(
    app: &AppHandle<R>,
) -> WebviewWindowBuilder<'_, R, AppHandle<R>> {
    let url = WebviewUrl::App("index.html?clipboard=1".into());
    let dev_url = tauri::is_dev()
        .then(|| app.config().build.dev_url.clone())
        .flatten();
    WebviewWindowBuilder::new(app, CLIPBOARD_WINDOW_LABEL, url)
        .title(crate::service_mode::localize("LuminaShot - Histórico do Clipboard", "LuminaShot - Clipboard history"))
        .inner_size(380.0, 490.0)
        .center()
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .shadow(true)
        .skip_taskbar(true)
        .devtools(false)
        .content_protected(cfg!(any(windows, target_os = "macos")))
        .on_navigation(move |url| {
            let same_dev_origin = dev_url.as_ref().is_some_and(|dev| {
                url.scheme() == dev.scheme() && url.host() == dev.host() && url.port() == dev.port()
            });
            let app_origin = url.port().is_none()
                && matches!(
                    (url.scheme(), url.host_str()),
                    ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
                );
            (app_origin || same_dev_origin)
                && url.username().is_empty()
                && url.password().is_none()
                && matches!(url.path(), "/" | "/index.html")
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .visible(false)
}

pub fn warm_up_window<R: Runtime>(app: &AppHandle<R>) {
    if app.get_webview_window(CLIPBOARD_WINDOW_LABEL).is_none() {
        let _ = clipboard_window_builder(app).build();
    }
}

pub fn init(app: &AppHandle) {
    let is_hist_enabled = if let Ok(mut mgr) = manager().lock() {
        mgr.app_handle = Some(app.clone());
        mgr.config.enabled
    } else {
        false
    };

    if is_hist_enabled {
        warm_up_window(app);
    }

    if MONITOR_THREAD_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }

    std::thread::Builder::new()
        .name("luminashot-clipboard-monitor".into())
        .spawn(|| {
            monitor_loop();
        })
        .expect("failed to spawn clipboard monitor thread");
}

fn monitor_loop() {
    let mut clipboard = None;
    #[cfg(any(windows, target_os = "linux"))]
    let mut last_storage_check = std::time::Instant::now();
    loop {
        std::thread::sleep(Duration::from_millis(if cfg!(windows) { 100 } else { 200 }));
        capture_current(&mut clipboard);
        #[cfg(any(windows, target_os = "linux"))]
        if last_storage_check.elapsed() >= Duration::from_secs(5) {
            retry_saved_history();
            last_storage_check = std::time::Instant::now();
        }
    }
}

fn capture_current(clipboard: &mut Option<arboard::Clipboard>) {
    static CAPTURE_READING: Mutex<()> = Mutex::new(());
    let Ok(_reading) = CAPTURE_READING.try_lock() else {
        return;
    };
    #[cfg(windows)]
    let sequence = windows_clipboard::sequence();
    let generation = {
        let Ok(mgr) = manager().lock() else {
            return;
        };
        if !mgr.config.enabled || mgr.config.paused {
            return;
        }
        #[cfg(windows)]
        if sequence == 0 || mgr.last_sequence == Some(sequence) {
            return;
        }
        mgr.capture_generation
    };

    #[cfg(windows)]
    let permitted = match windows_clipboard::may_read(sequence) {
        Some(permitted) => permitted,
        None => return,
    };
    #[cfg(not(windows))]
    let permitted = true;

    let item = if permitted {
        read_system_clipboard_text(clipboard)
            .map(text_item)
            .or_else(|| {
                read_system_clipboard_image_bytes(clipboard)
                    .map(|(bytes, image)| image_item(bytes, image))
            })
    } else {
        None
    };
    #[cfg(windows)]
    if windows_clipboard::sequence() != sequence {
        return;
    }

    let Ok(mut mgr) = manager().lock() else {
        return;
    };
    if mgr.capture_generation != generation || !mgr.config.enabled || mgr.config.paused {
        return;
    }
    #[cfg(windows)]
    {
        mgr.last_sequence = Some(sequence);
    }
    #[cfg(not(windows))]
    {
        let hash = item.as_ref().map(|entry| entry.hash.as_str());
        if mgr.last_hash.as_deref() == hash {
            return;
        }
        mgr.last_hash = hash.map(str::to_owned);
    }
    if let Some(item) = item {
        insert_item(item, &mut mgr);
    }
}

fn text_item(text: String) -> ClipboardItem {
    let hash = calculate_hash(&text);
    let copied_at = iso_now();
    let (kind, meta) = classify_text(&text);
    ClipboardItem {
        id: format!("clip_t_{}_{}", copied_at, &hash[..8]),
        kind,
        preview: text_preview(&text),
        byte_size: text.len(),
        content: text,
        thumbnail: None,
        width: None,
        height: None,
        pinned: false,
        copied_at,
        hash,
        meta,
    }
}

fn image_item(bytes: Vec<u8>, img: image::DynamicImage) -> ClipboardItem {
    let bytes = Zeroizing::new(bytes);
    let hash = calculate_hash(&bytes[..]);
    let copied_at = iso_now();
    let (width, height) = (img.width(), img.height());
    ClipboardItem {
        id: format!("clip_img_{}_{}", copied_at, &hash[..8]),
        kind: "image".into(),
        content: format!("data:image/png;base64,{}", BASE64_STANDARD.encode(&*bytes)),
        thumbnail: create_thumbnail(&img),
        preview: format!("Imagem PNG ({width} × {height})"),
        byte_size: bytes.len(),
        width: Some(width),
        height: Some(height),
        pinned: false,
        copied_at,
        hash,
        meta: None,
    }
}

fn insert_item(mut item: ClipboardItem, mgr: &mut ClipboardHistoryState) {
    if let Some(pos) = mgr
        .items
        .iter()
        .position(|old| old.hash == item.hash && old.content == item.content)
    {
        let old = mgr.items.remove(pos);
        item.pinned = old.pinned;
        item.id = old.id.clone();
    }
    mgr.items.insert(0, item);
    sort_pinned_first(&mut mgr.items);
    trim_history(&mut mgr.items, mgr.config.max_items);
    if mgr.config.persist_history && mgr.storage.available() {
        schedule_history_save();
    }
    notify_history_changed(mgr);
}

fn notify_history_changed(mgr: &ClipboardHistoryState) {
    if let Some(app) = &mgr.app_handle {
        for label in ["main", CLIPBOARD_WINDOW_LABEL] {
            let _ = app.emit_to(
                EventTarget::webview_window(label),
                CLIPBOARD_HISTORY_UPDATED_EVENT,
                (),
            );
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardHistoryEntry {
    id: String,
    kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    thumbnail: Option<String>,
    preview: String,
    byte_size: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    height: Option<u32>,
    pinned: bool,
    copied_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardHistoryImage {
    content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    height: Option<u32>,
}

pub fn get_history(query: &str) -> Vec<ClipboardHistoryEntry> {
    let Ok(mgr) = manager().lock() else {
        return Vec::new();
    };
    if !mgr.config.enabled || query.len() > 4096 {
        return Vec::new();
    }
    let query = Zeroizing::new(query.trim().to_lowercase());
    mgr.items
        .iter()
        .filter(|item| {
            query.is_empty()
                || Zeroizing::new(item.preview.to_lowercase()).contains(query.as_str())
                || (item.kind != "image"
                    && Zeroizing::new(item.content.to_lowercase()).contains(query.as_str()))
        })
        .map(|item| ClipboardHistoryEntry {
            id: item.id.clone(),
            kind: item.kind.clone(),
            thumbnail: item
                .thumbnail
                .as_ref()
                .filter(|url| url.starts_with("data:image/png;base64,"))
                .cloned(),
            preview: item.preview.clone(),
            byte_size: item.byte_size,
            width: item.width,
            height: item.height,
            pinned: item.pinned,
            copied_at: item.copied_at.clone(),
        })
        .collect()
}

pub fn get_storage_status() -> Result<ClipboardStorageStatus, String> {
    let mgr = manager()
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    Ok(mgr.storage.status())
}

pub fn is_enabled() -> bool {
    let Ok(mgr) = manager().lock() else {
        return false;
    };
    mgr.config.enabled
}

pub fn get_config() -> ClipboardHistoryConfig {
    let Ok(mgr) = manager().lock() else {
        return ClipboardHistoryConfig::default();
    };
    mgr.config.clone()
}

pub fn set_config(mut new_config: ClipboardHistoryConfig) -> Result<(), String> {
    let action = HISTORY_ACTION_LOCK
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    let mut mgr = manager()
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    #[cfg(any(windows, target_os = "linux"))]
    if mgr.storage.vault.is_none() {
        return Err(VAULT_OPEN_WARNING.into());
    }
    new_config.max_items = new_config.max_items.clamp(1, 500);
    if new_config.persist_history && !cfg!(any(windows, target_os = "linux")) {
        return Err("Neste sistema, o histórico funciona apenas durante a sessão.".into());
    }

    let previous = mgr.config.clone();
    let mode_changed = previous.persist_history != new_config.persist_history;
    let rewrite_history = mode_changed
        || previous.clear_on_exit != new_config.clear_on_exit
        || previous.max_items != new_config.max_items
        || (previous.enabled && !new_config.enabled);
    if mode_changed && !new_config.persist_history && !mgr.storage.available() {
        return Err(mgr.storage.warning.unwrap_or(VAULT_OPEN_WARNING).into());
    }
    #[cfg(target_os = "linux")]
    if mode_changed && new_config.persist_history && !storage::Vault::exists() {
        let vault = mgr.storage.vault.as_ref().ok_or(VAULT_OPEN_WARNING)?;
        if let Err(error) = vault.check_ready() {
            return Err(storage_warning(&error, VAULT_OPEN_WARNING).into());
        }
    }

    #[cfg(any(windows, target_os = "linux"))]
    let legacy_items = if mode_changed && new_config.persist_history {
        read_legacy(&legacy_history_path(), new_config.clear_on_exit).map_err(|_| LEGACY_WARNING)?
    } else {
        None
    };
    let mut items = if !previous.enabled
        && previous.persist_history
        && new_config.persist_history
        && (new_config.enabled || rewrite_history)
        && mgr.storage.available()
    {
        mgr.storage.reload(previous.clear_on_exit)
    } else {
        mgr.items.clone()
    };
    #[cfg(any(windows, target_os = "linux"))]
    if mode_changed && new_config.persist_history && storage::Vault::exists() {
        let vault = mgr.storage.vault.as_ref().ok_or(VAULT_OPEN_WARNING)?;
        if let Some(bytes) = vault
            .load()
            .map_err(|error| storage_warning(&error, VAULT_READ_WARNING))?
        {
            let saved = serde_json::from_slice(&bytes).map_err(|_| VAULT_READ_WARNING)?;
            merge_saved_history(&mut items, saved);
        }
    }
    #[cfg(any(windows, target_os = "linux"))]
    if let Some(legacy) = &legacy_items {
        for item in legacy {
            if !contains_legacy_entry(&items, item) {
                items.push(item.clone());
            }
        }
    }
    sort_pinned_first(&mut items);
    trim_history(&mut items, new_config.max_items);
    save_persisted_config(&new_config)?;
    let result = if mode_changed && !new_config.persist_history {
        #[cfg(any(windows, target_os = "linux"))]
        let result = mgr.storage.clear_vault();
        #[cfg(not(any(windows, target_os = "linux")))]
        let result = Ok(());
        result
    } else if rewrite_history && mgr.storage.available() {
        mgr.storage.save(&new_config, &items)
    } else {
        Ok(())
    };
    if let Err(error) = result {
        if save_persisted_config(&previous).is_err() {
            mgr.storage.warning = Some(VAULT_WRITE_WARNING);
        }
        notify_history_changed(&mgr);
        return Err(error);
    }

    #[cfg(any(windows, target_os = "linux"))]
    if let Some(legacy) = &legacy_items {
        let verified = mgr
            .storage
            .vault
            .as_ref()
            .and_then(|vault| vault.load().ok())
            .and_then(|bytes| match bytes {
                Some(bytes) => serde_json::from_slice::<Vec<ClipboardItem>>(&bytes).ok(),
                None => Some(Vec::new()),
            });
        if verified.is_some_and(|items| {
            legacy
                .iter()
                .all(|entry| contains_legacy_entry(&items, entry))
        }) && cleanup_matching_legacy(&legacy_history_path(), new_config.clear_on_exit, legacy)
            == LegacyFile::Absent
        {
            mgr.storage.warning = None;
        } else {
            mgr.storage.warning = Some(LEGACY_WARNING);
        }
    }

    mgr.config = new_config;
    if !mgr.config.enabled {
        items.clear();
    }
    mgr.items = items;
    if !previous.enabled && mgr.config.enabled {
        skip_current_clipboard(&mut mgr);
    } else {
        mgr.capture_generation = mgr.capture_generation.wrapping_add(1);
    }
    notify_history_changed(&mgr);
    let show_available = mgr.config.enabled;
    let app = mgr.app_handle.clone();
    drop(mgr);
    drop(action);

    if let Some(app) = app {
        for label in ["main", CLIPBOARD_WINDOW_LABEL] {
            let _ = app.emit_to(
                EventTarget::webview_window(label),
                CLIPBOARD_CONFIG_UPDATED_EVENT,
                (),
            );
        }
        if !show_available {
            if let Some(window) = app.get_webview_window(CLIPBOARD_WINDOW_LABEL) {
                let _ = window.hide();
            }
        } else if !previous.enabled {
            warm_up_window(&app);
        }
    }
    Ok(())
}

fn replace_items(mgr: &mut ClipboardHistoryState, items: Vec<ClipboardItem>) -> Result<(), String> {
    if mgr.config.persist_history && mgr.storage.available() {
        if let Err(error) = mgr.storage.save(&mgr.config, &items) {
            notify_history_changed(mgr);
            return Err(error);
        }
    }
    mgr.items = items;
    notify_history_changed(mgr);
    Ok(())
}

fn skip_current_clipboard(mgr: &mut ClipboardHistoryState) {
    mgr.capture_generation = mgr.capture_generation.wrapping_add(1);
    #[cfg(windows)]
    {
        mgr.last_sequence = Some(windows_clipboard::sequence());
    }
}

pub fn clear_history(keep_pinned: bool) -> Result<(), String> {
    let _action = HISTORY_ACTION_LOCK
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    let mut mgr = manager()
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    if keep_pinned {
        if !mgr.config.enabled {
            return Err("Abra o histórico para limpar apenas os itens não fixados.".into());
        }
        if mgr.config.persist_history && !mgr.storage.available() {
            return Err(mgr.storage.warning.unwrap_or(VAULT_OPEN_WARNING).into());
        }
        let pins = mgr
            .items
            .iter()
            .filter(|item| item.pinned)
            .cloned()
            .collect();
        replace_items(&mut mgr, pins)?;
    } else {
        mgr.storage.clear()?;
        mgr.items.clear();
        notify_history_changed(&mgr);
    }
    skip_current_clipboard(&mut mgr);
    Ok(())
}

pub fn delete_item(id: &str) -> Result<(), String> {
    let _action = HISTORY_ACTION_LOCK
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    let mut mgr = manager()
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    let items = mgr
        .items
        .iter()
        .filter(|item| item.id != id)
        .cloned()
        .collect();
    replace_items(&mut mgr, items)?;
    mgr.capture_generation = mgr.capture_generation.wrapping_add(1);
    Ok(())
}

pub fn toggle_pin(id: &str) -> Result<bool, String> {
    let mut mgr = manager()
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    let mut items = mgr.items.clone();
    let pos = items
        .iter()
        .position(|item| item.id == id)
        .ok_or("Item não encontrado no histórico.")?;
    let mut item = items.remove(pos);
    item.pinned = !item.pinned;
    let pinned = item.pinned;
    items.insert(if pinned { 0 } else { pos }, item);
    sort_pinned_first(&mut items);
    replace_items(&mut mgr, items)?;
    Ok(pinned)
}

pub fn get_image(id: &str) -> Result<ClipboardHistoryImage, String> {
    let mgr = manager()
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    if !mgr.config.enabled {
        return Err("Histórico desativado.".into());
    }
    mgr.items
        .iter()
        .find(|item| {
            item.id == id
                && item.kind == "image"
                && item.content.starts_with("data:image/png;base64,")
        })
        .map(|item| ClipboardHistoryImage {
            content: item.content.clone(),
            width: item.width,
            height: item.height,
        })
        .ok_or_else(|| "Imagem não encontrada no histórico.".into())
}

pub fn get_link(id: &str) -> Result<tauri::Url, String> {
    let mgr = manager()
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    if !mgr.config.enabled {
        return Err("Histórico desativado.".into());
    }
    let item = mgr
        .items
        .iter()
        .find(|item| item.id == id && item.kind == "url")
        .ok_or("Link não encontrado no histórico.")?;
    let value = item.content.trim();
    let url = if value.starts_with("www.") {
        tauri::Url::parse(&format!("https://{value}"))
    } else {
        tauri::Url::parse(value)
    }
    .map_err(|_| "Link inválido.")?;
    if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
        return Err("Tipo de link indisponível.".into());
    }
    Ok(url)
}

pub fn copy_item(id: &str, #[cfg(windows)] owner: isize) -> Result<Option<u32>, String> {
    let _action = HISTORY_ACTION_LOCK
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    let item = {
        let mgr = manager()
            .lock()
            .map_err(|_| "Falha ao acessar histórico.")?;
        if !mgr.config.enabled {
            return Err("Histórico desativado.".into());
        }
        mgr.items
            .iter()
            .find(|item| item.id == id)
            .cloned()
            .ok_or("Item não encontrado no histórico.")?
    };

    #[cfg(not(windows))]
    let sequence = None;
    #[cfg(windows)]
    let sequence;

    if item.kind == "image" {
        let data = item
            .content
            .strip_prefix("data:image/png;base64,")
            .ok_or("Falha ao decodificar imagem para cópia.")?;
        let bytes = Zeroizing::new(
            BASE64_STANDARD
                .decode(data)
                .map_err(|_| "Falha ao decodificar imagem para cópia.")?,
        );
        #[cfg(windows)]
        {
            sequence = windows_clipboard::write_png(owner, &bytes)?;
        }
        #[cfg(not(windows))]
        crate::commands::clipboard::copy_image_png(&bytes)?;
    } else {
        #[cfg(windows)]
        {
            sequence = windows_clipboard::write_text(owner, &item.content)?;
        }
        #[cfg(not(windows))]
        crate::commands::clipboard::copy_text_to_clipboard(item.content.clone())?;
    }

    let mut mgr = manager()
        .lock()
        .map_err(|_| "Falha ao acessar histórico.")?;
    if let Some(pos) = mgr.items.iter().position(|entry| entry.id == id) {
        let mut entry = mgr.items.remove(pos);
        entry.copied_at = iso_now();
        mgr.items.insert(0, entry);
        sort_pinned_first(&mut mgr.items);
        if mgr.config.persist_history && mgr.storage.available() {
            schedule_history_save();
        }
        notify_history_changed(&mgr);
    }
    Ok(sequence)
}

fn sync_clipboard_now() {
    std::thread::spawn(|| capture_current(&mut None));
}

pub fn cleanup_on_exit() {
    let Ok(mut mgr) = manager().lock() else {
        return;
    };
    let ClipboardHistoryState {
        config,
        items,
        storage,
        ..
    } = &mut *mgr;
    if config.enabled {
        let _ = storage.save(config, items);
    }
    // Prevent a queued flush from replacing the vault after we wipe the session.
    config.paused = true;
    config.persist_history = false;
    items.clear();
}

static LAST_CLIPBOARD_TOGGLE: OnceLock<Mutex<Option<std::time::Instant>>> = OnceLock::new();

#[cfg(windows)]
#[derive(Clone, Copy, PartialEq)]
pub struct PasteTarget {
    handle: isize,
    pid: u32,
}

#[cfg(windows)]
static PREVIOUS_FOREGROUND: Mutex<Option<PasteTarget>> = Mutex::new(None);

#[cfg(windows)]
fn window_identity(hwnd: windows::Win32::Foundation::HWND) -> Option<PasteTarget> {
    use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;
    let mut pid = 0;
    if unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) } == 0 {
        return None;
    }
    Some(PasteTarget {
        handle: hwnd.0 as isize,
        pid,
    })
}

#[cfg(windows)]
fn remember_foreground_window() {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    if let Ok(mut previous) = PREVIOUS_FOREGROUND.lock() {
        *previous = window_identity(unsafe { GetForegroundWindow() })
            .filter(|target| target.pid != std::process::id());
    }
}

#[cfg(not(windows))]
fn remember_foreground_window() {}

#[cfg(windows)]
pub fn take_paste_target() -> Option<PasteTarget> {
    PREVIOUS_FOREGROUND.lock().ok()?.take()
}

#[cfg(windows)]
pub fn restore_previous_foreground(target: PasteTarget) -> bool {
    use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::SetForegroundWindow};
    let hwnd = HWND(target.handle as *mut std::ffi::c_void);
    window_identity(hwnd) == Some(target) && unsafe { SetForegroundWindow(hwnd) }.as_bool()
}

#[cfg(windows)]
pub fn wait_for_paste_target(target: PasteTarget, sequence: u32) -> bool {
    use windows::Win32::UI::{
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT,
        },
        WindowsAndMessaging::GetForegroundWindow,
    };
    let deadline = std::time::Instant::now() + Duration::from_millis(800);
    let modifiers = [VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN];
    while std::time::Instant::now() < deadline {
        if sequence == 0 || windows_clipboard::sequence() != sequence {
            return false;
        }
        let modifiers_released = modifiers
            .iter()
            .all(|key| unsafe { GetAsyncKeyState(key.0 as i32) } as u16 & 0x8000 == 0);
        if modifiers_released && window_identity(unsafe { GetForegroundWindow() }) == Some(target) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    false
}

fn show_clipboard_window<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();

    #[cfg(target_os = "linux")]
    {
        let shown_window = window.clone();
        // Give the webview keyboard focus on GTK's main thread.
        let _ = window.with_webview(move |webview| {
            use gtk::prelude::{GtkWindowExt, WidgetExt};
            if let Ok(gtk_window) = shown_window.gtk_window() {
                gtk_window.present();
            }
            webview.inner().grab_focus();
            let _ = shown_window.emit_to(
                EventTarget::webview_window(CLIPBOARD_WINDOW_LABEL),
                "clipboard-window-shown",
                (),
            );
        });
    }

    #[cfg(not(target_os = "linux"))]
    let _ = window.emit_to(
        EventTarget::webview_window(CLIPBOARD_WINDOW_LABEL),
        "clipboard-window-shown",
        (),
    );
}

pub fn toggle_clipboard_window<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let now = std::time::Instant::now();
    let toggle_lock = LAST_CLIPBOARD_TOGGLE.get_or_init(|| Mutex::new(None));
    if let Ok(mut guard) = toggle_lock.lock() {
        if let Some(prev) = *guard {
            if now.duration_since(prev) < std::time::Duration::from_millis(120) {
                return Ok(());
            }
        }
        *guard = Some(now);
    }

    if !is_enabled() {
        if let Some(window) = app.get_webview_window(CLIPBOARD_WINDOW_LABEL) {
            let _ = window.hide();
        }
        return Ok(());
    }

    if let Some(window) = app.get_webview_window(CLIPBOARD_WINDOW_LABEL) {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
        } else {
            sync_clipboard_now();
            remember_foreground_window();
            show_clipboard_window(&window);
        }
        return Ok(());
    }

    // Window does not exist yet; create it
    sync_clipboard_now();
    remember_foreground_window();
    let window = clipboard_window_builder(app)
        .build()
        .map_err(|err| format!("Falha ao criar janela do histórico: {err}"))?;
    show_clipboard_window(&window);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_settings_enable_encrypted_storage_on_supported_systems() {
        let config = ClipboardHistoryConfig::default();
        assert!(!config.enabled);
        assert_eq!(config.persist_history, cfg!(any(windows, target_os = "linux")));
        assert!(!config.clear_on_exit);
    }

    #[test]
    fn saved_session_only_setting_overrides_the_new_default() {
        let mut stored = serde_json::to_value(ClipboardHistoryConfig::default()).unwrap();
        stored["enabled"] = true.into();
        stored["persistHistory"] = false.into();
        let config: ClipboardHistoryConfig = serde_json::from_value(stored).unwrap();
        assert!(config.enabled);
        assert!(!config.persist_history);
    }

    #[test]
    fn legacy_settings_without_persistence_use_the_platform_default() {
        let config: ClipboardHistoryConfig = serde_json::from_value(serde_json::json!({
            "enabled": false,
            "maxItems": 100,
            "clearOnExit": true,
            "paused": false
        }))
        .unwrap();
        assert!(!config.enabled);
        assert_eq!(config.persist_history, cfg!(any(windows, target_os = "linux")));
        assert!(config.clear_on_exit);
    }

    #[test]
    fn reads_legacy_history_settings_with_image_capture_disabled() {
        let legacy = serde_json::json!({
            "enabled": true,
            "maxItems": 120,
            "saveImages": false,
            "clearOnExit": true,
            "paused": false,
            "autoPaste": false,
            "persistHistory": true
        });
        let config: ClipboardHistoryConfig = serde_json::from_value(legacy.clone()).unwrap();
        let mut expected = legacy;
        expected.as_object_mut().unwrap().remove("saveImages");
        assert_eq!(serde_json::to_value(config).unwrap(), expected);
    }

    fn entry(id: usize, pinned: bool) -> ClipboardItem {
        ClipboardItem {
            id: id.to_string(),
            kind: "text".into(),
            content: "example".into(),
            thumbnail: None,
            preview: "example".into(),
            byte_size: 7,
            width: None,
            height: None,
            pinned,
            copied_at: "0".into(),
            hash: id.to_string(),
            meta: None,
        }
    }

    #[test]
    fn preview_handles_multibyte_boundaries() {
        for text in [
            "á".repeat(200),
            "🦀".repeat(200),
            format!("{}🦀fim", "a".repeat(156)),
        ] {
            let preview = text_preview(&text);
            assert!(preview.chars().count() <= 160);
            assert!(preview.ends_with("...") || preview == text);
        }
        assert_eq!(text_preview("ação 🦀"), "ação 🦀");
    }

    #[test]
    fn capacity_keeps_newest_items() {
        let mut items = vec![entry(3, false), entry(2, false), entry(1, false)];
        trim_history(&mut items, 2);
        assert_eq!(
            items
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            vec!["3", "2"]
        );
    }

    #[test]
    fn pinned_items_stay_on_top() {
        let mut items = vec![
            entry(5, false),
            entry(4, true),
            entry(3, false),
            entry(2, true),
            entry(1, false),
        ];
        sort_pinned_first(&mut items);
        assert_eq!(
            items
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            vec!["4", "2", "5", "3", "1"]
        );
    }

    #[test]
    fn capacity_preserves_pins_and_removes_oldest_unpinned() {
        let mut items = vec![
            entry(4, false),
            entry(3, true),
            entry(2, false),
            entry(1, true),
        ];
        trim_history(&mut items, 3);
        assert_eq!(
            items
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            vec!["4", "3", "1"]
        );
        trim_history(&mut items, 1);
        assert_eq!(items.len(), 2);
        assert!(items.iter().all(|item| item.pinned));
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn recovering_history_keeps_new_copies_and_existing_pins() {
        let mut recent = entry(2, false);
        recent.id = "copied-again".into();
        let mut items = vec![entry(3, false), recent];
        merge_saved_history(&mut items, vec![entry(2, true), entry(1, false)]);
        sort_pinned_first(&mut items);
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].id, "copied-again");
        assert!(items[0].pinned);
        assert_eq!(items[1].id, "3");
        assert_eq!(items[2].id, "1");
    }

    #[cfg(windows)]
    #[test]
    fn legacy_history_migrates_and_removes_plaintext_after_verification() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = dir.path().join("clipboard_history.json");
        let original = vec![entry(2, true), entry(1, false)];
        fs::write(&legacy, serde_json::to_vec(&original).unwrap()).unwrap();
        let vault = storage::Vault::open_in(dir.path()).unwrap();

        let (items, cleanup) = load_or_migrate(&vault, &legacy, false).unwrap();
        assert!(items == original);
        assert!(cleanup == LegacyFile::Absent);
        assert!(!legacy.exists());
        let (reloaded, _) = load_or_migrate(&vault, &legacy, false).unwrap();
        assert!(reloaded == original);

        let (pins, _) = load_or_migrate(&vault, &legacy, true).unwrap();
        assert_eq!(pins.len(), 1);
        assert!(pins[0].pinned);
        let (reloaded, _) = load_or_migrate(&vault, &legacy, false).unwrap();
        assert!(reloaded == pins);
    }

    #[cfg(windows)]
    #[test]
    fn invalid_vault_leaves_legacy_untouched_and_never_reloads_plaintext() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = dir.path().join("clipboard_history.json");
        let json = serde_json::to_vec(&[entry(1, false)]).unwrap();
        fs::write(&legacy, &json).unwrap();
        let vault = storage::Vault::open_in(dir.path()).unwrap();
        let corrupt = b"invalid encrypted history";
        let vault_file = dir.path().join("history.v1");
        fs::write(&vault_file, corrupt).unwrap();

        assert!(load_or_migrate(&vault, &legacy, false).is_err());
        assert_eq!(fs::read(&legacy).unwrap(), json);
        assert_eq!(fs::read(&vault_file).unwrap(), corrupt);
    }

    #[cfg(windows)]
    #[test]
    fn conflicting_legacy_file_is_preserved_instead_of_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = dir.path().join("clipboard_history.json");
        let vault = storage::Vault::open_in(dir.path()).unwrap();
        let saved = vec![entry(1, true)];
        persist_snapshot(&vault, false, &saved).unwrap();
        let json = serde_json::to_vec(&[entry(2, false)]).unwrap();
        fs::write(&legacy, &json).unwrap();

        let (items, cleanup) = load_or_migrate(&vault, &legacy, false).unwrap();
        assert!(items == saved);
        assert!(cleanup == LegacyFile::Preserved);
        assert_eq!(fs::read(&legacy).unwrap(), json);
    }
}
