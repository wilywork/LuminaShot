import { t } from "../i18n";
import { invoke } from "@tauri-apps/api/core";
import { emit, emitTo, listen, type EventCallback } from "@tauri-apps/api/event";
import { PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import type {
  AnnotationTool,
  CaptureAsset,
  CaptureOverlayOpenPayload,
  EditorSettings,
  NativeMonitorInfo,
  Region,
} from "../types/luminashot";
import { isDebugEnabled, logToTerminal } from "./debugLog";
import { watchOverlayPointerNative } from "./nativeCapture";
import { normalizeRecordingCountdownSeconds } from "./recordingPreferences";

export const CAPTURE_OVERLAY_LABEL = "capture-overlay";
export const CAPTURE_OVERLAY_PER_MONITOR_PREFIX = "capture-overlay-mon-";
export const CAPTURE_OVERLAY_RESULT_EVENT = "luminashot://overlay-result";
export const CAPTURE_OVERLAY_OPEN_EVENT = "luminashot://overlay-open";
export const CAPTURE_OVERLAY_CLOSE_EVENT = "luminashot://overlay-close-all";
export const CAPTURE_OVERLAY_SELECTION_EVENT = "luminashot://overlay-selection";
export const CAPTURE_OVERLAY_EDITOR_STATE_EVENT = "luminashot://overlay-editor-state";
export const CAPTURE_OVERLAY_EDITOR_DRAFT_EVENT = "luminashot://overlay-editor-draft";
export const CAPTURE_OVERLAY_READY_EVENT = "luminashot://overlay-ready";
export const CAPTURE_OVERLAY_BOOTSTRAPPED_EVENT = "luminashot://overlay-bootstrapped";
export const CAPTURE_OVERLAY_BOOTSTRAP_REQUEST_EVENT = "luminashot://overlay-bootstrap-request";
export const CAPTURE_OVERLAY_POINTER_ACTIVE_EVENT = "luminashot://overlay-pointer-active";
// Overlay -> main: the user picked a new annotation color; main persists it so
// the next capture (and the editor) starts with the last used color.
export const CAPTURE_OVERLAY_PREFERENCES_EVENT = "luminashot://overlay-preferences";

export function isCaptureOverlayWindow(label: string) {
  return label === CAPTURE_OVERLAY_LABEL || label.startsWith(CAPTURE_OVERLAY_PER_MONITOR_PREFIX);
}

export function listenForCaptureOverlayOpen(
  label: string,
  handler: EventCallback<CaptureOverlayOpenPayload>,
) {
  // A Tauri listener with the default Any target also receives events sent
  // to other windows via emitTo, which would apply a sibling's crop here.
  return listen(CAPTURE_OVERLAY_OPEN_EVENT, handler, {
    target: { kind: "WebviewWindow", label },
  });
}

/** Sent by the overlay that has the pointer, so the others drop their hint. */
export interface OverlayPointerActiveMessage {
  sourceLabel: string;
}
const OVERLAY_CREATE_TIMEOUT_MS = 4_000;
const OVERLAY_READY_TIMEOUT_MS = 600;
const OVERLAY_DISMISS_UNMAP_MS = 120;
const OVERLAY_DESTROY_WAIT_MS = 1_000;
const OVERLAY_DESTROY_POLL_MS = 25;
const OVERLAY_REWARM_DELAY_MS = 5_000;
// Head start given to the main window when handing off from the overlay, so it
// is already surfacing by the time the overlay unmaps (avoids a desktop flash).
export const OVERLAY_HANDOFF_HEAD_START_MS = 40;
// Native window/webview background, matched to the overlay's CSS backdrop
// (#09111a). Painted by the compositor before any web content loads, so the
// overlay never flashes white while WebKitGTK boots or re-renders.
const OVERLAY_BACKGROUND_COLOR = { alpha: 255, blue: 26, green: 17, red: 9 };
let overlayWarmupPromise: Promise<void> | null = null;
let overlaySingleWarmupPromise: Promise<void> | null = null;
let readySingleOverlay: WebviewWindow | null = null;
let overlayRewarmTimer: number | null = null;
let perMonitorOpening: AbortController | null = null;
let cachedIsLinux: boolean | null = null;
let isOverlayCurrentlyVisible = false;
const transitionsDisabledWindows = new Set<string>();

function hasTauriRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function detectLinuxPlatform() {
  if (cachedIsLinux !== null) {
    return cachedIsLinux;
  }

  if (typeof navigator === "undefined") {
    cachedIsLinux = false;
    return cachedIsLinux;
  }

  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData?.platform
    ?? navigator.platform
    ?? navigator.userAgent
    ?? "";

  cachedIsLinux = /linux/i.test(platform) && !/android/i.test(platform);
  return cachedIsLinux;
}

async function listOverlayMonitors(): Promise<NativeMonitorInfo[]> {
  try {
    const monitors = await invoke<NativeMonitorInfo[]>("list_monitors");
    return Array.isArray(monitors) ? monitors : [];
  } catch (error) {
    logToTerminal("overlay", "list monitors failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

async function runWindowCommand(label: string, command: () => Promise<unknown>) {
  try {
    await command();
  } catch (error) {
    logToTerminal("overlay", "window command failed", {
      error: error instanceof Error ? error.message : String(error),
      label,
    });
  }
}

function buildOverlayUrl(payload: CaptureOverlayOpenPayload) {
  const currentUrl = new URL(window.location.href);
  currentUrl.searchParams.set("overlay", "1");
  currentUrl.searchParams.set("debug", isDebugEnabled() ? "1" : "0");
  currentUrl.searchParams.set("prefix", payload.fileNamePrefix);
  currentUrl.searchParams.set("preferredTool", payload.preferredTool);
  currentUrl.searchParams.set("color", payload.color);
  currentUrl.searchParams.set("captureId", payload.capture.id);
  currentUrl.searchParams.set("createdAt", payload.capture.createdAt);
  currentUrl.searchParams.set("imagePath", payload.capture.dataUrl);
  currentUrl.searchParams.set("filePath", payload.capture.filePath ?? "");
  currentUrl.searchParams.set("width", String(payload.capture.width));
  currentUrl.searchParams.set("height", String(payload.capture.height));
  currentUrl.searchParams.set("virtualX", String(payload.capture.virtualX));
  currentUrl.searchParams.set("virtualY", String(payload.capture.virtualY));
  if (payload.capture.cursorX !== undefined) {
    currentUrl.searchParams.set("cursorX", String(payload.capture.cursorX));
  } else {
    currentUrl.searchParams.delete("cursorX");
  }
  if (payload.capture.cursorY !== undefined) {
    currentUrl.searchParams.set("cursorY", String(payload.capture.cursorY));
  } else {
    currentUrl.searchParams.delete("cursorY");
  }
  currentUrl.searchParams.set("mode", payload.capture.mode);
  currentUrl.searchParams.set("name", payload.capture.name);
  currentUrl.searchParams.set("strokeWidth", String(payload.strokeWidth));
  currentUrl.searchParams.set("recordingIntent", payload.recordingIntent ? "1" : "0");
  currentUrl.searchParams.set("recordingQuality", payload.recordingQuality ?? "balanced");
  currentUrl.searchParams.set("recordingFps", String(payload.recordingFps ?? 30));
  currentUrl.searchParams.set("recordingCountdownSeconds", String(normalizeRecordingCountdownSeconds(payload.recordingCountdownSeconds)));
  currentUrl.searchParams.set("recordingMicrophone", payload.recordingAudio?.microphone ? "1" : "0");
  currentUrl.searchParams.set("recordingSystemAudio", payload.recordingAudio?.systemAudio ? "1" : "0");

  if (payload.viewport) {
    const { x, y, width, height } = payload.viewport;
    currentUrl.searchParams.set("viewport", [x, y, width, height].join(","));
  } else {
    currentUrl.searchParams.delete("viewport");
  }
  if (payload.viewports) {
    const rectangles = payload.viewports.map(({ x, y, width, height }) => [x, y, width, height].join(","));
    currentUrl.searchParams.set("viewports", rectangles.join(";"));
  } else {
    currentUrl.searchParams.delete("viewports");
  }

  return currentUrl.toString();
}

const CAPTURE_PAYLOAD_URL_KEYS = [
  "captureId",
  "createdAt",
  "imagePath",
  "filePath",
  "width",
  "height",
  "virtualX",
  "virtualY",
  "cursorX",
  "cursorY",
  "mode",
  "name",
  "preferredTool",
  "color",
  "strokeWidth",
  "recordingIntent",
  "recordingQuality",
  "recordingFps",
  "recordingCountdownSeconds",
  "recordingMicrophone",
  "recordingSystemAudio",
  "viewport",
  "viewports",
] as const;

function buildOverlayBootstrapUrl() {
  const currentUrl = new URL(window.location.href);
  currentUrl.searchParams.set("overlay", "1");
  currentUrl.searchParams.set("debug", isDebugEnabled() ? "1" : "0");

  for (const key of CAPTURE_PAYLOAD_URL_KEYS) {
    currentUrl.searchParams.delete(key);
  }

  try {
    const raw = window.localStorage.getItem("luminashot:settings");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.color && typeof parsed.color === "string") {
        currentUrl.searchParams.set("color", parsed.color.trim());
      }
    }
  } catch {}

  return currentUrl.toString();
}

async function pause(ms: number) {
  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function waitForOverlayWindowCreation(overlayWindow: WebviewWindow) {
  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      reject(
        new Error(
          t("A janela de overlay nao respondeu a tempo. Verifique as permissoes de janela do Tauri."),
        ),
      );
    }, OVERLAY_CREATE_TIMEOUT_MS);

    void overlayWindow.once("tauri://created", () => {
      window.clearTimeout(timeout);
      resolve();
    });

    void overlayWindow.once("tauri://error", (event) => {
      window.clearTimeout(timeout);
      reject(new Error(String(event.payload)));
    });
  });
}

async function listOverlayWindows(): Promise<WebviewWindow[]> {
  if (!hasTauriRuntime()) {
    return [];
  }

  const result: WebviewWindow[] = [];
  const single = await WebviewWindow.getByLabel(CAPTURE_OVERLAY_LABEL);
  if (single) {
    result.push(single);
  }

  try {
    const all = await WebviewWindow.getAll();
    for (const win of all) {
      if (win.label.startsWith(CAPTURE_OVERLAY_PER_MONITOR_PREFIX)) {
        result.push(win);
      }
    }
  } catch (error) {
    logToTerminal("overlay", "failed to enumerate windows", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return result;
}

async function waitForOverlayDestruction(labels: string[]) {
  if (labels.length === 0) {
    return;
  }

  const expected = new Set(labels);
  const deadline = Date.now() + OVERLAY_DESTROY_WAIT_MS;

  // close() resolves as soon as the close request is dispatched, but the window
  // is actually destroyed on the native event loop. Poll until the labels leave the
  // registry so a fast recapture cannot see a dying window in getAll()/
  // getByLabel() and try to reuse it (or collide on the same label).
  while (Date.now() < deadline) {
    let aliveLabels: Set<string>;
    try {
      const all = await WebviewWindow.getAll();
      aliveLabels = new Set(all.map((win) => win.label));
    } catch (error) {
      logToTerminal("overlay", "destruction wait enumeration failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    const stillAlive = [...expected].filter((label) => aliveLabels.has(label));
    if (stillAlive.length === 0) {
      return;
    }

    await pause(OVERLAY_DESTROY_POLL_MS);
  }

  logToTerminal("overlay", "overlay destruction wait timed out", { labels });
}

function cancelOverlayRewarm() {
  if (overlayRewarmTimer !== null) {
    window.clearTimeout(overlayRewarmTimer);
    overlayRewarmTimer = null;
  }
}

function scheduleOverlayRewarm() {
  if (overlayRewarmTimer !== null) {
    window.clearTimeout(overlayRewarmTimer);
  }

  // Delayed so a session that just ended actually frees the webview memory for
  // a while; if the user captures again soon the window is already warm again.
  overlayRewarmTimer = window.setTimeout(() => {
    overlayRewarmTimer = null;
    void warmCaptureOverlay().catch((error) => {
      logToTerminal("overlay", "overlay re-warm failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, OVERLAY_REWARM_DELAY_MS);
}

export async function hideCaptureOverlay() {
  if (!hasTauriRuntime()) {
    return;
  }

  perMonitorOpening?.abort();
  isOverlayCurrentlyVisible = false;

  const linux = detectLinuxPlatform();
  if (linux) {
    try {
      logToTerminal("overlay", "invoking linux_hide_all_overlays natively");
      await invoke("linux_hide_all_overlays");
      return;
    } catch (error) {
      logToTerminal("overlay", "linux_hide_all_overlays failed, falling back to window API", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const windows = await listOverlayWindows();

  // Hide overlays in parallel — they don't depend on each other. Hiding (not
  // closing) keeps the webviews alive so a recapture can reuse them instantly.
  await Promise.all(
    windows.map(async (overlayWindow) => {
      if (linux) {
        // Exit fullscreen before hide so Wayland releases keyboard/pointer grabs
        // (required to keep the main window's minimize button responsive).
        await runWindowCommand(`unfullscreen-${overlayWindow.label}`, () =>
          overlayWindow.setFullscreen(false),
        );
      }
      await runWindowCommand(`hide-${overlayWindow.label}`, () =>
        overlayWindow.hide(),
      );
    }),
  );
}

export async function closeCaptureOverlay() {
  if (!hasTauriRuntime()) {
    return;
  }

  perMonitorOpening?.abort();
  isOverlayCurrentlyVisible = false;

  // On Windows, destroying the overlay window kills the WebView2 process and forces
  // a cold 2-second recreation. Hiding preserves the warm, lightweight window for instant recaptures.
  if (detectWindowsPlatform()) {
    await hideCaptureOverlay();
    return;
  }

  const linux = detectLinuxPlatform();
  if (linux) {
    try {
      logToTerminal("overlay", "invoking linux_hide_all_overlays before close");
      await invoke("linux_hide_all_overlays");
    } catch (error) {
      logToTerminal("overlay", "linux_hide_all_overlays failed before close", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const windows = await listOverlayWindows();

  if (windows.length > 0) {
    await Promise.all(
      windows.map(async (overlayWindow) => {
        if (linux) {
          // Exit fullscreen before close so Wayland releases keyboard/pointer grabs
          // (required to keep the main window's minimize button responsive).
          await runWindowCommand(`unfullscreen-${overlayWindow.label}`, () =>
            overlayWindow.setFullscreen(false),
          );
        }
        // Close (not just hide) so WebKitGTK terminates the WebKitWebProcess
        // and frees the memory associated with the overlay webview.
        await runWindowCommand(`close-${overlayWindow.label}`, () =>
          overlayWindow.close(),
        );
      }),
    );

    await waitForOverlayDestruction(windows.map((win) => win.label));
  }

  // Session ended — park a warm window for the next capture.
  scheduleOverlayRewarm();
}

/**
 * Pre-creates the per-monitor overlay webviews (hidden) so a capture does not
 * pay webview startup cost on the hot path. Windows are left hidden until
 * they have the current monitor geometry and the screenshot.
 * The capture itself is delivered via the overlay-open event once the
 * screenshot is ready, so no capture data is baked into the warm URL.
 */
async function warmPerMonitorOverlays(monitors: NativeMonitorInfo[]) {
  const existing = await enumeratePerMonitorOverlays();

  await Promise.all(
    monitors.map(async (monitor) => {
      const label = monitorLabel(monitor);
      if (existing.has(label)) {
        return;
      }

      logToTerminal("overlay", "warming per-monitor overlay", { label });
      let bootstrapped!: () => void;
      const signal = new Promise<void>((resolve) => { bootstrapped = resolve; });
      const unlisten = await listen<{ sourceLabel: string }>(
        CAPTURE_OVERLAY_BOOTSTRAPPED_EVENT,
        (event) => { if (event.payload?.sourceLabel === label) bootstrapped(); },
      );
      let overlayWindow: WebviewWindow | undefined;
      try {
        overlayWindow = createMonitorOverlay(monitor, buildOverlayBootstrapUrl());
        await waitForOverlayWindowCreation(overlayWindow);
        if (!(await waitForOverlaySignal(signal, OVERLAY_CREATE_TIMEOUT_MS))) {
          throw new Error(t("A overlay nao terminou de inicializar."));
        }
      } catch (error) {
        if (overlayWindow) {
          await runWindowCommand(`close-failed-warmup-${label}`, () => overlayWindow!.close());
          await waitForOverlayDestruction([label]);
        }
        logToTerminal("overlay", "per-monitor overlay warmup failed", {
          error: error instanceof Error ? error.message : String(error),
          label,
        });
      } finally {
        unlisten();
      }
    }),
  );

  logToTerminal("overlay", "per-monitor overlay warmup done", {
    count: monitors.length,
  });
}

export async function warmCaptureOverlay() {
  if (!hasTauriRuntime()) {
    return;
  }

  if (overlayWarmupPromise) return await overlayWarmupPromise;

  overlayWarmupPromise = (async () => {
    const linux = detectLinuxPlatform();
    if (linux || detectWindowsPlatform()) {
      const monitors = await listOverlayMonitors();
      if (monitors.length > 0 && (linux || monitors.length > 1)) {
        await warmPerMonitorOverlays(monitors);
        return;
      }
    }
    await ensureSingleOverlayWarmed();
  })();
  try {
    await overlayWarmupPromise;
  } finally {
    overlayWarmupPromise = null;
  }
}

async function ensureSingleOverlayWarmed() {
  if (readySingleOverlay) return;

  if (overlaySingleWarmupPromise) {
    return await overlaySingleWarmupPromise;
  }

  overlaySingleWarmupPromise = warmSingleOverlay();
  try {
    await overlaySingleWarmupPromise;
  } finally {
    overlaySingleWarmupPromise = null;
  }
}

export function detectWindowsPlatform() {
  return typeof navigator !== "undefined" && /win/i.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData?.platform ?? navigator.platform ?? "",
  );
}

async function waitForOverlaySignal(signal: Promise<void>, timeoutMs: number, abort?: AbortSignal) {
  let timeout: number | undefined;
  let onAbort: (() => void) | undefined;
  try {
    if (abort?.aborted) return false;
    return await Promise.race([
      signal.then(() => true),
      new Promise<boolean>((resolve) => {
        timeout = window.setTimeout(() => resolve(false), timeoutMs);
      }),
      new Promise<boolean>((resolve) => {
        onAbort = () => resolve(false);
        abort?.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    if (timeout !== undefined) {
      window.clearTimeout(timeout);
    }
    if (onAbort) abort?.removeEventListener("abort", onAbort);
  }
}

async function warmSingleOverlay() {
  // Native creation finishes before React installs its event handlers. Wait
  // for the handler too, otherwise a capture during startup can be lost.
  let resolveBootstrapped: () => void = () => undefined;
  const bootstrapped = new Promise<void>((resolve) => {
    resolveBootstrapped = resolve;
  });
  const unlisten = await listen<{ sourceLabel: string }>(
    CAPTURE_OVERLAY_BOOTSTRAPPED_EVENT,
    (event) => {
      if (event.payload?.sourceLabel === CAPTURE_OVERLAY_LABEL) {
        resolveBootstrapped();
      }
    },
  );
  let overlayWindow: WebviewWindow | undefined;

  try {
    const existing = await WebviewWindow.getByLabel(CAPTURE_OVERLAY_LABEL);
    if (existing) {
      overlayWindow = existing;
      // Native startup can create the window before the main webview subscribes
      // to BOOTSTRAPPED. Ask for a fresh acknowledgment; existence alone does
      // not mean React is listening. A still-loading window announces itself.
      await emitTo(CAPTURE_OVERLAY_LABEL, CAPTURE_OVERLAY_BOOTSTRAP_REQUEST_EVENT);
      if (!(await waitForOverlaySignal(bootstrapped, OVERLAY_CREATE_TIMEOUT_MS))) {
        throw new Error(t("A overlay nao terminou de inicializar."));
      }
      await rememberReadySingleOverlay(existing);
      return;
    }
    logToTerminal("overlay", "warming single overlay");
    overlayWindow = new WebviewWindow(CAPTURE_OVERLAY_LABEL, {
      alwaysOnTop: true,
      backgroundColor: OVERLAY_BACKGROUND_COLOR,
      decorations: false,
      focus: false,
      fullscreen: false,
      resizable: false,
      shadow: false,
      skipTaskbar: true,
      title: "LuminaShot Overlay",
      transparent: false,
      url: buildOverlayBootstrapUrl(),
      visible: false,
    });
    await waitForOverlayWindowCreation(overlayWindow);
    if (!(await waitForOverlaySignal(bootstrapped, OVERLAY_CREATE_TIMEOUT_MS))) {
      throw new Error(t("A overlay nao terminou de inicializar."));
    }
    await rememberReadySingleOverlay(overlayWindow);
    logToTerminal("overlay", "single overlay warmup done");
  } catch (error) {
    // Never leave an uninitialized window available for the next capture.
    if (overlayWindow) {
      await runWindowCommand("close-failed-warmup", () => overlayWindow!.close());
      await waitForOverlayDestruction([CAPTURE_OVERLAY_LABEL]);
    }
    logToTerminal("overlay", "single overlay warmup failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    unlisten();
  }
}

async function rememberReadySingleOverlay(overlayWindow: WebviewWindow) {
  if (readySingleOverlay === overlayWindow) return;
  await overlayWindow.once("tauri://destroyed", () => {
    if (readySingleOverlay === overlayWindow) readySingleOverlay = null;
    transitionsDisabledWindows.delete(overlayWindow.label);
  });
  readySingleOverlay = overlayWindow;
}

function monitorLabel(monitor: NativeMonitorInfo) {
  return `${CAPTURE_OVERLAY_PER_MONITOR_PREFIX}${monitor.id}`;
}

function showLinuxOverlay(label: string, monitor: NativeMonitorInfo) {
  return invoke("linux_fullscreen_window_on_monitor", {
    windowLabel: label,
    monitorX: monitor.x,
    monitorY: monitor.y,
    monitorWidth: monitor.width,
    monitorHeight: monitor.height,
  });
}

function positionWindowsOverlay(windowLabel: string, bounds: Region) {
  const { x, y, width, height } = bounds;
  return invoke("position_capture_overlay", { windowLabel, x, y, width, height });
}

function createMonitorOverlay(monitor: NativeMonitorInfo, url: string) {
  const scale = detectWindowsPlatform() ? (monitor.scaleFactor || 1) : 1;
  return new WebviewWindow(monitorLabel(monitor), {
    alwaysOnTop: true,
    backgroundColor: OVERLAY_BACKGROUND_COLOR,
    decorations: false,
    focus: false,
    fullscreen: false,
    resizable: false,
    shadow: false,
    skipTaskbar: true,
    title: "LuminaShot Overlay",
    transparent: false,
    url,
    visible: false,
    height: monitor.height / scale,
    width: monitor.width / scale,
    ...(detectLinuxPlatform() ? { x: monitor.x, y: monitor.y } : {}),
  });
}

interface OverlayMonitor {
  monitor: NativeMonitorInfo;
  viewport: Region;
}

interface AcquiredOverlay extends OverlayMonitor {
  label: string;
  reused: boolean;
  window: WebviewWindow;
}

async function enumeratePerMonitorOverlays(): Promise<Map<string, WebviewWindow>> {
  const overlays = new Map<string, WebviewWindow>();
  try {
    const allWindows = await WebviewWindow.getAll();
    for (const win of allWindows) {
      if (win.label.startsWith(CAPTURE_OVERLAY_PER_MONITOR_PREFIX)) {
        overlays.set(win.label, win);
      }
    }
  } catch (error) {
    logToTerminal("overlay", "failed to enumerate per-monitor overlays", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return overlays;
}

async function acquirePerMonitorOverlays(
  monitors: OverlayMonitor[],
  payload: CaptureOverlayOpenPayload,
): Promise<AcquiredOverlay[]> {
  const existing = await enumeratePerMonitorOverlays();
  const labels = new Set(monitors.map(({ monitor }) => monitorLabel(monitor)));

  // Create missing overlays in parallel; reuse existing ones in place.
  const results = await Promise.allSettled(
    monitors.map(async (target) => {
      const { monitor, viewport } = target;
      const label = monitorLabel(monitor);
      const reused = existing.get(label);

      if (reused) {
        logToTerminal("overlay", "reusing per-monitor overlay", { label });
        return { ...target, label, reused: true, window: reused };
      }

      logToTerminal("overlay", "creating per-monitor overlay", { label, monitor });
      const overlayWindow = createMonitorOverlay(monitor, buildOverlayUrl({ ...payload, viewport }));
      try {
        await waitForOverlayWindowCreation(overlayWindow);
      } catch (error) {
        await runWindowCommand(`close-failed-${label}`, () => overlayWindow.close());
        await waitForOverlayDestruction([label]);
        throw error;
      }
      return { ...target, label, reused: false, window: overlayWindow };
    }),
  );

  // Drop overlays from monitors that no longer exist (display unplugged etc.).
  for (const [label, win] of existing) {
    if (!labels.has(label)) {
      logToTerminal("overlay", "closing stale per-monitor overlay", { label });
      await runWindowCommand(`close-stale-${label}`, () => win.close());
    }
  }

  return results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}

async function openPerMonitorOverlays(payload: CaptureOverlayOpenPayload, monitors: OverlayMonitor[]) {
  const session = { ...payload, viewports: monitors.map(({ viewport }) => viewport) };
  const opening = new AbortController();
  perMonitorOpening = opening;
  const { signal } = opening;
  const startedAt = performance.now();
  const markReady = new Map<string, () => void>();
  const readiness = new Map(monitors.map(({ monitor }) => {
    const label = monitorLabel(monitor);
    return [label, new Promise<void>((resolve) => markReady.set(label, resolve))] as const;
  }));
  let unlistenReady: (() => void) | undefined;
  const linux = detectLinuxPlatform();
  try {
    // A cold window can finish loading its URL during native creation.
    unlistenReady = await listen<{ captureId: string; sourceLabel: string }>(
      CAPTURE_OVERLAY_READY_EVENT,
      ({ payload: ready }) => {
        if (ready?.captureId === payload.capture.id) markReady.get(ready.sourceLabel)?.();
      },
    );
    const acquired = await acquirePerMonitorOverlays(monitors, session);
    if (signal.aborted) return false;
    // Prefer the primary when all overlays are ready together. Give focus to
    // the first one that opens if another monitor is still loading its image.
    acquired.sort((a, b) => Number(b.monitor.isPrimary) - Number(a.monitor.isPrimary));
    let firstShown = false;
    const shown = await Promise.allSettled(acquired.map(async ({ label, viewport, reused, monitor, window }) => {
      const delivered = reused
        ? emitTo(label, CAPTURE_OVERLAY_OPEN_EVENT, { ...session, viewport })
        : Promise.resolve();
      const prepared = linux
        ? watchOverlayPointerNative(label).catch(() => undefined)
        : positionWindowsOverlay(label, monitor).then(() => runWindowCommand(
          `disable-overlay-transitions-${label}`,
          () => invoke("disable_capture_window_transitions", { windowLabel: label }),
        ));
      const [ready] = await Promise.all([
        waitForOverlaySignal(readiness.get(label)!, OVERLAY_CREATE_TIMEOUT_MS, signal),
        delivered,
        prepared,
      ]);
      if (signal.aborted) return;
      if (!ready) throw new Error(t("A captura nao carregou em todos os monitores."));

      await (linux ? showLinuxOverlay(label, monitor) : window.show());
      if (signal.aborted) {
        await runWindowCommand(`hide-cancelled-${label}`, () => linux
          ? invoke("linux_unfullscreen_and_hide_window", { windowLabel: label })
          : window.hide());
        return;
      }
      isOverlayCurrentlyVisible = true;
      logToTerminal("overlay", "monitor overlay shown", {
        captureId: payload.capture.id, label, elapsedMs: Math.round(performance.now() - startedAt),
      });
      if (!firstShown) {
        firstShown = true;
        await runWindowCommand(`focus-${label}`, () => window.setFocus());
      }
    }));
    if (signal.aborted) return false;
    const showFailure = shown.find((result) => result.status === "rejected");
    if (showFailure) throw showFailure.reason;
    return true;
  } catch (error) {
    if (signal.aborted) return false;
    await hideCaptureOverlay();
    throw error;
  } finally {
    opening.abort();
    if (perMonitorOpening === opening) perMonitorOpening = null;
    unlistenReady?.();
  }
}

async function openSingleOverlay(payload: CaptureOverlayOpenPayload) {
  // A click can arrive while startup warmup is still creating the webview.
  // Share that work instead of racing another creation with the same label.
  if (overlaySingleWarmupPromise) {
    await overlaySingleWarmupPromise;
  }

  const capture = payload.capture;
  const startedAt = performance.now();
  const stopReadyWait = new AbortController();

  let resolveReady: () => void = () => undefined;
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  let unlistenReady: (() => void) | undefined;

  try {
    unlistenReady = await listen<{ captureId: string; sourceLabel: string }>(
      CAPTURE_OVERLAY_READY_EVENT,
      (event) => {
        if (
          !event.payload ||
          event.payload.captureId !== payload.capture.id ||
          event.payload.sourceLabel !== CAPTURE_OVERLAY_LABEL
        ) {
          return;
        }
        resolveReady();
      },
    );
  } catch (error) {
    logToTerminal("overlay", "failed to register single overlay-ready listener", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  try {
    let overlayWindow = readySingleOverlay ?? await WebviewWindow.getByLabel(CAPTURE_OVERLAY_LABEL);
    const reused = Boolean(overlayWindow);

    if (!overlayWindow) {
      logToTerminal("overlay", "creating overlay window", { captureId: capture.id });
      overlayWindow = new WebviewWindow(CAPTURE_OVERLAY_LABEL, {
        alwaysOnTop: true,
        backgroundColor: OVERLAY_BACKGROUND_COLOR,
        decorations: false,
        focus: false,
        fullscreen: false,
        height: capture.height,
        resizable: false,
        shadow: false,
        skipTaskbar: true,
        title: "LuminaShot Overlay",
        transparent: false,
        url: buildOverlayUrl(payload),
        visible: false,
        width: capture.width,
        x: capture.virtualX,
        y: capture.virtualY,
      });
      await waitForOverlayWindowCreation(overlayWindow);
    }

    const targetWindow = overlayWindow;
    // Positioning and image decoding are independent. Start loading the new
    // screenshot immediately while the native window applies its bounds.
    const positioned = detectWindowsPlatform()
      ? positionWindowsOverlay(targetWindow.label, {
        x: capture.virtualX, y: capture.virtualY, width: capture.width, height: capture.height,
      })
      : (async () => {
        await targetWindow.setPosition(new PhysicalPosition(capture.virtualX, capture.virtualY));
        await targetWindow.setSize(new PhysicalSize(capture.width, capture.height));
      })();
    const delivered = reused
      ? emitTo(CAPTURE_OVERLAY_LABEL, CAPTURE_OVERLAY_OPEN_EVENT, payload)
      : Promise.resolve();

    // The cold window reads its capture from the URL; a warm one receives it
    // via the event. Both report READY immediately after the image decodes.
    const [ready] = await Promise.all([
      waitForOverlaySignal(readyPromise, OVERLAY_READY_TIMEOUT_MS, stopReadyWait.signal),
      positioned, delivered,
    ]);

    if (ready) await rememberReadySingleOverlay(targetWindow);
    else readySingleOverlay = null;

    if (detectWindowsPlatform() && !transitionsDisabledWindows.has(targetWindow.label)) {
      // tauri://created may precede the manager's window registration. Apply
      // this after bootstrap/READY, and keep it best-effort on remote sessions.
      await runWindowCommand("disable-overlay-transitions", () =>
        invoke("disable_capture_window_transitions", { windowLabel: targetWindow.label }));
      transitionsDisabledWindows.add(targetWindow.label);
    }

    isOverlayCurrentlyVisible = true;
    await runWindowCommand("show-overlay", () => targetWindow.show());
    await runWindowCommand("focus-overlay", () => targetWindow.setFocus());
    logToTerminal("overlay", "overlay window shown and focused", {
      elapsedMs: Math.round(performance.now() - startedAt),
      ready,
      reused,
    });
  } catch (error) {
    readySingleOverlay = null;
    throw error;
  } finally {
    stopReadyWait.abort();
    unlistenReady?.();
  }
}

export async function openCaptureOverlay(
  capture: CaptureAsset,
  settings: EditorSettings,
  preferredTool: AnnotationTool,
  recordingIntent = false,
) {
  if (!hasTauriRuntime()) {
    throw new Error(t("A overlay nativa so funciona dentro do Tauri."));
  }

  // A capture is starting — drop any parked re-warm so it cannot race the
  // window creation below (both would use the same overlay label).
  cancelOverlayRewarm();

  const payload: CaptureOverlayOpenPayload = {
    capture,
    color: settings.color,
    fileNamePrefix: settings.fileNamePrefix,
    preferredTool,
    recordingAudio: settings.recordingAudio,
    recordingQuality: settings.recordingQuality,
    recordingFps: settings.recordingFps,
    recordingCountdownSeconds: normalizeRecordingCountdownSeconds(settings.recordingCountdownSeconds),
    recordingIntent,
    strokeWidth: settings.strokeWidth,
  };

  const linux = detectLinuxPlatform();
  if (linux || detectWindowsPlatform()) {
    const monitors = await invoke<OverlayMonitor[]>("list_capture_overlay_monitors", {
      x: capture.virtualX,
      y: capture.virtualY,
      width: capture.width,
      height: capture.height,
    });
    await overlayWarmupPromise;
    if (linux ? monitors.length > 0 : monitors.length > 1) {
      return await openPerMonitorOverlays(payload, monitors);
    }
  }

  await ensureSingleOverlayWarmed();
  await openSingleOverlay(payload);
  return true;
}

/**
 * Hides any overlay session still on screen before a new system capture.
 * Without this, pressing the capture shortcut while an overlay is open makes
 * the portal photograph the overlay itself — the previous frozen screenshot
 * ends up inside the new capture.
 */
export async function dismissCaptureOverlayForRecapture() {
  if (!hasTauriRuntime() || !isOverlayCurrentlyVisible) {
    return;
  }

  const windows = await listOverlayWindows();
  let anyVisible = false;

  for (const overlayWindow of windows) {
    try {
      if (await overlayWindow.isVisible()) {
        anyVisible = true;
        break;
      }
    } catch {
      // Treat unreadable windows as hidden; worst case the close below is a no-op.
    }
  }

  if (!anyVisible) {
    isOverlayCurrentlyVisible = false;
    return;
  }

  logToTerminal("overlay", "dismissing previous overlay session before recapture");
  isOverlayCurrentlyVisible = false;
  await broadcastOverlayClose();
  // Hide (not close) so the webviews stay alive and the next capture reuses
  // them instantly instead of paying webview startup cost again.
  await hideCaptureOverlay();
  // Give the compositor time to actually unmap the fullscreen surfaces before
  // the portal takes the screenshot.
  if (detectWindowsPlatform()) {
    await invoke("wait_for_capture_compositor");
  } else {
    await pause(OVERLAY_DISMISS_UNMAP_MS);
  }
}

export async function broadcastOverlayClose() {
  if (!hasTauriRuntime()) {
    return;
  }

  try {
    await emit(CAPTURE_OVERLAY_CLOSE_EVENT, { ts: Date.now() });
  } catch (error) {
    logToTerminal("overlay", "broadcast overlay close failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
