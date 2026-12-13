use std::{
    sync::{
        mpsc::{sync_channel, SyncSender, TrySendError},
        Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_global_shortcut::ShortcutState;
use windows::Win32::{
    Foundation::{LPARAM, LRESULT, WPARAM},
    UI::{
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT, VK_SNAPSHOT,
        },
        WindowsAndMessaging::{
            CallNextHookEx, DispatchMessageW, GetMessageW, SetWindowsHookExW, TranslateMessage,
            UnhookWindowsHookEx, KBDLLHOOKSTRUCT, MSG, WH_KEYBOARD_LL, WM_KEYDOWN, WM_SYSKEYDOWN,
        },
    },
};

use crate::platform::shortcut::PlatformShortcutSyncResult;

const GLOBAL_SHORTCUT_TRIGGERED_EVENT: &str = "global-shortcut-triggered";
const HOOK_DISPATCH_QUEUE_CAPACITY: usize = 4;
const HOOK_INSTALL_RETRIES: u32 = 3;

#[derive(Debug, Clone)]
pub struct WindowsShortcutBinding {
    pub action: String,
    pub shortcut: String,
    pub vk: u32,
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
    pub win: bool,
}

pub fn is_print_screen_shortcut(shortcut: &str) -> bool {
    shortcut.split('+').any(|token| {
        matches!(
            token.trim().to_ascii_lowercase().as_str(),
            "printscreen" | "prtsc" | "prtscr" | "prtscn" | "printsc"
        )
    })
}

pub fn is_win_shortcut(shortcut: &str) -> bool {
    shortcut.split('+').any(|token| {
        matches!(
            token.trim().to_ascii_lowercase().as_str(),
            "win" | "super" | "meta"
        )
    })
}

pub fn is_native_hook_shortcut(shortcut: &str) -> bool {
    is_print_screen_shortcut(shortcut) || is_win_shortcut(shortcut)
}

pub fn parse_windows_shortcut(action: &str, shortcut: &str) -> Option<WindowsShortcutBinding> {
    let mut ctrl = false;
    let mut shift = false;
    let mut alt = false;
    let mut win = false;
    let mut vk: Option<u32> = None;

    for token in shortcut.split('+') {
        let trimmed = token.trim().to_lowercase();
        if trimmed.is_empty() {
            continue;
        }

        match trimmed.as_str() {
            "ctrl" | "control" => ctrl = true,
            "shift" => shift = true,
            "alt" | "option" => alt = true,
            "win" | "cmd" | "command" | "super" => win = true,
            "printscreen" | "prtsc" | "prtscr" | "prtscn" | "printsc" => {
                vk = Some(VK_SNAPSHOT.0 as u32);
            }
            "esc" | "escape" => vk = Some(0x1B),
            "return" | "enter" => vk = Some(0x0D),
            "space" => vk = Some(0x20),
            "tab" => vk = Some(0x09),
            "backspace" => vk = Some(0x08),
            "insert" => vk = Some(0x2D),
            "delete" => vk = Some(0x2E),
            "home" => vk = Some(0x24),
            "end" => vk = Some(0x23),
            "pageup" | "prior" => vk = Some(0x21),
            "pagedown" | "next" => vk = Some(0x22),
            f if f.starts_with('f') && f.len() >= 2 => {
                if let Ok(num) = f[1..].parse::<u32>() {
                    if (1..=24).contains(&num) {
                        vk = Some(0x70 + (num - 1));
                    }
                }
            }
            single if single.len() == 1 => {
                let ch = single.chars().next().unwrap();
                if ch.is_ascii_alphabetic() {
                    vk = Some(ch.to_ascii_uppercase() as u32);
                } else if ch.is_ascii_digit() {
                    vk = Some(ch as u32);
                }
            }
            _ => {}
        }
    }

    let vk = vk?;
    Some(WindowsShortcutBinding {
        action: action.to_string(),
        shortcut: shortcut.to_string(),
        vk,
        ctrl,
        shift,
        alt,
        win,
    })
}

#[derive(Debug)]
struct HookTrigger {
    action: String,
    shortcut: String,
}

struct WindowsHookState {
    dispatch_sender: Option<SyncSender<HookTrigger>>,
    bindings: Vec<WindowsShortcutBinding>,
    hook_thread_active: bool,
    last_trigger: Option<(String, Instant)>,
}

static HOOK_STATE: OnceLock<Mutex<WindowsHookState>> = OnceLock::new();

fn hook_state() -> &'static Mutex<WindowsHookState> {
    HOOK_STATE.get_or_init(|| {
        Mutex::new(WindowsHookState {
            dispatch_sender: None,
            bindings: Vec::new(),
            hook_thread_active: false,
            last_trigger: None,
        })
    })
}

unsafe extern "system" fn low_level_keyboard_proc(
    n_code: i32,
    w_param: WPARAM,
    l_param: LPARAM,
) -> LRESULT {
    if n_code < 0 {
        return CallNextHookEx(None, n_code, w_param, l_param);
    }

    let msg = w_param.0 as u32;
    if msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN {
        let kbd = *(l_param.0 as *const KBDLLHOOKSTRUCT);
        let vk = kbd.vkCode;

        let ctrl = (GetAsyncKeyState(VK_CONTROL.0 as i32) as u16 & 0x8000) != 0;
        let shift = (GetAsyncKeyState(VK_SHIFT.0 as i32) as u16 & 0x8000) != 0;
        let alt = (GetAsyncKeyState(VK_MENU.0 as i32) as u16 & 0x8000) != 0;
        let win = (GetAsyncKeyState(VK_LWIN.0 as i32) as u16 & 0x8000) != 0
            || (GetAsyncKeyState(VK_RWIN.0 as i32) as u16 & 0x8000) != 0;

        let mut dispatch: Option<(SyncSender<HookTrigger>, HookTrigger)> = None;
        let mut suppress = false;

        if let Ok(mut state) = hook_state().lock() {
            let mut matched_index = None;
            for (idx, binding) in state.bindings.iter().enumerate() {
                if binding.vk == vk
                    && binding.ctrl == ctrl
                    && binding.shift == shift
                    && binding.alt == alt
                    && binding.win == win
                {
                    if binding.action == "clipboard-history" && !crate::clipboard_history::is_enabled() {
                        continue;
                    }
                    matched_index = Some(idx);
                    break;
                }
            }

            if let Some(idx) = matched_index {
                let binding_action = state.bindings[idx].action.clone();
                let binding_shortcut = state.bindings[idx].shortcut.clone();
                let binding_vk = state.bindings[idx].vk;

                let now = Instant::now();
                let debounce_threshold = Duration::from_millis(300);

                let is_debounced = state
                    .last_trigger
                    .as_ref()
                    .map(|(act, time)| {
                        act == &binding_action && now.duration_since(*time) < debounce_threshold
                    })
                    .unwrap_or(false);

                if !is_debounced {
                    state.last_trigger = Some((binding_action.clone(), now));
                    if let Some(sender) = state.dispatch_sender.clone() {
                        dispatch = Some((
                            sender,
                            HookTrigger {
                                action: binding_action,
                                shortcut: binding_shortcut,
                            },
                        ));
                    }
                }

                if binding_vk == VK_SNAPSHOT.0 as u32 || state.bindings[idx].win {
                    suppress = true;
                }
            }
        }

        // A low-level keyboard callback must return immediately. Tauri event
        // delivery and logging happen on a worker so Windows never removes the
        // hook because the callback exceeded LowLevelHooksTimeout.
        if let Some((sender, trigger)) = dispatch {
            match sender.try_send(trigger) {
                Ok(()) | Err(TrySendError::Full(_)) => {}
                Err(TrySendError::Disconnected(_)) => {
                    if let Ok(mut state) = hook_state().lock() {
                        state.dispatch_sender = None;
                    }
                }
            }
        }

        if suppress {
            return LRESULT(1);
        }
    }

    CallNextHookEx(None, n_code, w_param, l_param)
}

fn ensure_hook_thread() {
    let mut state = match hook_state().lock() {
        Ok(s) => s,
        Err(_) => return,
    };

    if state.hook_thread_active {
        return;
    }
    state.hook_thread_active = true;
    drop(state);

    std::thread::spawn(|| unsafe {
        for attempt in 1..=HOOK_INSTALL_RETRIES {
            match SetWindowsHookExW(WH_KEYBOARD_LL, Some(low_level_keyboard_proc), None, 0) {
                Ok(hhook) => {
                    println!(
                        "[LuminaShot][shortcuts/windows] Low-level keyboard hook instalado com sucesso."
                    );
                    let mut msg = MSG::default();
                    while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                    let _ = UnhookWindowsHookEx(hhook);
                    break;
                }
                Err(error) => {
                    eprintln!(
                        "[LuminaShot][shortcuts/windows] Falha ao instalar hook tentativa={attempt}/{HOOK_INSTALL_RETRIES}: {error:?}"
                    );
                    if attempt < HOOK_INSTALL_RETRIES {
                        std::thread::sleep(Duration::from_millis(100 * u64::from(attempt)));
                    }
                }
            }
        }

        if let Ok(mut state) = hook_state().lock() {
            state.hook_thread_active = false;
        }
    });
}

fn ensure_dispatch_worker<R: Runtime>(app_handle: &AppHandle<R>) {
    let mut state = match hook_state().lock() {
        Ok(state) => state,
        Err(_) => return,
    };

    if state.dispatch_sender.is_some() {
        return;
    }

    let (sender, receiver) = sync_channel::<HookTrigger>(HOOK_DISPATCH_QUEUE_CAPACITY);
    state.dispatch_sender = Some(sender);
    drop(state);

    let app_handle = app_handle.clone();
    std::thread::spawn(move || {
        while let Ok(trigger) = receiver.recv() {
            let payload = serde_json::json!({
                "action": trigger.action,
                "shortcut": trigger.shortcut,
            });

            if trigger.action == "clipboard-history" {
                let _ = crate::clipboard_history::toggle_clipboard_window(&app_handle);
            }

            let emit_result = if let Some(main_window) = app_handle.get_webview_window("main") {
                main_window.emit(GLOBAL_SHORTCUT_TRIGGERED_EVENT, &payload)
            } else {
                app_handle.emit(GLOBAL_SHORTCUT_TRIGGERED_EVENT, &payload)
            };

            if let Err(error) = emit_result {
                eprintln!(
                    "[LuminaShot][shortcuts/windows] Falha ao encaminhar atalho action={} error={error}",
                    trigger.action
                );
            }
        }
    });
}

fn disable_native_printscreen_snipping() -> Result<(), String> {
    use windows::{
        core::w,
        Win32::System::Registry::{
            RegCloseKey, RegCreateKeyW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, REG_DWORD,
        },
    };

    unsafe {
        let mut hkey = HKEY::default();
        RegCreateKeyW(HKEY_CURRENT_USER, w!("Control Panel\\Keyboard"), &mut hkey)
            .ok()
            .map_err(|e| format!("Falha ao abrir chave de registro do Windows: {e}"))?;

        let val: u32 = 0;
        let byte_slice =
            std::slice::from_raw_parts(&val as *const u32 as *const u8, std::mem::size_of::<u32>());
        let result = RegSetValueExW(
            hkey,
            w!("PrintScreenKeyForSnippingEnabled"),
            None,
            REG_DWORD,
            Some(byte_slice),
        );
        let _ = RegCloseKey(hkey);

        if result.is_err() {
            return Err(format!(
                "Falha ao gravar valor de PrintScreen no registro: {:?}",
                result
            ));
        }
    }

    Ok(())
}

pub fn expand_shortcut_variants(action: &str, shortcut: &str) -> Vec<String> {
    println!(
        "[LuminaShot][shortcuts/windows] canonical shortcut action={} shortcut={}",
        action, shortcut
    );
    vec![shortcut.to_string()]
}

pub fn should_emit_event(action: &str, shortcut: &str, state: ShortcutState) -> bool {
    let should_emit = state == ShortcutState::Pressed;

    println!(
        "[LuminaShot][shortcuts/windows] event state={:?} action={} shortcut={} should_emit={}",
        state, action, shortcut, should_emit
    );

    should_emit
}

pub fn prepare_for_emit<R: Runtime>(
    _app_handle: &AppHandle<R>,
    action: &str,
    shortcut: &str,
) -> u64 {
    println!(
        "[LuminaShot][shortcuts/windows] no pre-emit window adjustments action={} shortcut={}",
        action, shortcut
    );
    0
}

pub fn sync_platform_shortcuts<R: Runtime>(
    app_handle: &AppHandle<R>,
    shortcuts: &[(String, String)],
) -> PlatformShortcutSyncResult {
    let mut result = PlatformShortcutSyncResult::default();

    let capture_uses_printscreen = shortcuts
        .iter()
        .any(|(_, shortcut)| is_print_screen_shortcut(shortcut));

    if capture_uses_printscreen {
        match disable_native_printscreen_snipping() {
            Ok(()) => {
                println!(
                    "[LuminaShot][shortcuts/windows] native PrintScreen snipping disabled to prioritize LuminaShot"
                );
                result
                    .registered
                    .push("windows:printscreen-native-disabled".to_string());
            }
            Err(error) => {
                println!(
                    "[LuminaShot][shortcuts/windows] failed to disable native PrintScreen snipping error={}",
                    error
                );
                result
                    .failed
                    .push("windows:printscreen-native-disable-failed".to_string());
                result.failed.push(error);
            }
        }
    }

    // The Tauri global-shortcut plugin handles ordinary accelerators. The
    // native hook exists only for PrintScreen, which Windows reserves on some
    // configurations. Keeping other keys out prevents duplicate callbacks.
    let parsed_bindings: Vec<WindowsShortcutBinding> = shortcuts
        .iter()
        .filter(|(_, shortcut)| is_native_hook_shortcut(shortcut))
        .filter_map(|(action, shortcut)| parse_windows_shortcut(action, shortcut))
        .collect();
    let needs_native_hook = !parsed_bindings.is_empty();

    if let Ok(mut state) = hook_state().lock() {
        state.bindings = parsed_bindings;
    }

    if needs_native_hook {
        ensure_dispatch_worker(app_handle);
        ensure_hook_thread();
    }

    for (action, shortcut) in shortcuts {
        if is_native_hook_shortcut(shortcut) {
            result
                .registered
                .push(format!("windows:hook:{action}:{shortcut}"));
        }
    }

    println!(
        "[LuminaShot][shortcuts/windows] sync complete shortcuts_count={} capture_uses_printscreen={}",
        shortcuts.len(),
        capture_uses_printscreen
    );

    result
}

#[cfg(test)]
mod tests {
    use super::{is_print_screen_shortcut, parse_windows_shortcut, VK_SNAPSHOT};

    #[test]
    fn recognizes_print_screen_tokens_without_substring_false_positives() {
        assert!(is_print_screen_shortcut("PrintScreen"));
        assert!(is_print_screen_shortcut("Ctrl+PrtSc"));
        assert!(!is_print_screen_shortcut("MyPrintScreenShortcut"));
    }

    #[test]
    fn parses_print_screen_modifiers() {
        let binding = parse_windows_shortcut("capture-region", "Ctrl+Shift+PrtSc")
            .expect("PrintScreen shortcut should parse");

        assert_eq!(binding.action, "capture-region");
        assert!(binding.ctrl);
        assert!(binding.shift);
        assert!(!binding.alt);
        assert!(!binding.win);
        assert_eq!(binding.vk, VK_SNAPSHOT.0 as u32);
    }
}
