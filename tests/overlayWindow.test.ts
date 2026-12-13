import { afterEach, beforeEach, expect, mock, test } from "bun:test";

type Handler = (event: { payload: any }) => void;
const handlers = new Map<string, Map<Handler, string | undefined>>();
const windows = new Map<string, FakeWindow>();
const created: FakeWindow[] = [];
const deliveredCaptures: string[] = [];
const timers = new Set<ReturnType<typeof setTimeout>>();
let autoBootstrap = true;
let failCreation = false;
let failDelivery = false;
let failPosition = false;
let failedShowLabel: string | null = null;
let sendReady = true;
let nativeMonitors: unknown[] = [];
let nativeOverlayMonitors: unknown[] = [];
let readyTimeouts = 0;
let positionGate: Promise<void> | null = null;
const nativeCommands: string[] = [];
const nativePositions: Record<string, number | string>[] = [];
const openPayloads: Array<{ label: string; viewport: unknown }> = [];
const linuxFullscreen: Array<Record<string, string | number>> = [];
let bootstrapProbes = 0;
let windowLookups = 0;

function dispatch(event: string, payload: unknown, label?: string) {
  for (const [handler, target] of handlers.get(event) ?? []) {
    // Tauri's default Any listener receives targeted events as well.
    if (label === undefined || target === undefined || target === label) {
      handler({ payload });
    }
  }
}

class FakeWindow {
  destroyedHandlers = new Set<Handler>();
  visible = false;
  focused = false;
  bootstrapped = false;
  position: unknown;
  size: unknown;
  constructor(public label: string, public options: Record<string, any>) {
    if (windows.has(label)) throw new Error(`Duplicate window: ${label}`);
    windows.set(label, this);
    created.push(this);
  }
  static async getByLabel(label: string) { windowLookups += 1; return windows.get(label) ?? null; }
  static async getAll() { return [...windows.values()]; }
  async once(event: string, handler: Handler) {
    if (event === "tauri://destroyed") {
      this.destroyedHandlers.add(handler);
      return () => { this.destroyedHandlers.delete(handler); };
    }
    queueMicrotask(() => {
      if (failCreation) {
        if (event === "tauri://error") handler({ payload: "creation failed" });
        return;
      }
      if (event !== "tauri://created") return;
      handler({ payload: null });
      if (autoBootstrap) bootstrap(this);
      // URL-based cold starts may finish loading before show() is called.
      const captureId = new URL(this.options.url).searchParams.get("captureId");
      if (captureId) ready(captureId, this.label);
    });
    return () => {};
  }
  async show() {
    if (this.label === failedShowLabel) throw new Error("monitor unavailable");
    this.visible = true;
  }
  async hide() { this.visible = false; }
  async close() {
    windows.delete(this.label);
    for (const handler of this.destroyedHandlers) handler({ payload: null });
    this.destroyedHandlers.clear();
  }
  async isVisible() { return this.visible; }
  async setFocus() { this.focused = true; }
  async setPosition(position: unknown) { await positionGate; this.position = position; }
  async setSize(size: unknown) { this.size = size; }
}

mock.module("@tauri-apps/api/core", () => ({ invoke: async (command: string, args: any) => {
  nativeCommands.push(command);
  if (command === "position_capture_overlay") {
    if (failPosition) throw new Error("invalid overlay bounds");
    nativePositions.push(args);
    await positionGate;
    const win = windows.get(args.windowLabel)!;
    win.position = { x: args.x, y: args.y };
    win.size = { width: args.width, height: args.height };
    return;
  }
  if (command === "linux_fullscreen_window_on_monitor") {
    linuxFullscreen.push(args);
    await windows.get(args.windowLabel)!.show();
  }
  if (command === "linux_hide_all_overlays") {
    for (const win of windows.values()) await win.hide();
  }
  if (command === "list_capture_overlay_monitors") return nativeOverlayMonitors;
  return nativeMonitors;
} }));
mock.module("@tauri-apps/api/event", () => ({
  listen: async (event: string, handler: Handler, options?: { target?: { label?: string } }) => {
    if (!handlers.has(event)) handlers.set(event, new Map());
    handlers.get(event)!.set(handler, options?.target?.label);
    return () => { handlers.get(event)?.delete(handler); };
  },
  emit: async (event: string, payload: unknown) => dispatch(event, payload),
  emitTo: async (label: string, event: string, payload: any) => {
    if (event === "luminashot://overlay-bootstrap-request") {
      bootstrapProbes += 1;
      const win = windows.get(label);
      if (win?.bootstrapped) bootstrap(win);
    }
    if (event === "luminashot://overlay-open") {
      if (failDelivery) throw new Error("delivery failed");
      if (!windows.get(label)?.bootstrapped) throw new Error("Overlay is not listening yet");
      deliveredCaptures.push(payload.capture.id);
      openPayloads.push({ label, viewport: payload.viewport });
      dispatch(event, payload, label);
      if (sendReady) ready(payload.capture.id, label);
    }
  },
}));
mock.module("@tauri-apps/api/window", () => ({
  PhysicalPosition: class { constructor(public x: number, public y: number) {} },
  PhysicalSize: class { constructor(public width: number, public height: number) {} },
}));
mock.module("@tauri-apps/api/webviewWindow", () => ({ WebviewWindow: FakeWindow }));
mock.module("../src/lib/debugLog", () => ({ isDebugEnabled: () => false, logToTerminal: () => {} }));
mock.module("../src/lib/nativeCapture", () => ({ watchOverlayPointerNative: async () => {} }));

Object.assign(globalThis, {
  window: {
    __TAURI_INTERNALS__: {},
    location: { href: "http://localhost:1420/" },
    setTimeout: (handler: () => void, delay: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (delay === 600) readyTimeouts += 1;
        handler();
      }, delay);
      timers.add(timer);
      return timer;
    },
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => {
      timers.delete(timer);
      clearTimeout(timer);
    },
  },
});
Object.defineProperty(globalThis, "navigator", { value: { platform: "Win32" }, configurable: true });

const overlay = await import("../src/lib/overlayWindow");
const asset = {
  id: "capture-1", createdAt: "2026-09-05", dataUrl: "http://asset.localhost/screen.bmp",
  filePath: "C:/Temp/screen.bmp", width: 5120, height: 1600, virtualX: -2560, virtualY: 0,
  mode: "full-screen", name: "capture", source: "native-desktop",
} as const;
const settings = { fileNamePrefix: "capture", color: "#ff0000", strokeWidth: 3 } as any;

function bootstrap(win: FakeWindow) {
  win.bootstrapped = true;
  dispatch(overlay.CAPTURE_OVERLAY_BOOTSTRAPPED_EVENT, { sourceLabel: win.label });
}
function ready(captureId: string, sourceLabel = overlay.CAPTURE_OVERLAY_LABEL) {
  dispatch(overlay.CAPTURE_OVERLAY_READY_EVENT, { captureId, sourceLabel });
}
async function flushMicrotasks() {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

beforeEach(async () => {
  for (const win of [...windows.values()]) await win.close();
  windows.clear(); created.length = 0; deliveredCaptures.length = 0; handlers.clear();
  autoBootstrap = true; failCreation = false; failDelivery = false; sendReady = true;
  failPosition = false; failedShowLabel = null; nativePositions.length = 0;
  nativeMonitors = []; nativeOverlayMonitors = []; readyTimeouts = 0;
  openPayloads.length = 0; linuxFullscreen.length = 0;
  positionGate = null; nativeCommands.length = 0;
  bootstrapProbes = 0; windowLookups = 0;
});
afterEach(() => {
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
});

test("Windows warmup creates one hidden, unfocused window and waits for its listener", async () => {
  autoBootstrap = false;
  let finished = false;
  const warmup = Promise.all([overlay.warmCaptureOverlay(), overlay.warmCaptureOverlay()])
    .then(() => { finished = true; });
  await flushMicrotasks();
  expect(created).toHaveLength(1);
  expect(created[0].options.visible).toBe(false);
  expect(created[0].options.focus).toBe(false);
  expect(new URL(created[0].options.url).searchParams.has("captureId")).toBe(false);
  dispatch(overlay.CAPTURE_OVERLAY_BOOTSTRAPPED_EVENT, { sourceLabel: "another-window" });
  await flushMicrotasks();
  expect(finished).toBe(false);
  bootstrap(created[0]);
  await warmup;
  expect(created[0].visible).toBe(false);
  expect(timers.size).toBe(0);
});

test("a capture during warmup is delivered once after the listener is ready", async () => {
  autoBootstrap = false;
  const warming = overlay.warmCaptureOverlay();
  const opening = overlay.openCaptureOverlay(asset, settings, "rectangle");
  await flushMicrotasks();
  expect(created).toHaveLength(1);
  expect(deliveredCaptures).toHaveLength(0);
  bootstrap(created[0]);
  await Promise.all([warming, opening]);
  expect(deliveredCaptures).toEqual([asset.id]);
  expect(created[0].visible).toBe(true);
  expect(created[0].size).toMatchObject({ width: 5120, height: 1600 });
  expect(created[0].position).toMatchObject({ x: -2560, y: 0 });
  expect(timers.size).toBe(0);
});

test("native startup window waits for React before delivering the first capture", async () => {
  const native = new FakeWindow(overlay.CAPTURE_OVERLAY_LABEL, {
    url: "http://localhost:1420/?overlay=1", visible: false,
  });
  const opening = overlay.openCaptureOverlay(asset, settings, "rectangle");
  await flushMicrotasks();
  expect(deliveredCaptures).toHaveLength(0);
  expect(native.visible).toBe(false);
  bootstrap(native);
  await opening;
  expect(created).toHaveLength(1);
  expect(deliveredCaptures).toEqual([asset.id]);
  expect(native.visible).toBe(true);
});

test("a native window whose startup signal was missed answers a fresh bootstrap probe", async () => {
  const native = new FakeWindow(overlay.CAPTURE_OVERLAY_LABEL, {
    url: "http://localhost:1420/?overlay=1", visible: false,
  });
  bootstrap(native); // No main listener exists yet.
  await overlay.openCaptureOverlay(asset, settings, "rectangle");
  expect(created).toHaveLength(1);
  expect(deliveredCaptures).toEqual([asset.id]);
  expect(readyTimeouts).toBe(0);
  expect(timers.size).toBe(0);
});

test("Windows sends one physical desktop rectangle, including negative vertical coordinates", async () => {
  await overlay.openCaptureOverlay({
    ...asset, virtualX: -3840, virtualY: -480, width: 6400, height: 2640,
  }, settings, "rectangle");
  expect(nativePositions).toEqual([{
    windowLabel: overlay.CAPTURE_OVERLAY_LABEL, x: -3840, y: -480, width: 6400, height: 2640,
  }]);
  expect(created[0].visible).toBe(true);
});

test("an invalid native desktop rectangle is never displayed as a compressed screenshot", async () => {
  failPosition = true;
  await expect(overlay.openCaptureOverlay(asset, settings, "rectangle"))
    .rejects.toThrow("invalid overlay bounds");
  expect(created[0].visible).toBe(false);
  expect(handlers.get(overlay.CAPTURE_OVERLAY_READY_EVENT)?.size).toBe(0);
  await flushMicrotasks();
  expect(timers.size).toBe(0);
});

test("consecutive captures reuse the warm window without waiting for the timeout", async () => {
  const inactiveMonitor = mock(() => {});
  await overlay.listenForCaptureOverlayOpen("capture-overlay-mon-inactive", inactiveMonitor);
  await overlay.warmCaptureOverlay();
  await overlay.openCaptureOverlay(asset, settings, "rectangle");
  await overlay.hideCaptureOverlay();
  expect(created[0].visible).toBe(false);
  await overlay.openCaptureOverlay({ ...asset, id: "capture-2" }, settings, "rectangle");
  expect(created).toHaveLength(1);
  expect(deliveredCaptures).toEqual(["capture-1", "capture-2"]);
  expect(inactiveMonitor).not.toHaveBeenCalled();
  expect(created[0].visible).toBe(true);
  expect(timers.size).toBe(0);
  expect(handlers.get(overlay.CAPTURE_OVERLAY_READY_EVENT)?.size).toBe(0);
});

test("repeated Windows captures skip bootstrap probes and window discovery after startup", async () => {
  const native = new FakeWindow(overlay.CAPTURE_OVERLAY_LABEL, {
    url: "http://localhost:1420/?overlay=1", visible: false,
  });
  bootstrap(native);
  await overlay.warmCaptureOverlay();
  expect(bootstrapProbes).toBe(1);
  const lookupsAfterStartup = windowLookups;
  for (let i = 0; i < 12; i += 1) {
    await overlay.openCaptureOverlay({ ...asset, id: `repeated-${i}` }, settings, "rectangle");
  }
  expect(bootstrapProbes).toBe(1);
  expect(windowLookups).toBe(lookupsAfterStartup);
  expect(deliveredCaptures).toHaveLength(12);
  expect(created).toHaveLength(1);
});

test("destroying a cached overlay clears its readiness and creates a healthy replacement", async () => {
  await overlay.warmCaptureOverlay();
  await created[0].close();
  await overlay.openCaptureOverlay(asset, settings, "rectangle");
  expect(created).toHaveLength(2);
  expect(created[1].visible).toBe(true);
  expect(deliveredCaptures).toEqual([asset.id]);
});

test("image delivery overlaps window positioning but showing waits for both", async () => {
  await overlay.warmCaptureOverlay();
  let releasePosition!: () => void;
  positionGate = new Promise<void>((resolve) => { releasePosition = resolve; });
  const opening = overlay.openCaptureOverlay(asset, settings, "rectangle");
  await flushMicrotasks();
  expect(deliveredCaptures).toEqual([asset.id]);
  expect(created[0].visible).toBe(false);
  releasePosition();
  await opening;
  expect(created[0].position).toMatchObject({ x: -2560, y: 0 });
  expect(created[0].visible).toBe(true);
  expect(timers.size).toBe(0);
});

test("Windows recapture waits for the compositor without a throttled JS delay", async () => {
  await overlay.warmCaptureOverlay();
  await overlay.openCaptureOverlay(asset, settings, "rectangle");
  await overlay.dismissCaptureOverlayForRecapture();
  expect(created[0].visible).toBe(false);
  expect(nativeCommands).toContain("wait_for_capture_compositor");
  expect(timers.size).toBe(0);
  await overlay.openCaptureOverlay({ ...asset, id: "fresh-capture" }, settings, "rectangle");
  expect(created).toHaveLength(1);
  expect(deliveredCaptures).toEqual([asset.id, "fresh-capture"]);
});

test("stale and unrelated ready signals do not reveal the new capture", async () => {
  await overlay.warmCaptureOverlay();
  sendReady = false;
  const opening = overlay.openCaptureOverlay(asset, settings, "rectangle");
  await flushMicrotasks();
  ready("old-capture");
  ready(asset.id, "another-window");
  await flushMicrotasks();
  expect(created[0].visible).toBe(false);
  ready(asset.id);
  await opening;
  expect(created[0].visible).toBe(true);
  expect(timers.size).toBe(0);
});

test("cold start accepts a ready signal emitted during native window creation", async () => {
  await overlay.openCaptureOverlay(asset, settings, "rectangle");
  expect(created).toHaveLength(1);
  expect(created[0].visible).toBe(true);
  expect(timers.size).toBe(0);
});

test("new per-monitor windows receive the recording intent and default audio choices", async () => {
  const left = { id: 2, x: -2560, y: 0, width: 2560, height: 1600, isPrimary: false };
  const right = { ...left, id: 1, x: 0, isPrimary: true };
  nativeOverlayMonitors = [
    { monitor: left, viewport: { ...left, x: 0 } },
    { monitor: right, viewport: { ...right, x: 2560 } },
  ];
  await overlay.openCaptureOverlay(asset, { ...settings, recordingAudio: { microphone: true, systemAudio: false }, recordingCountdownSeconds: 0 }, "rectangle", true);
  expect(created).toHaveLength(2);
  for (const win of created) {
    const params = new URL(win.options.url).searchParams;
    expect(params.get("recordingIntent")).toBe("1");
    expect(params.get("recordingCountdownSeconds")).toBe("0");
    expect(params.get("recordingMicrophone")).toBe("1");
    expect(params.get("recordingSystemAudio")).toBe("0");
  }
});

test("failed warmup is removed so the capture can create a healthy window", async () => {
  failCreation = true;
  await overlay.warmCaptureOverlay();
  expect(windows.size).toBe(0);
  expect(handlers.get(overlay.CAPTURE_OVERLAY_BOOTSTRAPPED_EVENT)?.size).toBe(0);
  failCreation = false;
  await overlay.openCaptureOverlay(asset, settings, "rectangle");
  expect(created).toHaveLength(2);
  expect(created[1].visible).toBe(true);
});

test("failed delivery cleans up the ready listener and allows another capture", async () => {
  await overlay.warmCaptureOverlay();
  failDelivery = true;
  await expect(overlay.openCaptureOverlay(asset, settings, "rectangle")).rejects.toThrow("delivery failed");
  expect(handlers.get(overlay.CAPTURE_OVERLAY_READY_EVENT)?.size).toBe(0);
  failDelivery = false;
  await overlay.openCaptureOverlay(asset, settings, "rectangle");
  expect(created).toHaveLength(1);
  expect(created[0].visible).toBe(true);
});

test("a missing ready signal still releases the overlay at the safety timeout", async () => {
  await overlay.warmCaptureOverlay();
  sendReady = false;
  await overlay.openCaptureOverlay(asset, settings, "rectangle");
  expect(created[0].visible).toBe(true);
  expect(readyTimeouts).toBe(1);
  expect(handlers.get(overlay.CAPTURE_OVERLAY_READY_EVENT)?.size).toBe(0);
});

test("Windows maps mixed DPI monitors to their own physical window and image slice", async () => {
  const left = { id: 9, x: -2560, y: 245, width: 2560, height: 1080, scaleFactor: 1, isPrimary: false };
  const right = { id: 1, x: 0, y: 0, width: 2560, height: 1600, scaleFactor: 1.75, isPrimary: true };
  const leftViewport = { x: 0, y: 245, width: 2560, height: 1080 };
  const rightViewport = { x: 2560, y: 0, width: 2560, height: 1600 };
  nativeMonitors = [right, left];
  nativeOverlayMonitors = [
    { monitor: right, viewport: rightViewport },
    { monitor: left, viewport: leftViewport },
  ];
  await overlay.warmCaptureOverlay();
  const received: Array<{ label: string; viewport: unknown; viewports: unknown }> = [];
  for (const { label } of created) {
    await overlay.listenForCaptureOverlayOpen(label, ({ payload }) => {
      received.push({ label, viewport: payload.viewport, viewports: payload.viewports });
    });
  }
  await overlay.openCaptureOverlay(asset, settings, "rectangle");
  expect(created.map((win) => win.label)).toEqual(["capture-overlay-mon-1", "capture-overlay-mon-9"]);
  expect(created.every((win) => win.visible)).toBe(true);
  expect(created[0].focused).toBe(true);
  expect(nativePositions).toEqual([
    { windowLabel: "capture-overlay-mon-1", x: 0, y: 0, width: 2560, height: 1600 },
    { windowLabel: "capture-overlay-mon-9", x: -2560, y: 245, width: 2560, height: 1080 },
  ]);
  expect(received).toEqual([
    { label: "capture-overlay-mon-1", viewport: rightViewport, viewports: [rightViewport, leftViewport] },
    { label: "capture-overlay-mon-9", viewport: leftViewport, viewports: [rightViewport, leftViewport] },
  ]);
  await overlay.hideCaptureOverlay();
  expect(created.every((win) => !win.visible)).toBe(true);

  failedShowLabel = "capture-overlay-mon-9";
  await expect(overlay.openCaptureOverlay({ ...asset, id: "display-unavailable" }, settings, "rectangle"))
    .rejects.toThrow("monitor unavailable");
  expect(created.every((win) => !win.visible)).toBe(true);

  failedShowLabel = null;
  await overlay.openCaptureOverlay({ ...asset, id: "display-restored" }, settings, "rectangle");
  expect(created).toHaveLength(2);
  expect(created.every((win) => win.visible)).toBe(true);
});

test("a ready monitor shows immediately and cancelling prevents a late monitor from opening", async () => {
  const left = { id: 2, x: -2560, y: 0, width: 2560, height: 1600, isPrimary: false };
  const right = { ...left, id: 1, x: 0, isPrimary: true };
  nativeMonitors = [left, right];
  nativeOverlayMonitors = [
    { monitor: left, viewport: { ...left, x: 0 } },
    { monitor: right, viewport: { ...right, x: 2560 } },
  ];
  await overlay.warmCaptureOverlay();
  sendReady = false;
  const opening = overlay.openCaptureOverlay(asset, settings, "rectangle");
  await flushMicrotasks();

  const primary = windows.get("capture-overlay-mon-1")!;
  const secondary = windows.get("capture-overlay-mon-2")!;
  ready(asset.id, primary.label);
  await flushMicrotasks();
  expect(primary.visible).toBe(true);
  expect(primary.focused).toBe(true);
  expect(secondary.visible).toBe(false);

  const hiding = overlay.hideCaptureOverlay();
  ready(asset.id, secondary.label);
  const [opened] = await Promise.all([opening, hiding]);
  expect(opened).toBe(false);
  expect(primary.visible).toBe(false);
  expect(secondary.visible).toBe(false);
  expect(handlers.get(overlay.CAPTURE_OVERLAY_READY_EVENT)?.size).toBe(0);
  expect(timers.size).toBe(0);
});

test("Linux cold windows and reused windows follow the current monitor layout", async () => {
  if (process.env.LUMINASHOT_TEST_PLATFORM !== "linux") {
    // Platform detection is cached for the lifetime of a webview. Use another
    // process to exercise Linux without altering the production cache.
    const child = Bun.spawn([
      process.execPath, "test", import.meta.path,
      "--test-name-pattern", "Linux cold windows",
    ], {
      env: { ...process.env, LUMINASHOT_TEST_PLATFORM: "linux" },
      stdout: "pipe", stderr: "pipe",
    });
    const [exitCode, stderr] = await Promise.all([
      child.exited, new Response(child.stderr).text(),
    ]);
    if (exitCode !== 0) throw new Error(stderr);
    return;
  }
  Object.defineProperty(globalThis, "navigator", { value: { platform: "Linux" }, configurable: true });
  const left = { x: 0, y: 0, width: 1920, height: 1080, isPrimary: false };
  const right = { x: 1920, y: 112, width: 1920, height: 1080, isPrimary: true };
  nativeOverlayMonitors = [
    { monitor: { ...left, id: 0 }, viewport: left },
    { monitor: { ...right, id: 1 }, viewport: right },
  ];
  sendReady = false; // Only the initial URL decode sends READY.
  const desktop = { ...asset, width: 3840, height: 1192, virtualX: 0 };
  try {
    await overlay.openCaptureOverlay(desktop, settings, "rectangle");
    expect(created).toHaveLength(2);
    expect(created.every((win) => win.visible)).toBe(true);
    expect(created[1].focused).toBe(true);
    expect(new URL(created[0].options.url).searchParams.get("viewport")).toBe("0,0,1920,1080");
    expect(new URL(created[0].options.url).searchParams.get("viewports")).toBe("0,0,1920,1080;1920,112,1920,1080");
    expect(new URL(created[1].options.url).searchParams.get("viewport")).toBe("1920,112,1920,1080");
    expect(linuxFullscreen.map((placement) => placement.monitorX)).toEqual([1920, 0]);

    await overlay.hideCaptureOverlay();
    const newRight = { x: 1920, y: 0, width: 1920, height: 1080 };
    nativeOverlayMonitors = [
      { monitor: { ...right, ...newRight, id: 0 }, viewport: newRight },
      { monitor: { ...left, id: 1 }, viewport: { x: 0, y: 0, width: 1920, height: 1080 } },
    ];
    sendReady = true;
    await overlay.openCaptureOverlay({ ...desktop, id: "after-reorder", height: 1080 }, settings, "rectangle");
    expect(created).toHaveLength(2);
    expect(created.every((win) => win.visible)).toBe(true);
    expect(openPayloads).toEqual([
      { label: "capture-overlay-mon-0", viewport: newRight },
      { label: "capture-overlay-mon-1", viewport: { x: 0, y: 0, width: 1920, height: 1080 } },
    ]);
    expect(linuxFullscreen.slice(2).map((placement) => [placement.monitorX, placement.monitorY]))
      .toEqual([[1920, 0], [0, 0]]);
    expect(readyTimeouts).toBe(0);
    expect(timers.size).toBe(0);
    expect(handlers.get(overlay.CAPTURE_OVERLAY_READY_EVENT)?.size).toBe(0);
  } finally {
    Object.defineProperty(globalThis, "navigator", { value: { platform: "Win32" }, configurable: true });
  }
});
