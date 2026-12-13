use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread::{self, JoinHandle},
    time::Duration,
};

use x11rb::{
    connection::Connection,
    protocol::{
        Event,
        xproto::{ConnectionExt as _, GrabMode, ModMask, Window},
    },
    rust_connection::RustConnection,
};

use super::{
    accelerator::Accelerator,
    diagnostics::{ShortcutDiagnostics, ShortcutHealth},
    manager::{ActionTriggeredCallback, HotkeyBackend, ShortcutDefinition, ShortcutTriggeredCallback},
};

const EVENT_LOOP_IDLE_MS: u64 = 60;
const XK_NUM_LOCK: u32 = 0xFF7F;
const XK_SCROLL_LOCK: u32 = 0xFF14;

struct X11ShortcutGrab {
    action: String,
    keycodes: Vec<u8>,
    base_modifiers: u16,
}

struct ActiveX11Registration {
    stop: Arc<AtomicBool>,
    handle: JoinHandle<()>,
}

pub struct X11HotkeyBackend {
    active: Option<ActiveX11Registration>,
    diagnostics: ShortcutDiagnostics,
    conflict: Option<String>,
}

impl X11HotkeyBackend {
    pub fn new() -> Self {
        let diagnostics = ShortcutDiagnostics {
            selected_backend: "x11".to_string(),
            backend_selected: "x11".to_string(),
            backend_supported: true,
            ..Default::default()
        };

        Self {
            active: None,
            diagnostics,
            conflict: None,
        }
    }
}

impl Default for X11HotkeyBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl X11HotkeyBackend {
    fn connect() -> Result<(RustConnection, Window), String> {
        let (connection, screen_index) =
            x11rb::connect(None).map_err(|error| format!("Falha ao conectar no X11: {error}"))?;
        let root = connection
            .setup()
            .roots
            .get(screen_index)
            .map(|screen| screen.root)
            .ok_or_else(|| "Nao foi possivel localizar root window X11.".to_string())?;

        Ok((connection, root))
    }

    fn keycodes_for_keysym(connection: &RustConnection, keysym: u32) -> Result<Vec<u8>, String> {
        let setup = connection.setup();
        let min = setup.min_keycode;
        let max = setup.max_keycode;
        let count = max
            .checked_sub(min)
            .map(|delta| delta + 1)
            .ok_or_else(|| "Faixa de keycodes invalida no servidor X11.".to_string())?;

        let mapping = connection
            .get_keyboard_mapping(min, count)
            .map_err(|error| format!("Falha ao solicitar mapeamento de teclado X11: {error}"))?
            .reply()
            .map_err(|error| format!("Falha ao ler mapeamento de teclado X11: {error}"))?;

        let symbols_per_keycode = mapping.keysyms_per_keycode as usize;
        let mut keycodes = Vec::new();

        for (index, symbols) in mapping.keysyms.chunks(symbols_per_keycode).enumerate() {
            if symbols.contains(&keysym) {
                keycodes.push(min + index as u8);
            }
        }

        if keycodes.is_empty() {
            return Err(format!(
                "O keysym {keysym} nao existe no layout atual do X11."
            ));
        }

        Ok(keycodes)
    }

    fn lock_modifier_masks(connection: &RustConnection) -> Result<Vec<u16>, String> {
        let reply = connection
            .get_modifier_mapping()
            .map_err(|error| format!("Falha ao solicitar mapeamento de modificadores X11: {error}"))?
            .reply()
            .map_err(|error| format!("Falha ao ler mapeamento de modificadores X11: {error}"))?;

        let per_modifier = reply.keycodes_per_modifier() as usize;
        let num_lock_keycodes = Self::keycodes_for_keysym(connection, XK_NUM_LOCK).unwrap_or_default();
        let scroll_lock_keycodes =
            Self::keycodes_for_keysym(connection, XK_SCROLL_LOCK).unwrap_or_default();

        let mut num_lock_mask = 0u16;
        let mut scroll_lock_mask = 0u16;

        for modifier_index in 0..8 {
            let start = modifier_index * per_modifier;
            let end = start + per_modifier;
            let slice = &reply.keycodes[start..end];

            if slice.iter().any(|keycode| {
                *keycode != 0 && num_lock_keycodes.iter().any(|value| value == keycode)
            }) {
                num_lock_mask = 1u16 << modifier_index;
            }

            if slice.iter().any(|keycode| {
                *keycode != 0 && scroll_lock_keycodes.iter().any(|value| value == keycode)
            }) {
                scroll_lock_mask = 1u16 << modifier_index;
            }
        }

        let caps_lock_mask = ModMask::LOCK.bits();
        let variants = [
            0u16,
            caps_lock_mask,
            num_lock_mask,
            scroll_lock_mask,
            caps_lock_mask | num_lock_mask,
            caps_lock_mask | scroll_lock_mask,
            num_lock_mask | scroll_lock_mask,
            caps_lock_mask | num_lock_mask | scroll_lock_mask,
        ];

        let mut unique = Vec::new();
        for mask in variants {
            if !unique.contains(&mask) {
                unique.push(mask);
            }
        }

        Ok(unique)
    }

    fn spawn_event_loop(
        connection: RustConnection,
        root: Window,
        grabs: Vec<X11ShortcutGrab>,
        lock_variants: Vec<u16>,
        stop: Arc<AtomicBool>,
        callback: ActionTriggeredCallback,
    ) -> JoinHandle<()> {
        thread::spawn(move || {
            let lock_mask_union = lock_variants.iter().fold(0u16, |acc, m| acc | *m);

            while !stop.load(Ordering::Relaxed) {
                match connection.poll_for_event() {
                    Ok(Some(Event::KeyPress(event))) => {
                        let active_mods = u16::from(event.state) & !lock_mask_union;
                        for grab in &grabs {
                            if grab.keycodes.contains(&event.detail)
                                && (active_mods == grab.base_modifiers)
                            {
                                callback(&grab.action);
                                break;
                            }
                        }
                    }
                    Ok(Some(_)) => {}
                    Ok(None) => {
                        thread::sleep(Duration::from_millis(EVENT_LOOP_IDLE_MS));
                    }
                    Err(error) => {
                        println!(
                            "[LuminaShot][shortcuts/linux/x11] event loop failed error={}",
                            error
                        );
                        break;
                    }
                }
            }

            for grab in &grabs {
                for keycode in &grab.keycodes {
                    for lock_mask in &lock_variants {
                        let _ = connection.ungrab_key(
                            *keycode,
                            root,
                            ModMask::from(grab.base_modifiers | *lock_mask),
                        );
                    }
                }
            }
            let _ = connection.flush();
        })
    }
}

impl HotkeyBackend for X11HotkeyBackend {
    fn register_shortcut(
        &mut self,
        accelerator: &Accelerator,
        callback: ShortcutTriggeredCallback,
    ) -> Result<(), String> {
        let def = ShortcutDefinition {
            action: "capture-region".to_string(),
            accelerator: accelerator.clone(),
        };
        let cb = Arc::new(move |_action: &str| callback());
        self.register_shortcuts(&[def], cb)
    }

    fn register_shortcuts(
        &mut self,
        shortcuts: &[ShortcutDefinition],
        callback: ActionTriggeredCallback,
    ) -> Result<(), String> {
        self.unregister_shortcut()?;
        self.conflict = None;

        if shortcuts.is_empty() {
            return Err("Nenhum atalho informado para registro.".to_string());
        }

        let (connection, root) = Self::connect()?;
        let lock_variants = Self::lock_modifier_masks(&connection)?;
        let mut grabs = Vec::new();

        for shortcut in shortcuts {
            let Some(keysym) = shortcut.accelerator.to_x11_keysym() else {
                return Err(format!(
                    "A tecla '{}' nao possui mapeamento X11 suportado.",
                    shortcut.accelerator.key
                ));
            };

            let keycodes = Self::keycodes_for_keysym(&connection, keysym)?;
            let base_modifiers = shortcut.accelerator.to_x11_mod_mask();

            for keycode in &keycodes {
                for lock_mask in &lock_variants {
                    let cookie = connection
                        .grab_key(
                            false,
                            root,
                            ModMask::from(base_modifiers | *lock_mask),
                            *keycode,
                            GrabMode::ASYNC,
                            GrabMode::ASYNC,
                        )
                        .map_err(|error| {
                            format!(
                                "Falha ao solicitar XGrabKey para keycode={} mask={} error={}",
                                keycode,
                                base_modifiers | *lock_mask,
                                error
                            )
                        })?;

                    if let Err(error) = cookie.check() {
                        let message = format!(
                            "Falha ao registrar atalho global no X11 (conflito possivel): {}",
                            error
                        );
                        self.conflict = Some(message.clone());
                        self.diagnostics.key_conflict = Some(message.clone());
                        self.diagnostics.conflict_detected = true;
                        self.diagnostics.status = ShortcutHealth::Conflict;
                        self.diagnostics.registration_error = Some(message.clone());
                        return Err(message);
                    }
                }
            }

            grabs.push(X11ShortcutGrab {
                action: shortcut.action.clone(),
                keycodes,
                base_modifiers,
            });
        }

        connection
            .flush()
            .map_err(|error| format!("Falha ao aplicar grabs no servidor X11: {error}"))?;

        let stop = Arc::new(AtomicBool::new(false));
        let handle = Self::spawn_event_loop(
            connection,
            root,
            grabs,
            lock_variants,
            stop.clone(),
            callback,
        );

        self.active = Some(ActiveX11Registration { stop, handle });
        self.diagnostics.shortcut_registered = true;
        self.diagnostics.status = ShortcutHealth::Working;
        self.diagnostics.registration_error = None;
        self.diagnostics.key_conflict = None;
        self.diagnostics.conflict_detected = false;
        self.diagnostics.permissions_status = "x11-passive-grab".to_string();

        Ok(())
    }

    fn unregister_shortcut(&mut self) -> Result<(), String> {
        if let Some(active) = self.active.take() {
            active.stop.store(true, Ordering::Relaxed);
            let _ = active.handle.join();
        }

        self.diagnostics.shortcut_registered = false;
        Ok(())
    }

    fn is_supported(&self) -> bool {
        true
    }

    fn backend_name(&self) -> &'static str {
        "x11"
    }

    fn conflict_status(&self) -> Option<String> {
        self.conflict.clone()
    }

    fn diagnostics(&self) -> ShortcutDiagnostics {
        self.diagnostics.clone()
    }
}
