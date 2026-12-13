import { t } from "../i18n";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type {
    CaptureAsset,
  LinuxPortalIdentityStatus,
  LinuxShortcutDiagnostics,
    NativeServiceStatus,
    NativeCapturePayload,
    NativeMonitorInfo,
    NativeSavedCapturePayload,
    Region,
} from "../types/luminashot";
import { createCaptureName } from "../utils/canvas";
import { logToTerminal } from "./debugLog";

const NATIVE_CAPTURE_TIMEOUT_MS = 20_000;

function ensureTauriRuntime() {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    throw new Error(
      t("A captura nativa so funciona no shell Tauri. Use 'bun run tauri dev'."),
    );
  }
}

export function payloadToAsset(payload: NativeCapturePayload, name: string): CaptureAsset {
  return {
    id: payload.id,
    createdAt: payload.createdAt,
    cursorX: payload.cursorX,
    cursorY: payload.cursorY,
    dataUrl: convertFileSrc(payload.imagePath),
    filePath: payload.imagePath,
    width: payload.width,
    height: payload.height,
    mode: payload.mode,
    name,
    source: "native-desktop",
    virtualX: payload.virtualX,
    virtualY: payload.virtualY,
  };
}

async function invokeNative<T>(command: string, args?: Record<string, unknown>) {
  const startedAt = performance.now();
  logToTerminal("native-capture", "invoke start", { args, command });
  let timeoutId: number | undefined;

  try {
    const result = await Promise.race([
      invoke<T>(command, args),
      new Promise<T>((_, reject) => {
        timeoutId = window.setTimeout(() => {
          logToTerminal("native-capture", "invoke timeout", { command });
          reject(
            new Error(
              t("A captura nativa excedeu o tempo limite. Tente novamente e, se persistir, verifique o backend de captura do sistema."),
            ),
          );
        }, NATIVE_CAPTURE_TIMEOUT_MS);
      }),
    ]);

    logToTerminal("native-capture", "invoke success", {
      command,
      elapsedMs: Math.round(performance.now() - startedAt),
    });
    return result;
  } catch (error) {
    logToTerminal("native-capture", "invoke failed", {
      command,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  } finally {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
    }
  }
}

export async function pingNativeCapture() {
  ensureTauriRuntime();
  return await invokeNative<string>("ping");
}

export interface NativeCursorPosition {
  x: number;
  y: number;
  /**
   * False when the platform cannot report the live pointer position (Wayland),
   * meaning x/y may be a stale cached reading and must not be used to place UI.
   */
  trusted: boolean;
}

export async function getCursorPositionNative() {
  ensureTauriRuntime();
  return await invokeNative<NativeCursorPosition | null>("get_cursor_position");
}

export interface NativeOverlayPointerOwner {
  /** Label of the overlay window the pointer is inside. */
  label: string;
  /** Pointer position inside that window, in the window's own pixels. */
  x: number;
  y: number;
  /** That window's size in the same unit, so callers can scale to CSS pixels. */
  width: number;
  height: number;
}

/**
 * Which overlay window holds the pointer, and where inside it, or null when the
 * pointer is elsewhere. Unlike the global cursor query this stays correct on
 * Wayland, and it identifies the owning monitor on its own.
 */
/**
 * Connects GTK crossing events on this overlay window and clears any pointer
 * position left over from the previous capture. Must be called before polling
 * getOverlayPointerOwnerNative, which reads what these events record.
 */
export async function watchOverlayPointerNative(label: string) {
  ensureTauriRuntime();
  return await invoke<void>("watch_overlay_pointer", { label });
}

export async function getOverlayPointerOwnerNative() {
  ensureTauriRuntime();
  // Deliberately bypasses invokeNative: this is polled while the overlay opens,
  // and the per-call terminal logging there would drown out everything else.
  return await invoke<NativeOverlayPointerOwner | null>("get_overlay_pointer_owner");
}

export async function listMonitorsNative() {
  ensureTauriRuntime();
  return await invokeNative<NativeMonitorInfo[]>("list_monitors");
}

export async function getLatestCaptureNative(fileNamePrefix: string) {
  ensureTauriRuntime();
  const payload = await invokeNative<NativeCapturePayload | null>("get_latest_capture");

  if (!payload) {
    return null;
  }

  return payloadToAsset(payload, createCaptureName(fileNamePrefix));
}

export async function captureFullscreenNative(fileNamePrefix: string) {
  ensureTauriRuntime();
  const payload = await invokeNative<NativeCapturePayload>("capture_fullscreen");
  logToTerminal("native-capture", "capture_fullscreen success", {
    captureId: payload.id,
    imagePath: payload.imagePath,
  });
  return payloadToAsset(payload, createCaptureName(fileNamePrefix));
}

export async function captureRegionNative(
  region: Region,
  fileNamePrefix: string,
  virtualX: number,
  virtualY: number,
) {
  ensureTauriRuntime();
  const payload = await invokeNative<NativeCapturePayload>("capture_region", {
    x: Math.round(region.x + virtualX),
    y: Math.round(region.y + virtualY),
    width: Math.round(region.width),
    height: Math.round(region.height),
  });

  return payloadToAsset(payload, createCaptureName(fileNamePrefix));
}

export async function captureActiveWindowNative(fileNamePrefix: string) {
  ensureTauriRuntime();
  const payload = await invokeNative<NativeCapturePayload>("capture_active_window");
  logToTerminal("native-capture", "capture_active_window success", {
    captureId: payload.id,
    imagePath: payload.imagePath,
  });
  return payloadToAsset(payload, createCaptureName(fileNamePrefix));
}

export async function captureMonitorNative(
  monitorId: number,
  fileNamePrefix: string,
) {
  ensureTauriRuntime();
  const payload = await invokeNative<NativeCapturePayload>("capture_monitor", {
    monitorId,
  });

  logToTerminal("native-capture", "capture_monitor success", {
    captureId: payload.id,
    imagePath: payload.imagePath,
    monitorId,
  });

  return payloadToAsset(payload, createCaptureName(fileNamePrefix));
}

export async function saveCaptureFileNative(filePath: string, fileName: string) {
  ensureTauriRuntime();
  return await invokeNative<NativeSavedCapturePayload>("save_capture_file", {
    fileName,
    sourcePath: filePath,
  });
}

export async function saveCaptureBytesNative(bytes: number[], fileName: string) {
  ensureTauriRuntime();
  return await invokeNative<NativeSavedCapturePayload>("save_capture_bytes", {
    bytes,
    fileName,
  });
}

export async function revealPathNative(path: string) {
  ensureTauriRuntime();
  await invokeNative("reveal_path", { path });
}

export async function openPathWithDefaultAppNative(path: string) {
  ensureTauriRuntime();
  await invokeNative("open_path_with_default_app", { path });
}

export async function copyTextToClipboardNative(text: string) {
  ensureTauriRuntime();
  await invokeNative("copy_text_to_clipboard", { text });
}

export async function copyImagePngToClipboardNative(bytes: number[]) {
  ensureTauriRuntime();
  await invokeNative("copy_image_png_to_clipboard", { bytes });
}

export async function getServiceStatusNative() {
  ensureTauriRuntime();
  return await invokeNative<NativeServiceStatus>("get_service_status");
}

export async function setServiceModeEnabledNative(enabled: boolean) {
  ensureTauriRuntime();
  return await invokeNative<NativeServiceStatus>("set_service_mode_enabled", { enabled });
}

export async function setLaunchAtLoginEnabledNative(enabled: boolean) {
  ensureTauriRuntime();
  return await invokeNative<NativeServiceStatus>("set_launch_at_login_enabled", { enabled });
}

export async function openDebugLogFolderNative() {
  ensureTauriRuntime();
  return await invokeNative<string>("open_debug_log_folder");
}

export async function registerGlobalShortcutsNative(shortcuts: {
  captureFullscreen: string;
  captureMonitor: string;
  captureRegion: string;
  clipboardHistory?: string;
}) {
  ensureTauriRuntime();
  return await invokeNative<{
    failed: string[];
    registered: string[];
  }>("register_global_shortcuts", {
    bindings: {
      captureFullscreen: shortcuts.captureFullscreen,
      captureMonitor: shortcuts.captureMonitor,
      captureRegion: shortcuts.captureRegion,
      clipboardHistory: shortcuts.clipboardHistory,
    },
  });
}

export async function linuxGetShortcutDiagnosticsNative() {
  ensureTauriRuntime();
  return await invokeNative<LinuxShortcutDiagnostics>("linux_get_shortcut_diagnostics");
}

export async function linuxGetPortalIdentityStatusNative() {
  ensureTauriRuntime();
  return await invokeNative<LinuxPortalIdentityStatus>("linux_get_portal_identity_status");
}

export async function linuxRegisterGlobalShortcutNative(
  shortcut: string,
  preferredBackend?: string,
) {
  ensureTauriRuntime();
  return await invokeNative<LinuxShortcutDiagnostics>("linux_register_global_shortcut", {
    request: {
      preferredBackend,
      shortcut,
    },
  });
}

export async function linuxUnregisterGlobalShortcutNative() {
  ensureTauriRuntime();
  return await invokeNative<boolean>("linux_unregister_global_shortcut");
}
