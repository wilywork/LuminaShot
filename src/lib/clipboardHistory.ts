import { invoke } from "@tauri-apps/api/core";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { ClipboardHistoryConfig, ClipboardItem } from "../types/luminashot";

export const CLIPBOARD_HISTORY_UPDATED_EVENT = "clipboard-history-updated";
export const CLIPBOARD_EDITOR_EVENT = "clipboard-image-ready-for-editor";
const CLIPBOARD_CONFIG_UPDATED_EVENT = "clipboard-config-updated";
export const CLIPBOARD_WINDOW_LABEL = "clipboard-history";

export const DEFAULT_CLIPBOARD_CONFIG: ClipboardHistoryConfig = {
  enabled: false,
  maxItems: 50,
  clearOnExit: false,
  paused: false,
  autoPaste: false,
  persistHistory: !hasTauri() || (typeof navigator !== "undefined"
    && /win|linux/i.test(navigator.platform || navigator.userAgent)),
};

export interface ClipboardStorageStatus {
  persistentAvailable: boolean;
  warning: string | null;
}

type ClipboardHistoryView =
  | { status: "hidden" | "unfocused" }
  | { status: "ready"; items: ClipboardItem[] };

function hasTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function getClipboardHistory(query: string): Promise<ClipboardHistoryView> {
  if (!hasTauri()) {
    return { status: "ready", items: [] };
  }
  return invoke<ClipboardHistoryView>("get_clipboard_history", { query });
}

export function setMainClipboardHistoryOpen(open: boolean): Promise<void> {
  return hasTauri() ? invoke("set_main_clipboard_history_open", { open }) : Promise.resolve();
}

export function getClipboardHistoryImage(id: string): Promise<{ content: string; width?: number; height?: number }> {
  return invoke("get_clipboard_history_image", { id });
}

export function openClipboardImageInEditor(id: string): Promise<void> {
  return invoke("open_clipboard_image_in_editor", { id });
}

export function takeClipboardEditorImage(): Promise<{ content: string }> {
  return invoke("take_clipboard_editor_image");
}

export function getClipboardStorageStatus(): Promise<ClipboardStorageStatus> {
  return hasTauri()
    ? invoke("get_clipboard_storage_status")
    : Promise.resolve({ persistentAvailable: false, warning: null });
}

export async function openClipboardHistoryUrl(id: string) {
  await invoke("open_clipboard_history_url", { id });
}

export async function getClipboardHistoryConfig(): Promise<ClipboardHistoryConfig> {
  if (!hasTauri()) {
    return DEFAULT_CLIPBOARD_CONFIG;
  }
  try {
    return await invoke<ClipboardHistoryConfig>("get_clipboard_history_config");
  } catch (err) {
    console.error("[LuminaShot][clipboard] Failed to get clipboard config:", err);
    return DEFAULT_CLIPBOARD_CONFIG;
  }
}

export async function setClipboardHistoryConfig(
  config: ClipboardHistoryConfig,
): Promise<void> {
  if (!hasTauri()) {
    return;
  }
  await invoke("set_clipboard_history_config", { config });
}

export async function clearClipboardHistory(keepPinned = true): Promise<void> {
  if (!hasTauri()) {
    return;
  }
  await invoke("clear_clipboard_history", { keepPinned });
}

export async function deleteClipboardItem(id: string): Promise<void> {
  if (!hasTauri()) {
    return;
  }
  await invoke("delete_clipboard_item", { id });
}

export async function togglePinClipboardItem(id: string): Promise<boolean> {
  if (!hasTauri()) {
    return false;
  }
  return await invoke<boolean>("toggle_pin_clipboard_item", { id });
}

export async function copyClipboardItem(id: string): Promise<void> {
  if (!hasTauri()) {
    return;
  }
  await invoke("copy_clipboard_item", { id });
}

export async function pasteClipboardItem(id: string): Promise<void> {
  if (!hasTauri()) {
    return;
  }
  await invoke("paste_clipboard_item", { id });
}

export async function toggleClipboardWindow(): Promise<void> {
  if (!hasTauri()) {
    return;
  }
  await invoke("toggle_clipboard_window");
}

export function onClipboardWindowShown(callback: () => void): Promise<UnlistenFn> {
  return listenInCurrentWindow("clipboard-window-shown", callback);
}

export async function onClipboardHistoryUpdated(
  callback: () => void,
): Promise<UnlistenFn> {
  return listenInCurrentWindow(CLIPBOARD_HISTORY_UPDATED_EVENT, callback);
}

export async function onClipboardConfigUpdated(callback: () => void): Promise<UnlistenFn> {
  return listenInCurrentWindow(CLIPBOARD_CONFIG_UPDATED_EVENT, callback);
}

async function listenInCurrentWindow(event: string, callback: () => void): Promise<UnlistenFn> {
  return hasTauri() ? getCurrentWebviewWindow().listen(event, callback) : () => {};
}
