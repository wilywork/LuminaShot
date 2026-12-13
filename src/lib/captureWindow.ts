import {
    getCurrentWindow,
    PhysicalPosition,
    PhysicalSize,
} from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { logToTerminal } from "./debugLog";
import { detectLinuxPlatform, detectWindowsPlatform, dismissCaptureOverlayForRecapture } from "./overlayWindow";

interface WindowSnapshot {
  alwaysOnTop: boolean;
  decorations: boolean;
  minimized: boolean;
  position: { x: number; y: number };
  resizable: boolean;
  size: { height: number; width: number };
  skipTaskbar: boolean;
  visible: boolean;
}

interface CaptureWindowBounds {
  height: number;
  width: number;
  x: number;
  y: number;
}

type CaptureSnapshotMode = "system-capture" | "capture-window";

let snapshot: WindowSnapshot | null = null;
let snapshotMode: CaptureSnapshotMode | null = null;
let cachedIsWaylandSession: boolean | null = null;
const CAPTURE_HIDE_DELAY_MS = 12;

function hasTauriRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function pause(ms: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function isWaylandSession() {
  if (cachedIsWaylandSession !== null) {
    return cachedIsWaylandSession;
  }

  try {
    cachedIsWaylandSession = await invoke<boolean>("linux_is_wayland_session");
    return cachedIsWaylandSession;
  } catch (error) {
    logToTerminal("window", "wayland session detection failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    cachedIsWaylandSession = false;
    return cachedIsWaylandSession;
  }
}

async function readWindowValue<T>(
  label: string,
  read: () => Promise<T>,
  fallback: T,
) {
  try {
    return await read();
  } catch (error) {
    logToTerminal("window", "window state read failed", {
      error: error instanceof Error ? error.message : String(error),
      fallback,
      label,
    });
    return fallback;
  }
}

async function runWindowCommand(label: string, command: () => Promise<unknown>) {
  try {
    await command();
  } catch (error) {
    logToTerminal("window", "window command failed", {
      error: error instanceof Error ? error.message : String(error),
      label,
    });
  }
}

async function ensureSnapshot() {
  if (snapshot) {
    return snapshot;
  }

  const appWindow = getCurrentWindow();
  const [
    decorations,
    alwaysOnTop,
    resizable,
    outerSize,
    outerPosition,
    visible,
    minimized,
  ] = await Promise.all([
    readWindowValue("snapshot:is-decorated", () => appWindow.isDecorated(), true),
    readWindowValue("snapshot:is-always-on-top", () => appWindow.isAlwaysOnTop(), false),
    readWindowValue("snapshot:is-resizable", () => appWindow.isResizable(), true),
    readWindowValue(
      "snapshot:outer-size",
      () => appWindow.outerSize(),
      new PhysicalSize(1180, 720),
    ),
    readWindowValue(
      "snapshot:outer-position",
      () => appWindow.outerPosition(),
      new PhysicalPosition(0, 0),
    ),
    readWindowValue("snapshot:is-visible", () => appWindow.isVisible(), false),
    readWindowValue("snapshot:is-minimized", () => appWindow.isMinimized(), false),
  ]);

  snapshot = {
    decorations,
    alwaysOnTop,
    resizable,
    size: {
      width: outerSize.width,
      height: outerSize.height,
    },
    position: {
      x: outerPosition.x,
      y: outerPosition.y,
    },
    minimized,
    skipTaskbar: false,
    visible,
  };

  return snapshot;
}

async function restoreWindowState() {
  if (!hasTauriRuntime() || !snapshot) {
    return;
  }

  const appWindow = getCurrentWindow();
  const lastSnapshot = snapshot;
  const lastSnapshotMode = snapshotMode ?? "system-capture";
  snapshot = null;
  snapshotMode = null;

  // If the window was minimized before the capture, keep it minimized and DO NOT show or focus!
  if (lastSnapshot.minimized) {
    const isCurrentlyMinimized = await readWindowValue(
      "restore:is-minimized",
      () => appWindow.isMinimized(),
      true,
    );
    if (!isCurrentlyMinimized) {
      await runWindowCommand("restore:minimize", () => appWindow.minimize());
    }
    return;
  }

  // If the window was not visible before the capture, keep it hidden and DO NOT show or focus!
  if (!lastSnapshot.visible) {
    await runWindowCommand("restore:hide", () => appWindow.hide());
    return;
  }

  // Only unminimize if the window was NOT minimized prior to capture
  if (
    await readWindowValue(
      "restore:is-minimized",
      () => appWindow.isMinimized(),
      false,
    )
  ) {
    await appWindow.unminimize();
  }

  if (lastSnapshotMode === "system-capture" && (await isWaylandSession())) {
    // Wayland compositors may move the window across monitors after show();
    // unminimize is enough to restore visibility without forcing relayout or focus steal.
    return;
  }

  if (lastSnapshotMode === "capture-window") {
    await Promise.allSettled([
      appWindow.setAlwaysOnTop(lastSnapshot.alwaysOnTop),
      appWindow.setSkipTaskbar(lastSnapshot.skipTaskbar),
      appWindow.setDecorations(lastSnapshot.decorations),
      appWindow.setResizable(lastSnapshot.resizable),
    ]);
    await runWindowCommand("restore:set-position", () =>
      appWindow.setPosition(
        new PhysicalPosition(lastSnapshot.position.x, lastSnapshot.position.y),
      ),
    );
    await runWindowCommand("restore:set-size", () =>
      appWindow.setSize(
        new PhysicalSize(lastSnapshot.size.width, lastSnapshot.size.height),
      ),
    );
    await runWindowCommand("restore:show", () => appWindow.show());
    await runWindowCommand("restore:set-focus", () => appWindow.setFocus());
    return;
  }

  await runWindowCommand("restore:show", () => appWindow.show());
}

export async function prepareWindowForSystemCapture() {
  if (!hasTauriRuntime()) {
    return;
  }

  // A previous overlay session still on screen would be photographed by the
  // portal as part of the new capture.
  await dismissCaptureOverlayForRecapture();

  if (detectWindowsPlatform() || detectLinuxPlatform()) {
    const current = await invoke<WindowSnapshot>("prepare_main_window_for_capture");
    snapshot ??= current;
    snapshotMode = "system-capture";
    return;
  }

  const appWindow = getCurrentWindow();
  await ensureSnapshot();
  snapshotMode = "system-capture";

  const isVisible = await readWindowValue(
    "prepare:is-visible",
    () => appWindow.isVisible(),
    false,
  );
  if (!isVisible) {
    return;
  }

  const isMinimized = await readWindowValue(
    "prepare:is-minimized",
    () => appWindow.isMinimized(),
    false,
  );
  if (isMinimized) {
    return;
  }

  if (await isWaylandSession()) {
    await appWindow.minimize();
    await pause(CAPTURE_HIDE_DELAY_MS);
    return;
  }

  await appWindow.hide();
  await pause(CAPTURE_HIDE_DELAY_MS);
}

export async function enterCaptureWindow(bounds: CaptureWindowBounds) {
  if (!hasTauriRuntime()) {
    return;
  }

  const appWindow = getCurrentWindow();
  await ensureSnapshot();
  snapshotMode = "capture-window";

  if (await readWindowValue("capture:is-minimized", () => appWindow.isMinimized(), false)) {
    await appWindow.unminimize();
  }

  await Promise.allSettled([
    appWindow.setDecorations(false),
    appWindow.setResizable(false),
    appWindow.setAlwaysOnTop(true),
    appWindow.setSkipTaskbar(true),
  ]);
  await runWindowCommand("capture:set-position", () =>
    appWindow.setPosition(new PhysicalPosition(bounds.x, bounds.y)),
  );
  await runWindowCommand("capture:set-size", () =>
    appWindow.setSize(new PhysicalSize(bounds.width, bounds.height)),
  );
  await runWindowCommand("capture:show", () => appWindow.show());
}

export async function exitCaptureWindow() {
  await restoreWindowState();
}

export async function restoreWindowAfterSystemCapture() {
  await restoreWindowState();
}

/**
 * Safely clears any recorded window snapshot without surfacing or changing
 * the window's current state. Used when an overlay session ends with a quick action
 * (copy, save, etc.) where the main window must remain in its background/minimized state.
 */
export function resetCaptureWindowSnapshot() {
  snapshot = null;
  snapshotMode = null;
}

/**
 * Brings the main window to the foreground when the user explicitly asks for
 * the editor (annotate actions in the overlay). This is the only flow allowed
 * to surface a window that was hidden or minimized before the capture.
 */
export async function showMainWindowForEditing() {
  if (!hasTauriRuntime()) {
    return;
  }

  const appWindow = getCurrentWindow();

  if (
    await readWindowValue(
      "editing:is-minimized",
      () => appWindow.isMinimized(),
      false,
    )
  ) {
    await runWindowCommand("editing:unminimize", () => appWindow.unminimize());
  }

  await runWindowCommand("editing:show", () => appWindow.show());
  await runWindowCommand("editing:set-focus", () => appWindow.setFocus());
}

export async function toggleMaximizeWindow(): Promise<boolean> {
  if (!hasTauriRuntime()) {
    return false;
  }
  const appWindow = getCurrentWindow();
  try {
    const isMax = await appWindow.isMaximized();
    if (isMax) {
      await appWindow.unmaximize();
      return false;
    } else {
      await appWindow.maximize();
      return true;
    }
  } catch (error) {
    try {
      await appWindow.toggleMaximize();
      return await appWindow.isMaximized();
    } catch {
      return false;
    }
  }
}

export async function minimizeWindow() {
  if (!hasTauriRuntime()) {
    return;
  }
  const appWindow = getCurrentWindow();
  await appWindow.minimize();
}

export async function closeWindow() {
  if (!hasTauriRuntime()) {
    return;
  }
  const appWindow = getCurrentWindow();
  await appWindow.close();
}

export async function isWindowMaximized(): Promise<boolean> {
  if (!hasTauriRuntime()) {
    return false;
  }
  const appWindow = getCurrentWindow();
  try {
    return await appWindow.isMaximized();
  } catch {
    return false;
  }
}

export async function startDraggingWindow() {
  if (!hasTauriRuntime()) {
    return;
  }
  const appWindow = getCurrentWindow();
  try {
    await appWindow.startDragging();
  } catch (error) {
    logToTerminal("window", "startDragging failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

