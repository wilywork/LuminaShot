use crate::clipboard_history::{self, CLIPBOARD_WINDOW_LABEL};
#[cfg(not(any(windows, target_os = "linux")))]
use std::borrow::Cow;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, EventTarget, Manager, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub fn copy_text_to_clipboard(text: String) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        copy_text_cli(&text)
    }

    #[cfg(not(target_os = "linux"))]
    {
        let mut last_err = String::new();
        for _ in 0..6 {
            match arboard::Clipboard::new().and_then(|mut clip| clip.set_text(text.clone())) {
                Ok(()) => return Ok(()),
                Err(e) => {
                    last_err = e.to_string();
                    std::thread::sleep(std::time::Duration::from_millis(25));
                }
            }
        }
        Err(format!("Falha ao copiar texto para clipboard: {last_err}"))
    }
}

#[tauri::command]
pub async fn copy_image_png_to_clipboard(
    window: WebviewWindow,
    bytes: Vec<u8>,
) -> Result<(), String> {
    #[cfg(windows)]
    let owner = window
        .hwnd()
        .map_err(|error| format!("Janela indisponível para copiar a imagem: {error}"))?
        .0 as isize;
    #[cfg(not(windows))]
    let _ = window;

    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        let result = clipboard_history::windows_clipboard::write_capture_png(owner, &bytes);
        #[cfg(not(windows))]
        let result = copy_image_png(&bytes);
        result
    })
    .await
    .map_err(|error| format!("Falha ao concluir a cópia da imagem: {error}"))?
}

#[cfg(not(windows))]
pub(crate) fn copy_image_png(bytes: &[u8]) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        copy_image_cli(bytes)
    }

    #[cfg(not(target_os = "linux"))]
    {
        let image = image::load_from_memory(bytes)
            .map_err(|error| format!("Falha ao decodificar PNG para clipboard: {error}"))?
            .to_rgba8();

        let width = image.width() as usize;
        let height = image.height() as usize;
        let image_bytes = image.into_raw();

        let mut last_err = String::new();
        for _ in 0..6 {
            let img_data = arboard::ImageData {
                width,
                height,
                bytes: Cow::Borrowed(&image_bytes),
            };
            match arboard::Clipboard::new().and_then(|mut clip| clip.set_image(img_data)) {
                Ok(()) => return Ok(()),
                Err(e) => {
                    last_err = e.to_string();
                    std::thread::sleep(std::time::Duration::from_millis(25));
                }
            }
        }
        Err(format!("Falha ao copiar imagem para clipboard: {last_err}"))
    }
}

#[cfg(target_os = "linux")]
fn copy_text_cli(text: &str) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let is_wayland = std::env::var("WAYLAND_DISPLAY").is_ok()
        || std::env::var("XDG_SESSION_TYPE")
            .map(|v| v.eq_ignore_ascii_case("wayland"))
            .unwrap_or(false);

    let mut copied = false;

    if is_wayland {
        // 1. Wayland clipboard: wl-copy
        if let Ok(mut child) = Command::new("wl-copy")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(text.as_bytes());
                let _ = stdin.flush();
                drop(stdin);
            }
            if let Ok(status) = child.wait() {
                if status.success() {
                    copied = true;
                }
            }
        }

        // If wl-copy succeeded, copy to primary selection without blocking
        if copied {
            if let Ok(mut child) = Command::new("wl-copy")
                .arg("--primary")
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                if let Some(mut stdin) = child.stdin.take() {
                    let _ = stdin.write_all(text.as_bytes());
                }
            }
            return Ok(());
        }
    }

    // 2. X11 clipboard: xclip (for X11 sessions or fallback)
    if let Ok(mut child) = Command::new("xclip")
        .args(["-selection", "clipboard"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(text.as_bytes());
            let _ = stdin.flush();
            drop(stdin);
        }
        if let Ok(status) = child.wait() {
            if status.success() {
                // Also asynchronously copy to primary
                if let Ok(mut prim_child) = Command::new("xclip")
                    .args(["-selection", "primary"])
                    .stdin(Stdio::piped())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()
                {
                    if let Some(mut stdin) = prim_child.stdin.take() {
                        let _ = stdin.write_all(text.as_bytes());
                    }
                }
                return Ok(());
            }
        }
    }

    if copied {
        Ok(())
    } else {
        Err("Falha ao copiar texto no Linux via wl-copy / xclip".to_string())
    }
}

#[cfg(target_os = "linux")]
fn copy_image_cli(bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let mut copied = false;

    // 1. Wayland image copy: wl-copy --type image/png
    if let Ok(mut child) = Command::new("wl-copy")
        .args(["--type", "image/png"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(bytes);
            let _ = stdin.flush();
            drop(stdin);
        }
        if let Ok(status) = child.wait() {
            if status.success() {
                copied = true;
            }
        }
    }

    // 2. X11 image copy: xclip -selection clipboard -t image/png
    if let Ok(mut child) = Command::new("xclip")
        .args(["-selection", "clipboard", "-t", "image/png"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(bytes);
            let _ = stdin.flush();
            drop(stdin);
        }
        if let Ok(status) = child.wait() {
            if status.success() {
                copied = true;
            }
        }
    }

    // 3. In-process arboard image fallback
    if let Ok(image) = image::load_from_memory(bytes) {
        let rgba = image.to_rgba8();
        let width = rgba.width() as usize;
        let height = rgba.height() as usize;
        let raw = rgba.into_raw();
        if let Ok(mut clip) = arboard::Clipboard::new() {
            if clip
                .set_image(arboard::ImageData {
                    width,
                    height,
                    bytes: std::borrow::Cow::Owned(raw),
                })
                .is_ok()
            {
                copied = true;
            }
        }
    }

    if copied {
        Ok(())
    } else {
        Err("Falha ao copiar imagem no Linux".to_string())
    }
}

static MAIN_HISTORY_OPEN: AtomicBool = AtomicBool::new(false);
static PENDING_EDITOR_IMAGE: Mutex<Option<(String, Instant)>> = Mutex::new(None);

fn history_window(window: &WebviewWindow) -> Result<(), String> {
    if matches!(window.label(), "main" | CLIPBOARD_WINDOW_LABEL) {
        Ok(())
    } else {
        Err("Janela sem acesso ao histórico.".into())
    }
}

fn clipboard_window_in_foreground(window: &WebviewWindow) -> Result<(), String> {
    history_window(window)?;
    if !window.is_visible().unwrap_or(false) || !window.is_focused().unwrap_or(false) {
        return Err("Abra o histórico na janela em primeiro plano.".into());
    }
    Ok(())
}

fn history_in_foreground(window: &WebviewWindow) -> Result<(), String> {
    clipboard_window_in_foreground(window)?;
    if window.label() == "main" && !MAIN_HISTORY_OPEN.load(Ordering::Acquire) {
        return Err("Abra a janela do histórico.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn set_main_clipboard_history_open(window: WebviewWindow, open: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Janela sem acesso ao histórico.".into());
    }
    if !open {
        MAIN_HISTORY_OPEN.store(false, Ordering::Release);
    }
    #[cfg(any(windows, target_os = "macos"))]
    window
        .set_content_protected(open)
        .map_err(|_| "Não foi possível proteger a janela do histórico.")?;
    if open {
        MAIN_HISTORY_OPEN.store(true, Ordering::Release);
    }
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum ClipboardHistoryView {
    Hidden,
    Unfocused,
    Ready {
        items: Vec<clipboard_history::ClipboardHistoryEntry>,
    },
}

fn unavailable_history_view(window: &WebviewWindow) -> Option<ClipboardHistoryView> {
    if history_in_foreground(window).is_ok() {
        return None;
    }
    Some(if window.is_visible().unwrap_or(false) {
        ClipboardHistoryView::Unfocused
    } else {
        ClipboardHistoryView::Hidden
    })
}

#[tauri::command]
pub async fn get_clipboard_history(
    window: WebviewWindow,
    query: String,
) -> Result<ClipboardHistoryView, String> {
    // Focus can move between the renderer request and the native handler.
    history_window(&window)?;
    if let Some(view) = unavailable_history_view(&window) {
        return Ok(view);
    }
    let items = tauri::async_runtime::spawn_blocking(move || {
        let query = zeroize::Zeroizing::new(query);
        clipboard_history::get_history(&query)
    })
    .await
    .map_err(|_| "Não foi possível carregar o histórico.")?;
    if let Some(view) = unavailable_history_view(&window) {
        return Ok(view);
    }
    Ok(ClipboardHistoryView::Ready { items })
}

#[tauri::command]
pub fn get_clipboard_history_image(
    window: WebviewWindow,
    id: String,
) -> Result<clipboard_history::ClipboardHistoryImage, String> {
    history_in_foreground(&window)?;
    if window.label() != "main" {
        return Err("Abra a imagem no editor.".into());
    }
    clipboard_history::get_image(&id)
}

#[tauri::command]
pub fn open_clipboard_image_in_editor(window: WebviewWindow, id: String) -> Result<(), String> {
    history_in_foreground(&window)?;
    if window.label() != CLIPBOARD_WINDOW_LABEL || id.len() > 256 {
        return Err("Imagem indisponível.".into());
    }
    let main = window
        .get_webview_window("main")
        .ok_or("Editor indisponível.")?;
    *PENDING_EDITOR_IMAGE
        .lock()
        .map_err(|_| "Editor indisponível.")? = Some((id, Instant::now()));
    main.show()
        .map_err(|_| "Não foi possível abrir o editor.")?;
    let _ = main.unminimize();
    let _ = main.set_focus();
    main.emit_to(
        EventTarget::webview_window("main"),
        clipboard_history::CLIPBOARD_EDITOR_EVENT,
        (),
    )
    .map_err(|_| "Não foi possível abrir a imagem no editor.".into())
}

#[tauri::command]
pub fn take_clipboard_editor_image(
    window: WebviewWindow,
) -> Result<clipboard_history::ClipboardHistoryImage, String> {
    if window.label() != "main" || !window.is_visible().unwrap_or(false) {
        return Err("Editor indisponível.".into());
    }
    let (id, created_at) = PENDING_EDITOR_IMAGE
        .lock()
        .map_err(|_| "Editor indisponível.")?
        .take()
        .ok_or("Sem imagem para abrir.")?;
    if created_at.elapsed() > Duration::from_secs(3) {
        return Err("A solicitação de edição expirou.".into());
    }
    clipboard_history::get_image(&id)
}

#[tauri::command]
pub fn open_clipboard_history_url(window: WebviewWindow, id: String) -> Result<(), String> {
    history_in_foreground(&window)?;
    let url = clipboard_history::get_link(&id)?;
    window
        .opener()
        .open_url(url.to_string(), None::<&str>)
        .map_err(|_| "Não foi possível abrir o link.".into())
}

#[tauri::command]
pub fn get_clipboard_storage_status(
    window: WebviewWindow,
) -> Result<clipboard_history::ClipboardStorageStatus, String> {
    history_window(&window)?;
    clipboard_history::get_storage_status()
}

#[tauri::command]
pub fn get_clipboard_history_config(
    window: WebviewWindow,
) -> Result<clipboard_history::ClipboardHistoryConfig, String> {
    history_window(&window)?;
    Ok(clipboard_history::get_config())
}

#[tauri::command]
pub async fn set_clipboard_history_config(
    window: WebviewWindow,
    config: clipboard_history::ClipboardHistoryConfig,
) -> Result<(), String> {
    history_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || clipboard_history::set_config(config))
        .await
        .map_err(|_| "Não foi possível atualizar o histórico.")?
}

#[tauri::command]
pub async fn clear_clipboard_history(
    window: WebviewWindow,
    keep_pinned: bool,
) -> Result<(), String> {
    clipboard_window_in_foreground(&window)?;
    tauri::async_runtime::spawn_blocking(move || clipboard_history::clear_history(keep_pinned))
        .await
        .map_err(|_| "Não foi possível limpar o histórico.")?
}

#[tauri::command]
pub async fn delete_clipboard_item(window: WebviewWindow, id: String) -> Result<(), String> {
    history_in_foreground(&window)?;
    tauri::async_runtime::spawn_blocking(move || clipboard_history::delete_item(&id))
        .await
        .map_err(|_| "Não foi possível apagar o item.")?
}

#[tauri::command]
pub async fn toggle_pin_clipboard_item(window: WebviewWindow, id: String) -> Result<bool, String> {
    history_in_foreground(&window)?;
    tauri::async_runtime::spawn_blocking(move || clipboard_history::toggle_pin(&id))
        .await
        .map_err(|_| "Não foi possível atualizar o item.")?
}

#[cfg(target_os = "windows")]
fn simulate_ctrl_v() -> Result<(), String> {
    use std::mem::size_of;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
        KEYEVENTF_KEYUP, MAPVK_VK_TO_VSC, VIRTUAL_KEY, VK_CONTROL,
    };

    // Some apps (terminals, Electron, games) read the scan code instead of the
    // virtual key, so fill in both.
    fn key(vk: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS) -> INPUT {
        let scan = unsafe { MapVirtualKeyW(vk.0 as u32, MAPVK_VK_TO_VSC) } as u16;
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: scan,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    let v_key = VIRTUAL_KEY(b'V' as u16);
    let inputs = [
        key(VK_CONTROL, KEYBD_EVENT_FLAGS(0)),
        key(v_key, KEYBD_EVENT_FLAGS(0)),
        key(v_key, KEYEVENTF_KEYUP),
        key(VK_CONTROL, KEYEVENTF_KEYUP),
    ];

    let sent = unsafe { SendInput(&inputs, size_of::<INPUT>() as i32) };
    if sent == inputs.len() as u32 {
        Ok(())
    } else {
        Err("Falha ao injetar teclas via SendInput".into())
    }
}

#[cfg(target_os = "linux")]
fn simulate_ctrl_v() -> Result<(), String> {
    use std::process::Command;

    let is_wayland = std::env::var("WAYLAND_DISPLAY").is_ok()
        || std::env::var("XDG_SESSION_TYPE")
            .map(|v| v.eq_ignore_ascii_case("wayland"))
            .unwrap_or(false);

    if is_wayland {
        // 1. Try wtype
        if let Ok(status) = Command::new("wtype")
            .args(["-M", "ctrl", "-k", "v", "-m", "ctrl"])
            .status()
        {
            if status.success() {
                return Ok(());
            }
        }
        // 2. Try ydotool
        if let Ok(status) = Command::new("ydotool")
            .args(["key", "29:1", "47:1", "47:0", "29:0"])
            .status()
        {
            if status.success() {
                return Ok(());
            }
        }
    }

    // 3. Try xdotool (works on X11 and XWayland apps)
    if let Ok(status) = Command::new("xdotool")
        .args(["key", "--clearmodifiers", "ctrl+v"])
        .status()
    {
        if status.success() {
            return Ok(());
        }
    }

    Ok(())
}

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
fn simulate_ctrl_v() -> Result<(), String> {
    use std::process::Command;
    let _ = Command::new("osascript")
        .args([
            "-e",
            "tell application \"System Events\" to keystroke \"v\" using command down",
        ])
        .status();
    Ok(())
}

async fn copy_from_history(window: &WebviewWindow, id: String) -> Result<Option<u32>, String> {
    #[cfg(windows)]
    let owner = window
        .hwnd()
        .map_err(|_| "Janela do histórico indisponível.")?
        .0 as isize;
    #[cfg(not(windows))]
    let _ = window;
    tauri::async_runtime::spawn_blocking(move || {
        clipboard_history::copy_item(
            &id,
            #[cfg(windows)]
            owner,
        )
    })
    .await
    .map_err(|_| "Não foi possível copiar o item.")?
}

#[tauri::command]
pub async fn copy_clipboard_item(window: WebviewWindow, id: String) -> Result<(), String> {
    history_in_foreground(&window)?;
    copy_from_history(&window, id).await.map(|_| ())
}

#[tauri::command]
pub async fn paste_clipboard_item(window: WebviewWindow, id: String) -> Result<(), String> {
    history_in_foreground(&window)?;
    if window.label() != CLIPBOARD_WINDOW_LABEL || !clipboard_history::get_config().auto_paste {
        return Err("Colagem automática indisponível.".into());
    }
    static PASTING: AtomicBool = AtomicBool::new(false);
    if PASTING.swap(true, Ordering::AcqRel) {
        return Err("Uma colagem já está em andamento.".into());
    }
    struct PasteGuard;
    impl Drop for PasteGuard {
        fn drop(&mut self) {
            PASTING.store(false, Ordering::Release);
        }
    }
    let _guard = PasteGuard;

    #[cfg(windows)]
    let target = clipboard_history::take_paste_target();
    let sequence = copy_from_history(&window, id).await?;
    #[cfg(windows)]
    {
        let target = target.filter(|&target| {
            window.is_focused().unwrap_or(false)
                && clipboard_history::restore_previous_foreground(target)
        });
        let _ = window.hide();
        let (Some(target), Some(sequence)) = (target, sequence) else {
            return Ok(());
        };
        tauri::async_runtime::spawn_blocking(move || {
            if clipboard_history::wait_for_paste_target(target, sequence) {
                simulate_ctrl_v()?;
            }
            Ok(())
        })
        .await
        .map_err(|_| "Não foi possível concluir a colagem.")?
    }
    #[cfg(not(windows))]
    {
        let _ = sequence;
        let _ = window.hide();
        tauri::async_runtime::spawn_blocking(|| {
            std::thread::sleep(std::time::Duration::from_millis(45));
            simulate_ctrl_v()
        })
        .await
        .map_err(|_| "Não foi possível concluir a colagem.")?
    }
}

#[tauri::command]
pub fn toggle_clipboard_window(window: WebviewWindow) -> Result<(), String> {
    history_window(&window)?;
    clipboard_history::toggle_clipboard_window(window.app_handle())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clipboard_history_view_distinguishes_unavailable_and_empty_results() {
        assert_eq!(
            serde_json::to_value(ClipboardHistoryView::Hidden).unwrap(),
            serde_json::json!({ "status": "hidden" }),
        );
        assert_eq!(
            serde_json::to_value(ClipboardHistoryView::Unfocused).unwrap(),
            serde_json::json!({ "status": "unfocused" }),
        );
        assert_eq!(
            serde_json::to_value(ClipboardHistoryView::Ready { items: Vec::new() }).unwrap(),
            serde_json::json!({ "status": "ready", "items": [] }),
        );
    }

    #[test]
    fn test_copy_text() {
        let res = copy_text_to_clipboard("luminashot_copy_test".to_string());
        println!("copy result: {:?}", res);
        if let Err(e) = &res {
            if e.contains("held by another party") || e.contains("not accessible") {
                eprintln!("Clipboard locked during automated test: {e}");
                return;
            }
        }
        assert!(res.is_ok());
    }
}
