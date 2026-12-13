import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Window, type Element, type HTMLButtonElement, type HTMLInputElement } from "happy-dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { ClipboardItem } from "../src/types/luminashot";

const savedItem: ClipboardItem = {
  id: "saved",
  kind: "text",
  preview: "Item salvo da versão anterior",
  byteSize: 29,
  pinned: true,
  copiedAt: "2026-11-29T12:00:00Z",
};
const newItem = { ...savedItem, id: "new", preview: "Uma nova cópia", pinned: false };

const browser = new Window();
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const originalGlobals = new Map(
  Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
);
let mountOverlay: (element: Element) => Promise<Root>;
let emit: typeof import("@tauri-apps/api/event").emit;
let mockIPC: typeof import("@tauri-apps/api/mocks").mockIPC;
let mockWindows: typeof import("@tauri-apps/api/mocks").mockWindows;

let root: Root | undefined;
let visible: boolean;
let focused: boolean;
let items: ClipboardItem[];
let queries: string[];
let dragCalls: number;
let hideCalls: number;
let deferHistoryResponse: Promise<void> | undefined;

beforeAll(async () => {
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const { createRoot } = await import("react-dom/client");
  const { ClipboardOverlayApp } = await import("../src/app/ClipboardOverlayApp");
  ({ emit } = await import("@tauri-apps/api/event"));
  ({ mockIPC, mockWindows } = await import("@tauri-apps/api/mocks"));
  mountOverlay = async (element) => {
    const reactRoot = createRoot(element as unknown as HTMLElement);
    await act(async () => reactRoot.render(<ClipboardOverlayApp />));
    return reactRoot;
  };
});

beforeEach(() => {
  visible = false;
  focused = false;
  items = [savedItem];
  queries = [];
  dragCalls = 0;
  hideCalls = 0;
  deferHistoryResponse = undefined;
  mockWindows("clipboard-history");
  mockIPC(async (command, args) => {
    switch (command) {
      case "get_clipboard_history_config":
        return { enabled: true, maxItems: 50 };
      case "get_clipboard_history": {
        const query = (args as { query: string }).query;
        queries.push(query);
        if (!visible) return { status: "hidden" };
        if (!focused) return { status: "unfocused" };
        const matching = items.filter((item) => item.preview.toLowerCase().includes(query.toLowerCase()));
        await deferHistoryResponse;
        return { status: "ready", items: matching };
      }
      case "get_clipboard_storage_status":
        return { persistentAvailable: false, warning: null };
      case "toggle_pin_clipboard_item":
        items = items.map((item) => item.id === savedItem.id ? { ...item, pinned: !item.pinned } : item);
        return items.find((item) => item.id === savedItem.id)?.pinned;
      case "plugin:window|is_focused":
        return focused;
      case "plugin:window|start_dragging":
        dragCalls += 1;
        return;
      case "plugin:window|hide":
        hideCalls += 1;
        visible = false;
        return;
      default:
        throw new Error(`Unexpected Tauri command ${command}`);
    }
  }, { shouldMockEvents: true });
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

function element<T extends Element>(selector: string): T {
  const match = browser.document.querySelector<T>(selector);
  if (!match) throw new Error(`Missing element ${selector}`);
  return match;
}

async function renderOverlay() {
  const element = browser.document.createElement("div");
  browser.document.body.append(element);
  root = await mountOverlay(element);
}

function containsItem(item: ClipboardItem) {
  return browser.document.body.textContent?.includes(item.preview);
}

async function waitFor(condition: () => boolean | undefined) {
  const deadline = performance.now() + 1_000;
  while (!condition() && performance.now() < deadline) {
    await act(async () => Bun.sleep(10));
  }
  expect(condition()).toBe(true);
}

async function setNativeFocus(next: boolean) {
  focused = next;
  await act(async () => emit(next ? "tauri://focus" : "tauri://blur"));
}

async function pressMouse(target: Element) {
  await act(async () => {
    target.dispatchEvent(new browser.PointerEvent("pointerdown", { bubbles: true, button: 0, buttons: 1 }));
    target.dispatchEvent(new browser.MouseEvent("mousedown", { bubbles: true, button: 0, buttons: 1 }));
  });
}

test("loads saved items when a warmed-up window gains native focus after the show event", async () => {
  await renderOverlay();
  await waitFor(() => queries.length === 1);
  await act(async () => {
    await emit("clipboard-history-updated");
    await Bun.sleep(180);
  });
  expect(queries).toHaveLength(1);

  visible = true;
  await act(async () => emit("clipboard-window-shown"));
  await waitFor(() => queries.length > 1);
  expect(containsItem(savedItem)).toBe(false);

  focused = true;
  await waitFor(() => containsItem(savedItem));
});

test("loads history when the window was shown before React subscribed to native events", async () => {
  visible = true;
  await renderOverlay();
  await waitFor(() => queries.length > 0);
  expect(containsItem(savedItem)).toBe(false);

  focused = true;
  await waitFor(() => containsItem(savedItem));

  items = [newItem, savedItem];
  await act(async () => emit("clipboard-history-updated"));
  await waitFor(() => containsItem(newItem));
  const input = element<HTMLInputElement>('input[placeholder="Pesquisar histórico..."]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, "value")?.set?.call(input, "nova");
    input.dispatchEvent(new browser.Event("input", { bubbles: true }));
  });
  await waitFor(() => queries.includes("nova") && !!containsItem(newItem) && !containsItem(savedItem));
});

test("hides previews on blur and discards a pending response until the window is reopened", async () => {
  visible = true;
  focused = true;
  await renderOverlay();
  await waitFor(() => containsItem(savedItem));

  const gate = Promise.withResolvers<void>();
  deferHistoryResponse = gate.promise;
  const priorReads = queries.length;
  items = [newItem];
  await act(async () => emit("clipboard-history-updated"));
  await waitFor(() => queries.length > priorReads);
  await setNativeFocus(false);
  expect(containsItem(savedItem)).toBe(false);
  await act(async () => gate.resolve());
  expect(containsItem(newItem)).toBe(false);

  visible = true;
  focused = true;
  await act(async () => emit("clipboard-window-shown"));
  await waitFor(() => containsItem(newItem));
});

test("keeps the window open during a long native drag and dismisses it on subsequent blur", async () => {
  visible = true;
  focused = true;
  await renderOverlay();
  await waitFor(() => containsItem(savedItem));

  await pressMouse(element(".clip-overlay-topbar .lumina-topbar__title"));
  expect(dragCalls).toBe(1);
  await setNativeFocus(false);
  await act(async () => Bun.sleep(180));
  expect(hideCalls).toBe(0);
  expect(containsItem(savedItem)).toBe(true);

  await setNativeFocus(true);
  await waitFor(() => containsItem(savedItem));
  await setNativeFocus(false);
  expect(containsItem(savedItem)).toBe(false);
  await waitFor(() => hideCalls === 1);
});

test("uses one pin icon to show and toggle a pinned item", async () => {
  visible = true;
  focused = true;
  await renderOverlay();
  await waitFor(() => containsItem(savedItem));

  const row = element(".clip-row");
  const pinButton = element<HTMLButtonElement>('button[title="Desafixar"]');
  expect(row.querySelectorAll(".lucide-pin")).toHaveLength(1);
  await act(async () => pinButton.click());
  await waitFor(() => pinButton.title === "Fixar");
  expect(row.querySelectorAll(".lucide-pin")).toHaveLength(1);
});

test("rearms dismissal after releasing the header and leaves the close button clickable", async () => {
  visible = true;
  focused = true;
  await renderOverlay();

  const header = element(".clip-overlay-topbar");
  await pressMouse(header);
  await act(async () => {
    header.dispatchEvent(new browser.PointerEvent("pointermove", { bubbles: true, buttons: 0 }));
  });
  await setNativeFocus(false);
  await waitFor(() => hideCalls === 1);

  visible = true;
  await setNativeFocus(true);
  const closeButton = element<HTMLButtonElement>('button[aria-label="Fechar"]');
  await pressMouse(closeButton);
  await act(async () => closeButton.click());
  expect(dragCalls).toBe(1);
  expect(hideCalls).toBe(2);
});
