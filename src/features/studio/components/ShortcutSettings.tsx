import { t } from "../../../i18n";
import { useState, type KeyboardEvent } from "react";
import type { EditorSettings } from "../../../types/luminashot";

type ShortcutField = keyof EditorSettings["shortcuts"];

interface ShortcutSettingsProps {
  settings: EditorSettings;
  onUpdateSettings: (nextValues: Partial<EditorSettings>) => void;
}

const modifierKeyNames = new Set([
  "shift",
  "control",
  "ctrl",
  "alt",
  "meta",
  "super",
  "os",
  "hyper",
  "altgraph",
]);

const shortcutKeyAliases: Record<string, string> = {
  " ": "Space",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  arrowup: "Up",
  backspace: "Backspace",
  delete: "Delete",
  del: "Delete",
  end: "End",
  enter: "Enter",
  esc: "Escape",
  escape: "Escape",
  home: "Home",
  insert: "Insert",
  pagedown: "PageDown",
  pageup: "PageUp",
  printscreen: "PrintScreen",
  return: "Enter",
  spacebar: "Space",
  tab: "Tab",
};

const SHORTCUT_PRESETS: Record<ShortcutField, string[]> = {
  captureRegion: ["PrintScreen"],
  captureFullscreen: ["Ctrl + Shift + S"],
  captureMonitor: ["Ctrl + Shift + M"],
  clipboardHistory: ["Super + V", "Ctrl + Shift + V"],
};

function getEventModifiers(event: KeyboardEvent<HTMLInputElement>): string[] {
  const getMod = (key: string) => {
    try {
      return (event.getModifierState as (k: string) => boolean)?.(key) ?? false;
    } catch {
      return false;
    }
  };

  const isSuper =
    event.metaKey ||
    getMod("Super") ||
    getMod("Meta") ||
    getMod("OS") ||
    event.code === "MetaLeft" ||
    event.code === "MetaRight" ||
    event.code === "OSLeft" ||
    event.code === "OSRight";

  const isCtrl =
    event.ctrlKey ||
    getMod("Control") ||
    event.code === "ControlLeft" ||
    event.code === "ControlRight";

  const isAlt =
    event.altKey ||
    getMod("Alt") ||
    event.code === "AltLeft" ||
    event.code === "AltRight";

  const isShift =
    event.shiftKey ||
    getMod("Shift") ||
    event.code === "ShiftLeft" ||
    event.code === "ShiftRight";

  const parts: string[] = [];
  if (isSuper) parts.push("Super");
  if (isCtrl) parts.push("Ctrl");
  if (isAlt) parts.push("Alt");
  if (isShift) parts.push("Shift");
  return parts;
}

function resolveShortcutKeyToken(event: KeyboardEvent<HTMLInputElement>): string | null {
  const code = event.code;
  const key = event.key.trim();
  const lower = key.toLowerCase();

  if (
    modifierKeyNames.has(lower) ||
    code === "MetaLeft" ||
    code === "MetaRight" ||
    code === "OSLeft" ||
    code === "OSRight" ||
    code === "ControlLeft" ||
    code === "ControlRight" ||
    code === "AltLeft" ||
    code === "AltRight" ||
    code === "ShiftLeft" ||
    code === "ShiftRight"
  ) {
    return null;
  }

  if (code === "PrintScreen" || lower === "printscreen") {
    return "PrintScreen";
  }

  if (code.startsWith("Key") && code.length === 4) {
    return code.slice(3).toUpperCase();
  }

  if (code.startsWith("Digit") && code.length === 6) {
    return code.slice(5);
  }

  if (code.startsWith("Numpad") && code.length === 7) {
    const num = code.slice(6);
    if (/^\d$/.test(num)) {
      return num;
    }
  }

  if (/^f\d{1,2}$/i.test(key)) {
    return key.toUpperCase();
  }

  if (lower in shortcutKeyAliases) {
    return shortcutKeyAliases[lower];
  }

  if (key.length === 1) {
    return key.toUpperCase();
  }

  return null;
}

function normalizeShortcutText(raw: string): string {
  return raw
    .split("+")
    .map((k) => k.trim())
    .filter(Boolean)
    .map((token) => {
      const lower = token.toLowerCase();
      if (lower === "win" || lower === "meta" || lower === "super") return "Super";
      if (lower === "ctrl" || lower === "control") return "Ctrl";
      if (lower === "alt" || lower === "option" || lower === "opt") return "Alt";
      if (lower === "shift") return "Shift";
      if (lower === "printscreen" || lower === "prtscn" || lower === "prtsc" || lower === "print") return "PrintScreen";
      if (token.length === 1) return token.toUpperCase();
      return token.charAt(0).toUpperCase() + token.slice(1);
    })
    .join(" + ");
}

export function ShortcutSettings({
  settings,
  onUpdateSettings,
}: ShortcutSettingsProps) {
  const [capturingShortcutField, setCapturingShortcutField] = useState<ShortcutField | null>(null);
  const [activeModifiers, setActiveModifiers] = useState<string[]>([]);
  const [manualEditingField, setManualEditingField] = useState<ShortcutField | null>(null);
  const [manualDraft, setManualDraft] = useState("");

  function updateShortcut(field: ShortcutField, nextShortcut: string) {
    onUpdateSettings({
      shortcuts: {
        ...settings.shortcuts,
        [field]: nextShortcut,
      },
    });
  }

  function handleShortcutKeyDown(field: ShortcutField, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Tab") {
      setCapturingShortcutField(null);
      setActiveModifiers([]);
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (event.key === "Escape") {
      setCapturingShortcutField(null);
      setActiveModifiers([]);
      event.currentTarget.blur();
      return;
    }

    if (
      (event.key === "Backspace" || event.key === "Delete") &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey
    ) {
      updateShortcut(field, "");
      setCapturingShortcutField(null);
      setActiveModifiers([]);
      event.currentTarget.blur();
      return;
    }

    const mods = getEventModifiers(event);
    const keyToken = resolveShortcutKeyToken(event);

    if (!keyToken) {
      if (mods.length > 0) {
        setActiveModifiers(mods);
      }
      return;
    }

    const parts = [...mods];
    if (!parts.includes("Super") && (event.code.startsWith("Meta") || event.code.startsWith("OS"))) {
      parts.unshift("Super");
    }
    parts.push(keyToken);

    const nextShortcut = parts.join(" + ");
    updateShortcut(field, nextShortcut);
    setCapturingShortcutField(null);
    setActiveModifiers([]);
    event.currentTarget.blur();
  }

  function handleShortcutKeyUp(event: KeyboardEvent<HTMLInputElement>) {
    const mods = getEventModifiers(event);
    setActiveModifiers(mods);
  }

  function startManualEdit(field: ShortcutField) {
    setCapturingShortcutField(null);
    setActiveModifiers([]);
    setManualEditingField(field);
    setManualDraft(settings.shortcuts[field] || "");
    setTimeout(() => {
      const input = document.getElementById(`shortcut-${field}-input`) as HTMLInputElement;
      input?.focus();
      input?.select();
    }, 50);
  }

  function finishManualEdit(field: ShortcutField) {
    if (manualEditingField === field) {
      const raw = manualDraft.trim();
      updateShortcut(field, raw ? normalizeShortcutText(raw) : "");
      setManualEditingField(null);
      setManualDraft("");
    }
  }

  function cancelManualEdit() {
    setManualEditingField(null);
    setManualDraft("");
  }

  function selectPreset(field: ShortcutField, preset: string) {
    updateShortcut(field, preset);
    setCapturingShortcutField(null);
    setActiveModifiers([]);
    setManualEditingField(null);
  }

  function renderShortcutField(
    field: ShortcutField,
    label: string,
  ) {
    const isCapturing = capturingShortcutField === field;
    const isManual = manualEditingField === field;
    const currentValue = settings.shortcuts[field] || "";
    const presets = SHORTCUT_PRESETS[field] || [];

    return (
      <div className="lumina-field lumina-field--shortcut">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "4px" }}>
          <label className="lumina-field-label" htmlFor={`shortcut-${field}-input`}>{label}</label>
          <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
            <button
              type="button"
              className={`lumina-shortcut-mini-btn ${isManual ? "lumina-shortcut-mini-btn--active" : ""}`}
              title={isManual ? t("Concluir edição (Enter)") : "Digitar atalho manualmente"}
              onClick={(e) => {
                e.stopPropagation();
                if (isManual) {
                  finishManualEdit(field);
                } else {
                  startManualEdit(field);
                }
              }}
            >
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
            </button>
            {currentValue && (
              <button
                type="button"
                className="lumina-shortcut-mini-btn"
                title={t("Limpar atalho")}
                onClick={(e) => {
                  e.stopPropagation();
                  updateShortcut(field, "");
                }}
              >
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            )}
          </div>
        </div>

        <div
          className={`lumina-shortcut-chip ${isCapturing ? "lumina-shortcut-chip--recording" : ""} ${isManual ? "lumina-shortcut-chip--manual" : ""}`}
          onClick={() => {
            if (!isManual) {
              setCapturingShortcutField(field);
              setActiveModifiers([]);
              const input = document.getElementById(`shortcut-${field}-input`) as HTMLInputElement;
              input?.focus();
            }
          }}
        >
          <input
            id={`shortcut-${field}-input`}
            type="text"
            className="lumina-shortcut-input"
            readOnly={!isManual}
            placeholder={isManual ? t("Ex: Super + V ou Ctrl + Alt + V") : t("Sem atalho")}
            value={
              isManual
                ? manualDraft
                : isCapturing
                  ? activeModifiers.length > 0
                    ? activeModifiers.join(" + ") + " + ..."
                    : t("Pressione as teclas...")
                  : currentValue
            }
            onChange={(e) => {
              if (isManual) setManualDraft(e.target.value);
            }}
            onFocus={() => {
              if (!isManual) {
                setCapturingShortcutField(field);
                setActiveModifiers([]);
              }
            }}
            onBlur={() => {
              if (isManual) {
                finishManualEdit(field);
              } else {
                setCapturingShortcutField((cur) => (cur === field ? null : cur));
                setActiveModifiers([]);
              }
            }}
            onKeyDown={(e) => {
              if (isManual) {
                if (e.key === "Enter") {
                  e.preventDefault();
                  finishManualEdit(field);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  cancelManualEdit();
                }
              } else {
                handleShortcutKeyDown(field, e);
              }
            }}
            onKeyUp={!isManual ? handleShortcutKeyUp : undefined}
            title={isManual ? "Digite o atalho e pressione Enter" : t("Clique para gravar ou clique no lápis para digitar")}
          />
          <span className="lumina-shortcut-icon" title={isManual ? t("Modo digitação") : t("Clique para gravar teclas")}>
            {isManual ? (
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8">
                <rect x="9" y="9" width="13" height="13" rx="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
            )}
          </span>
        </div>

        {presets.length > 0 && (
          <div className="lumina-shortcut-presets">
            {presets.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`lumina-shortcut-preset-btn ${currentValue.toLowerCase() === preset.toLowerCase() ? "lumina-shortcut-preset-btn--active" : ""}`}
                onClick={() => selectPreset(field, preset)}
                title={t("Definir como {0}", preset)}
              >
                {preset}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <section className="lumina-settings-group" aria-labelledby="shortcut-settings-title">
      <h3 id="shortcut-settings-title" className="lumina-settings-group-title">{t("Atalhos globais")}</h3>
      <div className="lumina-settings-grid">
        {renderShortcutField("captureRegion", t("Capturar região"))}
        {renderShortcutField("captureFullscreen", t("Capturar tela inteira"))}
        {renderShortcutField("captureMonitor", t("Capturar monitor"))}
        {renderShortcutField("clipboardHistory", t("Abrir histórico da área de transferência"))}
      </div>
    </section>
  );
}
