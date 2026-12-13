import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { Window, type HTMLButtonElement } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { CaptureOverlayOpenPayload, RecordingAudioOptions, Region } from "../src/types/luminashot";

const browser = new Window({ width: 1280, height: 800 });
const globals = {
  window: browser,
  document: browser.document,
  navigator: { platform: "Win32", userAgent: "Windows" },
  HTMLElement: browser.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const originalGlobals = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const left = { x: 0, y: 173, width: 2560, height: 1080 };
const right = { x: 2560, y: 0, width: 2560, height: 1600 };
const viewports = [left, right];
const leftLabel = "capture-overlay-mon-65608";
const rightLabel = "capture-overlay-mon-131073";
const capture = {
  id: "workspace", createdAt: "2026-12-01", dataUrl: "http://asset.localhost/workspace.png",
  width: 5120, height: 1600, virtualX: -2560, virtualY: -173,
  mode: "full-screen", name: "workspace", source: "native-desktop",
} as const;

mock.module("../src/utils/imageCache", () => ({
  loadImageCached: async () => ({ naturalWidth: capture.width, naturalHeight: capture.height }),
}));

let root: Root | undefined;
let mount: (label: string, viewport: Region, cold?: boolean, recordingAudio?: RecordingAudioOptions) => Promise<void>;
let mountPanel: (response: () => unknown, onAction: (action: string) => void) => Promise<void>;
let emit: typeof import("@tauri-apps/api/event").emit;
let requests: unknown[];

beforeAll(async () => {
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const { createRoot } = await import("react-dom/client");
  const { CaptureOverlayApp } = await import("../src/app/CaptureOverlayApp");
  const { ScreenRecordingApp } = await import("../src/app/ScreenRecordingApp");
  const { mockIPC, mockWindows } = await import("@tauri-apps/api/mocks");
  const { CAPTURE_OVERLAY_OPEN_EVENT } = await import("../src/lib/overlayWindow");
  ({ emit } = await import("@tauri-apps/api/event"));

  mountPanel = async (response, onAction) => {
    browser.happyDOM.setURL("http://localhost/?recording=1");
    mockWindows("screen-recording");
    mockIPC((command, args) => {
      if (command === "screen_recording_status") return response();
      if (command === "control_screen_recording") onAction((args as { action: string }).action);
    });
    const container = browser.document.createElement("div");
    browser.document.body.append(container);
    root = createRoot(container as unknown as HTMLElement);
    await act(async () => root?.render(<ScreenRecordingApp />));
  };

  mount = async (label, viewport, cold = false, recordingAudio) => {
    let url = "http://localhost/?overlay=1";
    if (cold) {
      const { id, createdAt, dataUrl, name, mode, virtualX, virtualY, width, height } = capture;
      const serialize = ({ x, y, width, height }: Region) => [x, y, width, height].join(",");
      const params = new URLSearchParams({
        captureId: id, createdAt, imagePath: dataUrl, name, mode,
        virtualX: String(virtualX), virtualY: String(virtualY), width: String(width), height: String(height),
        viewport: serialize(viewport), viewports: viewports.map(serialize).join(";"),
        recordingIntent: recordingAudio ? "1" : "0",
        recordingCountdownSeconds: "0",
        recordingMicrophone: recordingAudio?.microphone ? "1" : "0",
        recordingSystemAudio: recordingAudio?.systemAudio ? "1" : "0",
      });
      url += `&${params}`;
    }
    browser.happyDOM.setURL(url);
    requests = [];
    mockWindows(label, "main");
    mockIPC((command, args) => {
      if (command === "start_screen_recording") requests.push(args);
      if (command === "get_cursor_position") return null;
    }, { shouldMockEvents: true });

    const container = browser.document.createElement("div");
    browser.document.body.append(container);
    root = createRoot(container as unknown as HTMLElement);
    await act(async () => root?.render(<CaptureOverlayApp />));
    if (!cold) {
      const payload: CaptureOverlayOpenPayload = { capture, viewport, viewports, color: "#7c3aed", fileNamePrefix: "test", preferredTool: null, strokeWidth: 6, recordingAudio, recordingIntent: Boolean(recordingAudio), recordingQuality: "high", recordingFps: 60, recordingCountdownSeconds: 5 };
      await act(async () => emit(CAPTURE_OVERLAY_OPEN_EVENT, payload));
    }
  };
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  browser.document.body.replaceChildren();
});

afterAll(async () => {
  await browser.happyDOM.close();
  for (const [key, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function recordingToolbar() {
  return browser.document.querySelector('[aria-label="Gravação de tela"]');
}

function recordingButton(label: string) {
  const button = recordingToolbar()?.querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`);
  if (!button) throw new Error(`Botão ${label} ausente`);
  return button;
}

test("o overlay fica pronto quando a imagem exibida termina de carregar com as dimensões esperadas", async () => {
  const { listen } = await import("@tauri-apps/api/event");
  const { CAPTURE_OVERLAY_READY_EVENT } = await import("../src/lib/overlayWindow");
  await mount(leftLabel, left);
  const ready: unknown[] = [];
  const stopListening = await listen(CAPTURE_OVERLAY_READY_EVENT, (event) => ready.push(event.payload));
  try {
    const image = browser.document.querySelector(".flameshot-background--persistent");
    if (!image) throw new Error("Imagem de fundo ausente");
    Object.defineProperty(image, "naturalWidth", { configurable: true, value: 1 });
    Object.defineProperty(image, "naturalHeight", { value: capture.height });
    const load = () => image.dispatchEvent(new browser.Event("load"));
    await act(async () => { load(); });
    expect(ready).toHaveLength(0);

    Object.defineProperty(image, "naturalWidth", { value: capture.width });
    await act(async () => { load(); load(); });
    expect(ready).toEqual([expect.objectContaining({ captureId: capture.id, sourceLabel: leftLabel })]);
  } finally {
    stopListening();
  }
});

test("a seleção no monitor secundário aplica o áudio da tela inicial e grava a região em coordenadas físicas", async () => {
  await mount(leftLabel, left, false, { microphone: true, systemAudio: false });
  const stage = browser.document.querySelector(".flameshot-stage");
  if (!stage) throw new Error("Seleção não abriu no monitor secundário");
  stage.getBoundingClientRect = () => new browser.DOMRect(0, 0, 1280, 540);
  stage.setPointerCapture = () => {};
  stage.releasePointerCapture = () => {};
  await act(async () => {
    stage.dispatchEvent(new browser.PointerEvent("pointerdown", { bubbles: true, pointerId: 1, clientX: 200, clientY: 120 }));
    stage.dispatchEvent(new browser.PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: 596, clientY: 331 }));
  });
  expect(recordingToolbar()?.querySelectorAll("button")).toHaveLength(3);
  expect(recordingButton("Microfone ligado").getAttribute("aria-pressed")).toBe("true");
  await act(async () => recordingButton("Som do computador desligado").click());
  expect(recordingButton("Microfone ligado").getAttribute("aria-pressed")).toBe("true");
  await act(async () => recordingButton("Gravar área selecionada").click());
  expect(requests).toEqual([{ request: { x: -2160, y: 240, width: 792, height: 422, microphone: true, systemAudio: true, quality: "high", fps: 60, countdownSeconds: 5 } }]);
});

test("a janela aberta diretamente também exibe a barra se o centro da seleção cair entre monitores", async () => {
  await mount(rightLabel, right, true, { microphone: false, systemAudio: true });
  await act(async () => emit("luminashot://overlay-selection", {
    region: { x: 2200, y: 25, width: 660, height: 210 },
    sourceLabel: leftLabel,
    stage: "editing",
  }));
  expect(recordingToolbar()?.querySelectorAll("button")).toHaveLength(3);
  expect(recordingButton("Som do computador ligado").getAttribute("aria-pressed")).toBe("true");
  await act(async () => recordingButton("Gravar área selecionada").click());
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ request: { countdownSeconds: 0 } });
});

test("mostra a contagem e troca para a barra compacta com os controles de gravação", async () => {
  let phase = "countdown";
  let countdown: number | null = 3;
  let microphone = false;
  let systemAudio = false;
  const actions: string[] = [];
  await mountPanel(() => ({ phase, countdown, elapsedMs: phase === "countdown" ? 0 : 8400, microphone, systemAudio,
    path: null, sizeBytes: null, message: null, audioWarning: null }), (action) => {
    actions.push(action);
    if (action === "toggleMicrophone") microphone = !microphone;
    if (action === "toggleSystemAudio") systemAudio = !systemAudio;
  });

  const button = (label: string) => browser.document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const update = async () => { await act(async () => Bun.sleep(175)); };
  expect(browser.document.body.textContent).toContain("Começa em 3");
  expect(button("Cancelar gravação")).not.toBeNull();
  expect(button("Finalizar gravação")).toBeNull();
  await act(async () => button("Som do computador")?.click());
  countdown = 1;
  await update();
  expect(browser.document.body.textContent).toContain("Começa em 1");
  expect(button("Som do computador")?.getAttribute("aria-pressed")).toBe("true");
  expect(button("Microfone")?.getAttribute("aria-pressed")).toBe("false");

  phase = "recording";
  countdown = null;
  await update();
  expect(browser.document.querySelector("time")?.textContent).toBe("00:00:08");
  await act(async () => button("Pausar gravação")?.click());
  phase = "paused";
  await update();
  await act(async () => button("Retomar gravação")?.click());
  await act(async () => button("Microfone")?.click());
  await act(async () => button("Som do computador")?.click());
  await act(async () => {
    button("Finalizar gravação")?.click();
    root?.unmount();
  });
  root = undefined;
  expect(actions).toEqual(["toggleSystemAudio", "pause", "resume", "toggleMicrophone", "toggleSystemAudio", "finish"]);
});

test("mantém os controles de áudio visíveis quando o gravador não tem suporte a áudio", async () => {
  const actions: string[] = [];
  await mountPanel(() => ({
    phase: "recording", elapsedMs: 5000, microphone: false, systemAudio: false, audioControls: false,
    path: null, sizeBytes: null, message: null, audioWarning: null,
  }), (action) => actions.push(action));

  const button = (label: string) => browser.document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  expect(button("Microfone")?.disabled).toBe(true);
  expect(button("Som do computador")?.disabled).toBe(true);
  expect(button("Finalizar gravação")?.disabled).toBe(false);
  await act(async () => button("Pausar gravação")?.click());
  expect(actions).toEqual(["pause"]);
});
