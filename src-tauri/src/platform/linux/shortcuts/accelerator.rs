use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[cfg(target_os = "linux")]
use x11rb::protocol::xproto::ModMask;

#[cfg(target_os = "linux")]
const XK_PRINT: u32 = 0xFF61;
#[cfg(target_os = "linux")]
const XK_RETURN: u32 = 0xFF0D;
#[cfg(target_os = "linux")]
const XK_ESCAPE: u32 = 0xFF1B;
#[cfg(target_os = "linux")]
const XK_SPACE: u32 = 0x0020;
#[cfg(target_os = "linux")]
const XK_TAB: u32 = 0xFF09;
#[cfg(target_os = "linux")]
const XK_BACKSPACE: u32 = 0xFF08;
#[cfg(target_os = "linux")]
const XK_DELETE: u32 = 0xFFFF;
#[cfg(target_os = "linux")]
const XK_F1: u32 = 0xFFBE;
#[cfg(target_os = "linux")]
const XK_F2: u32 = 0xFFBF;
#[cfg(target_os = "linux")]
const XK_F3: u32 = 0xFFC0;
#[cfg(target_os = "linux")]
const XK_F4: u32 = 0xFFC1;
#[cfg(target_os = "linux")]
const XK_F5: u32 = 0xFFC2;
#[cfg(target_os = "linux")]
const XK_F6: u32 = 0xFFC3;
#[cfg(target_os = "linux")]
const XK_F7: u32 = 0xFFC4;
#[cfg(target_os = "linux")]
const XK_F8: u32 = 0xFFC5;
#[cfg(target_os = "linux")]
const XK_F9: u32 = 0xFFC6;
#[cfg(target_os = "linux")]
const XK_F10: u32 = 0xFFC7;
#[cfg(target_os = "linux")]
const XK_F11: u32 = 0xFFC8;
#[cfg(target_os = "linux")]
const XK_F12: u32 = 0xFFC9;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Modifier {
    Ctrl,
    Shift,
    Alt,
    Super,
}

impl Modifier {
    fn canonical_label(self) -> &'static str {
        match self {
            Self::Ctrl => "Ctrl",
            Self::Shift => "Shift",
            Self::Alt => "Alt",
            Self::Super => "Super",
        }
    }

    fn portal_label(self) -> &'static str {
        match self {
            Self::Ctrl => "CTRL",
            Self::Shift => "SHIFT",
            Self::Alt => "ALT",
            Self::Super => "LOGO",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Accelerator {
    pub modifiers: BTreeSet<Modifier>,
    pub key: String,
}

impl Accelerator {
    pub fn parse(input: &str) -> Result<Self, String> {
        let mut modifiers = BTreeSet::new();
        let mut key: Option<String> = None;

        for token in input.split('+').map(|part| part.trim()).filter(|part| !part.is_empty()) {
            if let Some(modifier) = parse_modifier(token) {
                modifiers.insert(modifier);
                continue;
            }

            if key.is_some() {
                return Err(format!(
                    "A combinacao '{input}' contem mais de uma tecla principal."
                ));
            }

            key = Some(normalize_key_token(token)?);
        }

        let key = key.ok_or_else(|| {
            format!(
                "A combinacao '{input}' nao possui tecla principal para registrar atalho global."
            )
        })?;

        Ok(Self { modifiers, key })
    }

    pub fn canonical_string(&self) -> String {
        let mut parts = Vec::new();

        for modifier in [Modifier::Ctrl, Modifier::Shift, Modifier::Alt, Modifier::Super] {
            if self.modifiers.contains(&modifier) {
                parts.push(modifier.canonical_label().to_string());
            }
        }

        parts.push(self.key.clone());
        parts.join("+")
    }

    pub fn is_printscreen(&self) -> bool {
        self.key.eq_ignore_ascii_case("PrintScreen")
    }

    pub fn to_portal_trigger(&self) -> String {
        let mut tokens = Vec::new();

        for modifier in [Modifier::Ctrl, Modifier::Shift, Modifier::Alt, Modifier::Super] {
            if self.modifiers.contains(&modifier) {
                tokens.push(modifier.portal_label().to_string());
            }
        }

        let key = match self.key.as_str() {
            "PrintScreen" => "Print".to_string(),
            "Enter" => "Return".to_string(),
            "Space" => "space".to_string(),
            _ if self.key.len() == 1 => self.key.to_ascii_lowercase(),
            _ => self.key.clone(),
        };

        tokens.push(key);
        tokens.join("+")
    }

    pub fn to_gnome_binding(&self) -> String {
        let mut parts = Vec::new();

        if self.modifiers.contains(&Modifier::Ctrl) {
            parts.push("<Control>".to_string());
        }
        if self.modifiers.contains(&Modifier::Shift) {
            parts.push("<Shift>".to_string());
        }
        if self.modifiers.contains(&Modifier::Alt) {
            parts.push("<Alt>".to_string());
        }
        if self.modifiers.contains(&Modifier::Super) {
            parts.push("<Super>".to_string());
        }

        let key = match self.key.as_str() {
            "PrintScreen" => "Print".to_string(),
            "Enter" => "Return".to_string(),
            "Space" => "space".to_string(),
            _ if self.key.len() == 1 => self.key.to_ascii_lowercase(),
            _ => self.key.clone(),
        };

        parts.push(key);
        parts.join("")
    }

    #[cfg(test)]
    pub fn printscreen_fallback_candidates() -> &'static [&'static str] {
        &["Shift+PrintScreen", "Ctrl+Shift+4", "Ctrl+Shift+R"]
    }

    #[cfg(target_os = "linux")]
    pub fn to_x11_mod_mask(&self) -> u16 {
        let mut mask = 0u16;

        if self.modifiers.contains(&Modifier::Ctrl) {
            mask |= ModMask::CONTROL.bits();
        }
        if self.modifiers.contains(&Modifier::Shift) {
            mask |= ModMask::SHIFT.bits();
        }
        if self.modifiers.contains(&Modifier::Alt) {
            mask |= ModMask::M1.bits();
        }
        if self.modifiers.contains(&Modifier::Super) {
            mask |= ModMask::M4.bits();
        }

        mask
    }

    #[cfg(target_os = "linux")]
    pub fn to_x11_keysym(&self) -> Option<u32> {
        match self.key.as_str() {
            "PrintScreen" => Some(XK_PRINT),
            "Enter" => Some(XK_RETURN),
            "Escape" => Some(XK_ESCAPE),
            "Space" => Some(XK_SPACE),
            "Tab" => Some(XK_TAB),
            "Backspace" => Some(XK_BACKSPACE),
            "Delete" => Some(XK_DELETE),
            key if key.starts_with('F') => {
                let number = key[1..].parse::<u8>().ok()?;
                Some(match number {
                    1 => XK_F1,
                    2 => XK_F2,
                    3 => XK_F3,
                    4 => XK_F4,
                    5 => XK_F5,
                    6 => XK_F6,
                    7 => XK_F7,
                    8 => XK_F8,
                    9 => XK_F9,
                    10 => XK_F10,
                    11 => XK_F11,
                    12 => XK_F12,
                    _ => return None,
                })
            }
            key if key.len() == 1 => key.chars().next().map(|value| value as u32),
            _ => None,
        }
    }
}

fn parse_modifier(token: &str) -> Option<Modifier> {
    match token.to_ascii_lowercase().as_str() {
        "ctrl" | "control" | "commandorcontrol" | "cmdorctrl" => Some(Modifier::Ctrl),
        "shift" => Some(Modifier::Shift),
        "alt" | "option" => Some(Modifier::Alt),
        "super" | "meta" | "logo" | "win" => Some(Modifier::Super),
        _ => None,
    }
}

fn normalize_key_token(token: &str) -> Result<String, String> {
    let lower = token.to_ascii_lowercase();

    let normalized = match lower.as_str() {
        "printsc" | "prtsc" | "prtscr" | "prtscn" | "printscreen" | "print" => {
            "PrintScreen".to_string()
        }
        "return" | "enter" => "Enter".to_string(),
        "esc" | "escape" => "Escape".to_string(),
        "space" | "spacebar" => "Space".to_string(),
        "tab" => "Tab".to_string(),
        "backspace" => "Backspace".to_string(),
        "del" | "delete" => "Delete".to_string(),
        _ if lower.starts_with('f') && lower[1..].chars().all(|char| char.is_ascii_digit()) => {
            format!("F{}", &lower[1..])
        }
        _ if token.len() == 1 => token.to_ascii_uppercase(),
        _ if token
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || char == '_') => {
            token.to_string()
        }
        _ => {
            return Err(format!(
                "Tecla '{token}' nao suportada para atalho global no backend Linux."
            ));
        }
    };

    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_printscreen_aliases() {
        let parsed = Accelerator::parse("prtsc").expect("parse printscreen alias");
        assert_eq!(parsed.key, "PrintScreen");
        assert!(parsed.modifiers.is_empty());
    }

    #[test]
    fn canonicalizes_modifier_order() {
        let parsed = Accelerator::parse("Alt+Ctrl+Shift+r").expect("parse combo");
        assert_eq!(parsed.canonical_string(), "Ctrl+Shift+Alt+R");
    }

    #[test]
    fn maps_portal_trigger_for_printscreen() {
        let parsed = Accelerator::parse("Shift+PrintScreen").expect("parse combo");
        assert_eq!(parsed.to_portal_trigger(), "SHIFT+Print");
    }

    #[test]
    fn has_fallbacks_for_printscreen() {
        assert_eq!(
            Accelerator::printscreen_fallback_candidates(),
            &["Shift+PrintScreen", "Ctrl+Shift+4", "Ctrl+Shift+R"]
        );
    }
}
