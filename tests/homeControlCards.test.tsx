import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { Window, type HTMLButtonElement, type HTMLInputElement, type HTMLSelectElement } from "happy-dom";
import { act, useState, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { normalizeRecordingFps } from "../src/lib/recordingPreferences";
import type { ClipboardHistoryConfig, RecordingAudioOptions, RecordingQuality } from "../src/types/luminashot";

const browser = new Window();
const environment = { window: browser, document: browser.document, navigator: browser.navigator, IS_REACT_ACT_ENVIRONMENT: true };
const previous = new Map(Object.keys(environment).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
let root: Root;
let mount: (content: ReactNode) => Promise<void>;
let HomeClipboardCard: typeof import("../src/features/studio/components/HomeControlCards").HomeClipboardCard;
let HomeRecordingCard: typeof import("../src/features/studio/components/HomeControlCards").HomeRecordingCard;

beforeAll(async () => {
  for (const [key, value] of Object.entries(environment)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const { createRoot } = await import("react-dom/client");
  ({ HomeClipboardCard, HomeRecordingCard } = await import("../src/features/studio/components/HomeControlCards"));
  mount = async (content) => {
    const node = browser.document.createElement("div");
    browser.document.body.append(node);
    root = createRoot(node as unknown as HTMLElement);
    await act(async () => root.render(content));
  };
});

afterEach(async () => {
  await act(async () => root.unmount());
  browser.document.body.replaceChildren();
});

afterAll(async () => {
  await browser.happyDOM.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function button(name: string) {
  const element = [...browser.document.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === name);
  if (!element) throw new Error(`Botão ausente: ${name}`);
  return element;
}

test("salva o áudio como preferências independentes e abre somente a seleção", async () => {
  let selected: RecordingAudioOptions | undefined;
  let selectedQuality: RecordingQuality | undefined;
  let selectedFps: number | undefined;
  let selectedCountdown: number | undefined;
  function Dashboard() {
    const [audio, setAudio] = useState({ microphone: false, systemAudio: false });
    const [quality, setQuality] = useState<RecordingQuality>("balanced");
    const [fps, setFps] = useState(30);
    const [countdown, setCountdown] = useState(3);
    return <HomeRecordingCard audio={audio} quality={quality} onQualityChange={setQuality} fps={fps} onFpsChange={setFps} countdownSeconds={countdown} onCountdownChange={setCountdown} available busy={false} opening={false} onAudioChange={setAudio} onSelectRegion={() => { selected = audio; selectedQuality = quality; selectedFps = fps; selectedCountdown = countdown; }} />;
  }

  await mount(<Dashboard />);
  const [microphone, systemAudio] = browser.document.querySelectorAll<HTMLInputElement>('input[role="switch"]');
  await act(async () => systemAudio.click());
  expect(microphone.checked).toBe(false);
  expect(systemAudio.checked).toBe(true);
  expect(selected).toBeUndefined();
  const quality = browser.document.querySelector<HTMLSelectElement>("select")!;
  expect(quality.value).toBe("balanced");
  await act(async () => {
    quality.value = "high";
    quality.dispatchEvent(new browser.Event("change", { bubbles: true }));
  });
  const fps = browser.document.querySelectorAll<HTMLSelectElement>("select")[1];
  expect(fps.value).toBe("30");
  expect(Array.from(fps.options, (option) => option.value)).toEqual(["25", "30", "35", "40", "45", "50", "55", "60"]);
  await act(async () => {
    fps.value = "60";
    fps.dispatchEvent(new browser.Event("change", { bubbles: true }));
  });
  const countdown = browser.document.querySelector<HTMLSelectElement>('select[aria-label="Contagem regressiva da gravação"]')!;
  expect(countdown.value).toBe("3");
  expect(countdown.options[0]?.textContent).toBe("Sem contagem regressiva");
  await act(async () => {
    countdown.value = "0";
    countdown.dispatchEvent(new browser.Event("change", { bubbles: true }));
  });
  await act(async () => button("Selecionar área para gravar").click());
  expect(selected).toEqual({ microphone: false, systemAudio: true });
  expect(selectedQuality).toBe("high");
  expect(selectedFps).toBe(60);
  expect(selectedCountdown).toBe(0);
});

test("arredonda preferências antigas de FPS para a opção mais próxima", () => {
  expect(normalizeRecordingFps(24)).toBe(25);
  expect(normalizeRecordingFps(42)).toBe(40);
  expect(normalizeRecordingFps(43)).toBe(45);
  expect(normalizeRecordingFps(60)).toBe(60);
  expect(normalizeRecordingFps(70)).toBe(30);
});

test("controla o histórico preservando as outras preferências e abre os atalhos corretos", async () => {
  const original = { enabled: false, paused: false, maxItems: 100, clearOnExit: true, persistHistory: true };
  let stored: ClipboardHistoryConfig = original;
  const opened: string[] = [];
  function Dashboard() {
    const [config, setConfig] = useState<ClipboardHistoryConfig>(original);
    return <HomeClipboardCard config={config} onUpdateConfig={async (next) => {
      stored = next;
      setConfig(next);
    }} onOpenHistory={() => opened.push("history")} onOpenSettings={() => opened.push("settings")} />;
  }

  await mount(<Dashboard />);
  expect(button("Abrir histórico").disabled).toBe(true);
  const enabled = browser.document.querySelector<HTMLInputElement>('[role="switch"]');
  await act(async () => enabled?.click());
  expect(stored).toEqual({ ...original, enabled: true });
  await act(async () => button("Pausar histórico da área de transferência").click());
  expect(browser.document.body.textContent).not.toContain("Salvar imagens");
  expect(stored).toEqual({ ...original, enabled: true, paused: true });
  await act(async () => button("Abrir histórico").click());
  await act(async () => button("Configurações da área de transferência").click());
  expect(opened).toEqual(["history", "settings"]);
});
