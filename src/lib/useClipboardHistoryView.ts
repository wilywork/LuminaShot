import { t } from "../i18n";
import { useEffect, useRef, useState, type RefObject } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { ClipboardItem } from "../types/luminashot";
import {
  getClipboardHistory,
  getClipboardStorageStatus,
  onClipboardHistoryUpdated,
  onClipboardWindowShown,
  setMainClipboardHistoryOpen,
} from "./clipboardHistory";

const FOREGROUND_RETRY_DELAY_MS = 150;
const MAX_FOREGROUND_RETRIES = 6;

export function clipboardTitle(item: ClipboardItem) {
  return item.kind === "image" && item.width && item.height
    ? t("Imagem PNG ({0} × {1})", item.width, item.height)
    : item.preview;
}

export function useClipboardHistoryView(
  active: boolean,
  query: string,
  main = false,
  nativeDrag?: RefObject<object | null>,
) {
  const [items, setItems] = useState<ClipboardItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [loadedQuery, setLoadedQuery] = useState("");
  const queryRef = useRef(query);
  const refreshRef = useRef<(() => void) | null>(null);
  queryRef.current = query;

  useEffect(() => {
    setItems([]);
    setError(null);
    setWarning(null);
    if (!active) return;

    const overlay = !main && "__TAURI_INTERNALS__" in window ? getCurrentWebviewWindow() : null;
    let overlayOpen = false;
    const canRefresh = () => overlay ? overlayOpen : document.hasFocus();
    let disposed = false;
    let ready = false;
    let revision = 0;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let loading = false;
    let needsRefresh = false;
    let focusRetriesLeft = MAX_FOREGROUND_RETRIES;
    const load = async () => {
      if (disposed || !ready || !canRefresh()) return;
      if (loading) {
        needsRefresh = true;
        return;
      }
      const request = revision;
      const currentQuery = queryRef.current;
      loading = true;
      try {
        const history = await getClipboardHistory(currentQuery);
        if (disposed || request !== revision || !canRefresh()) return;
        if (history.status !== "ready") {
          if (history.status === "hidden") {
            blur();
          } else {
            if (!nativeDrag?.current) setItems([]);
            // Showing the overlay and making it the native foreground window are asynchronous.
            if (focusRetriesLeft > 0) {
              focusRetriesLeft -= 1;
              scheduleRefresh(FOREGROUND_RETRY_DELAY_MS);
            }
          }
          return;
        }

        focusRetriesLeft = MAX_FOREGROUND_RETRIES;
        const storage = await getClipboardStorageStatus();
        if (!disposed && request === revision && currentQuery === queryRef.current && canRefresh()) {
          setItems(history.items);
          setLoadedQuery(currentQuery);
          setError(null);
          setWarning(storage.warning);
        }
      } catch {
        if (!disposed && request === revision) {
          setItems([]);
          setError(t("Não foi possível carregar o histórico."));
        }
      } finally {
        loading = false;
        if (needsRefresh) {
          needsRefresh = false;
          refresh();
        }
      }
    };
    const scheduleRefresh = (delay: number) => {
      if (disposed || !ready || !canRefresh() || refreshTimer !== undefined) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        void load();
      }, delay);
    };
    const refresh = () => scheduleRefresh(50);
    const suspendView = (keepItems: boolean) => {
      overlayOpen = false;
      revision += 1;
      needsRefresh = false;
      clearTimeout(refreshTimer);
      refreshTimer = undefined;
      if (!keepItems) setItems([]);
    };
    const blur = () => suspendView(false);
    const openView = () => {
      if (disposed) return;
      overlayOpen = true;
      focusRetriesLeft = MAX_FOREGROUND_RETRIES;
      clearTimeout(refreshTimer);
      refreshTimer = undefined;
      refresh();
    };

    refreshRef.current = refresh;
    const listeners = [onClipboardHistoryUpdated(refresh)];
    window.addEventListener("focus", openView);
    if (overlay) {
      listeners.push(
        onClipboardWindowShown(openView),
        overlay.onFocusChanged(({ payload: focused }) => {
          if (disposed) return;
          if (focused) openView();
          else suspendView(!!nativeDrag?.current);
        }),
      );
    } else {
      window.addEventListener("blur", blur);
    }
    void Promise.all(listeners).then(async () => {
      if (disposed) return;
      if (main) await setMainClipboardHistoryOpen(true);
      if (!disposed) {
        ready = true;
        // The window can already be visible before the renderer subscribes to its events.
        openView();
      }
    }).catch(() => {
      if (!disposed) setError(t("Não foi possível abrir a visualização protegida."));
    });

    return () => {
      disposed = true;
      refreshRef.current = null;
      clearTimeout(refreshTimer);
      window.removeEventListener("focus", openView);
      window.removeEventListener("blur", blur);
      for (const listener of listeners) {
        void listener.then((unlisten) => unlisten()).catch(() => undefined);
      }
      if (main) void setMainClipboardHistoryOpen(false).catch(() => undefined);
    };
  }, [active, main, nativeDrag]);

  useEffect(() => {
    refreshRef.current?.();
  }, [query]);

  return { items: active && loadedQuery === query ? items : [], setItems, error: error ?? warning };
}
