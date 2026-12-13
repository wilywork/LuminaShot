import { t } from "../../i18n";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useEffect, useRef, useState } from "react";
import {
    exitCaptureWindow,
    prepareWindowForSystemCapture,
    resetCaptureWindowSnapshot,
    restoreWindowAfterSystemCapture,
    showMainWindowForEditing,
} from "../../lib/captureWindow";
import {
  CLIPBOARD_EDITOR_EVENT,
  DEFAULT_CLIPBOARD_CONFIG,
  getClipboardHistoryConfig,
  onClipboardConfigUpdated,
  setClipboardHistoryConfig,
  takeClipboardEditorImage,
} from "../../lib/clipboardHistory";
import { logToTerminal, setDebugEnabled } from "../../lib/debugLog";
import { DEFAULT_RECORDING_AUDIO } from "../../lib/recordingPreferences";
import {
    captureActiveWindowNative,
    captureFullscreenNative,
    captureMonitorNative,
    copyImagePngToClipboardNative,
    copyTextToClipboardNative,
    getServiceStatusNative,
    linuxGetPortalIdentityStatusNative,
    linuxGetShortcutDiagnosticsNative,
    listMonitorsNative,
    openDebugLogFolderNative,
    openPathWithDefaultAppNative,
    registerGlobalShortcutsNative,
    revealPathNative,
    saveCaptureBytesNative,
    saveCaptureFileNative,
    setLaunchAtLoginEnabledNative,
    setServiceModeEnabledNative,
} from "../../lib/nativeCapture";
import {
    CAPTURE_OVERLAY_RESULT_EVENT,
    CAPTURE_OVERLAY_PREFERENCES_EVENT,
    hideCaptureOverlay,
    openCaptureOverlay,
    warmCaptureOverlay,
} from "../../lib/overlayWindow";
import type {
    Annotation,
    AnnotationTool,
    CaptureAsset,
    CaptureOverlayResult,
    EditorSettings,
    HistoryEntry,
    LinuxPortalIdentityStatus,
    LinuxShortcutDiagnostics,
    NativeMonitorInfo,
    NativeServiceStatus,
    Region,
    StudioPhase,
} from "../../types/luminashot";
import {
    createCaptureFromDataUrl,
    createCaptureName,
    createFullRegion,
    createHistoryEntry,
    cropCaptureAsset,
    downloadBlob,
    isValidRegion,
    renderComposition,
} from "../../utils/canvas";
import { usePersistedState } from "../../utils/persistence";

const SETTINGS_STORAGE_KEY = "luminashot:settings";
const HISTORY_STORAGE_KEY = "luminashot:history";
const MAX_HISTORY_ITEMS = 30;
let lastRegisteredShortcutSignature: string | null = null;

async function printCaptureImage(dataUrl: string, title: string) {
  const printFrame = document.createElement("iframe");
  printFrame.setAttribute("aria-hidden", "true");
  printFrame.setAttribute("title", t("Visualizacao de impressao"));
  Object.assign(printFrame.style, {
    border: "0",
    height: "768px",
    left: "-10000px",
    position: "fixed",
    top: "0",
    width: "1024px",
  });
  document.body.appendChild(printFrame);

  const printDocument = printFrame.contentDocument;
  const printWindow = printFrame.contentWindow;

  if (!printDocument || !printWindow || typeof printWindow.print !== "function") {
    printFrame.remove();
    throw new Error(t("A impressao nao esta disponivel neste ambiente."));
  }

  printDocument.title = title;
  const style = printDocument.createElement("style");
  style.textContent = `
    @page { margin: 12mm; }
    html, body { margin: 0; padding: 0; }
    body { display: flex; justify-content: center; }
    img { display: block; height: auto; max-width: 100%; }
  `;
  printDocument.head.appendChild(style);

  const image = printDocument.createElement("img");
  image.alt = title;
  printDocument.body.appendChild(image);

  try {
    await new Promise<void>((resolve, reject) => {
      image.addEventListener("load", () => resolve(), { once: true });
      image.addEventListener(
        "error",
        () => reject(new Error(t("Nao foi possivel preparar a imagem para impressao."))),
        { once: true },
      );
      image.src = dataUrl;
    });
  } catch (error) {
    printFrame.remove();
    throw error;
  }

  const cleanup = () => printFrame.remove();
  printWindow.addEventListener("afterprint", cleanup, { once: true });
  window.setTimeout(cleanup, 60_000);
  printWindow.focus();
  printWindow.print();
}

const defaultSettings: EditorSettings = {
  captureDelaySeconds: 0,
  fileNamePrefix: "luminashot",
  color: "#7C3AED",
  debug: true,
  format: "png",
  theme: "dark",
  service: {
    launchAtLoginEnabled: true,
    serviceModeEnabled: true,
  },
  clipboard: { ...DEFAULT_CLIPBOARD_CONFIG },
  recordingAudio: DEFAULT_RECORDING_AUDIO,
  shortcuts: {
    captureRegion: "PrintScreen",
    captureFullscreen: "Ctrl+Shift+S",
    captureMonitor: "Ctrl+Shift+M",
    clipboardHistory: "Super+V",
  },
  strokeWidth: 6,
};

const LINUX_IDENTITY_INVALID_MESSAGE = () =>
  t("A identidade Linux do aplicativo nao esta corretamente registrada (App ID / .desktop file).");
const LINUX_SHORTCUT_LOCAL_ONLY_MESSAGE = () =>
  t("O atalho nao foi registrado no sistema; o comportamento atual e apenas local ao app.");
const LINUX_SHORTCUT_ALTERNATIVE_HINT = () => t("Sugestao: use Ctrl+Shift+Alt+S.");

function normalizeEditorSettings(
  nextSettings: Partial<EditorSettings> | null | undefined,
): EditorSettings {
  const safeSettings = nextSettings ?? {};
  const safeService = safeSettings.service ?? {};
  const safeClipboard = safeSettings.clipboard ?? {};
  const safeShortcuts = safeSettings.shortcuts ?? {};

  return {
    ...defaultSettings,
    ...safeSettings,
    service: {
      ...defaultSettings.service,
      ...safeService,
    },
    clipboard: {
      ...DEFAULT_CLIPBOARD_CONFIG,
      ...safeClipboard,
    },
    recordingAudio: {
      microphone: safeSettings.recordingAudio?.microphone === true,
      systemAudio: safeSettings.recordingAudio?.systemAudio === true,
    },
    shortcuts: {
      ...defaultSettings.shortcuts,
      ...safeShortcuts,
    },
  };
}

function describeFailure(error: unknown, fallbackMessage: string) {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }

  if (typeof error === "string" && error.trim()) {
    return error;
  }

  if (error && typeof error === "object") {
    if ("message" in error && typeof error.message === "string" && error.message.trim()) {
      return error.message;
    }

    try {
      return JSON.stringify(error);
    } catch {
      return fallbackMessage;
    }
  }

  return fallbackMessage;
}

function hasTauriRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function normalizeShortcut(shortcut: string) {
  const aliasMap: Record<string, string> = {
    cmd: "CommandOrControl",
    command: "CommandOrControl",
    ctrl: "Ctrl",
    control: "Ctrl",
    opt: "Alt",
    option: "Alt",
    esc: "Escape",
    return: "Enter",
    enter: "Enter",
    printsc: "PrintScreen",
    prtsc: "PrintScreen",
    prtscr: "PrintScreen",
    prtscn: "PrintScreen",
    printscreen: "PrintScreen",
    win: "Super",
    meta: "Super",
    super: "Super",
  };

  return shortcut
    .split("+")
    .map((token) => {
      const cleaned = token.trim();
      if (!cleaned) {
        return "";
      }
      const normalizedAlias = aliasMap[cleaned.toLowerCase()];
      if (normalizedAlias) {
        return normalizedAlias;
      }
      if (cleaned.length === 1) {
        return cleaned.toUpperCase();
      }
      return cleaned[0].toUpperCase() + cleaned.slice(1);
    })
    .filter(Boolean)
    .join("+");
}

function migrateFullscreenShortcut(settings: EditorSettings): EditorSettings {
  const { captureFullscreen, ...otherShortcuts } = settings?.shortcuts ?? {};
  const nextShortcut = defaultSettings.shortcuts.captureFullscreen;
  const comparableShortcut = (shortcut: string) =>
    normalizeShortcut(shortcut).split("+").sort().join("+").toLowerCase();

  if (
    comparableShortcut(captureFullscreen ?? "") !== comparableShortcut("Ctrl+Shift+F") ||
    Object.values(otherShortcuts).some(
      (shortcut) => comparableShortcut(shortcut ?? "") === comparableShortcut(nextShortcut),
    )
  ) {
    return settings;
  }

  return {
    ...settings,
    shortcuts: { ...settings.shortcuts, captureFullscreen: nextShortcut },
  };
}

function buildShortcutRegistrationSignature(shortcuts: {
  captureRegion: string;
  captureFullscreen: string;
  captureMonitor: string;
  clipboardHistory?: string;
}) {
  return [
    normalizeShortcut(shortcuts.captureRegion),
    normalizeShortcut(shortcuts.captureFullscreen),
    normalizeShortcut(shortcuts.captureMonitor),
    normalizeShortcut(shortcuts.clipboardHistory || ""),
  ].join("|");
}

function isLinuxShortcutSession(diagnostics: LinuxShortcutDiagnostics | null) {
  return diagnostics?.sessionType === "x11" || diagnostics?.sessionType === "wayland";
}

function buildLinuxShortcutNotRegisteredMessage(
  shortcut: string,
  reason: string | null | undefined,
) {
  const normalizedShortcut = normalizeShortcut(shortcut);
  const reasonSuffix = reason ? " " + t("Detalhe tecnico: {0}", reason) : "";
  const suggestion =
    normalizedShortcut === "PrintScreen" ? ` ${LINUX_SHORTCUT_ALTERNATIVE_HINT()}` : "";
  return `${LINUX_SHORTCUT_LOCAL_ONLY_MESSAGE()}${reasonSuffix}${suggestion}`.trim();
}

export function useLuminaShotStudio() {
  const [phase, setPhase] = useState<StudioPhase>("idle");
  const [sourceCapture, setSourceCapture] = useState<CaptureAsset | null>(null);
  const [editorCapture, setEditorCapture] = useState<CaptureAsset | null>(null);
  const [selection, setSelection] = useState<Region | null>(null);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [redoStack, setRedoStack] = useState<Annotation[]>([]);
  const [activeTool, setActiveTool] = useState<AnnotationTool>("rectangle");
  const [monitors, setMonitors] = useState<NativeMonitorInfo[]>([]);
  const [selectedMonitorId, setSelectedMonitorId] = useState<number | null>(null);
  const [persistedSettings, setPersistedSettings] = usePersistedState<EditorSettings>(
    SETTINGS_STORAGE_KEY,
    defaultSettings,
    migrateFullscreenShortcut,
  );
  const settings = normalizeEditorSettings(persistedSettings);
  const [history, setHistory] = usePersistedState<HistoryEntry[]>(
    HISTORY_STORAGE_KEY,
    [],
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [serviceStatus, setServiceStatus] = useState<NativeServiceStatus | null>(null);
  const [serviceBusy, setServiceBusy] = useState(false);
  const [shortcutListenerReady, setShortcutListenerReady] = useState(false);
  const [linuxShortcutDiagnostics, setLinuxShortcutDiagnostics] =
    useState<LinuxShortcutDiagnostics | null>(null);
  const [linuxPortalIdentityStatus, setLinuxPortalIdentityStatus] =
    useState<LinuxPortalIdentityStatus | null>(null);
  const [isClipboardModalOpen, setIsClipboardModalOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureInFlightRef = useRef(false);
  const captureOriginRef = useRef<"ui" | "shortcut">("ui");

  async function refreshLinuxShortcutState(options?: {
    notifyIdentityIssue?: boolean;
    notifyShortcutUnavailable?: boolean;
    requestedShortcut?: string;
  }) {
    if (!hasTauriRuntime()) {
      return null;
    }

    try {
      const [diagnostics, portalIdentity] = await Promise.all([
        linuxGetShortcutDiagnosticsNative(),
        linuxGetPortalIdentityStatusNative(),
      ]);

      setLinuxShortcutDiagnostics(diagnostics);
      setLinuxPortalIdentityStatus(portalIdentity);

      if (!isLinuxShortcutSession(diagnostics)) {
        return diagnostics;
      }

      const requestedShortcut = options?.requestedShortcut ?? settings.shortcuts.captureRegion;
      const identityInvalid =
        !portalIdentity.metadataValid || !diagnostics.appIdOk || !diagnostics.desktopFileOk;

      if (options?.notifyIdentityIssue && identityInvalid) {
        setErrorMessage(LINUX_IDENTITY_INVALID_MESSAGE());
        return diagnostics;
      }

      if (options?.notifyShortcutUnavailable && !diagnostics.shortcutRegistered) {
        const reason = diagnostics.keyConflict ?? diagnostics.registrationError;
        setErrorMessage(buildLinuxShortcutNotRegisteredMessage(requestedShortcut, reason));
      }

      const normalizedRequestedShortcut = normalizeShortcut(requestedShortcut);
      if (
        diagnostics.shortcutRegistered &&
        diagnostics.effectiveAccelerator &&
        diagnostics.effectiveAccelerator !== normalizedRequestedShortcut
      ) {
        setNotice(
          t("No Linux, o atalho ativo para captura por regiao ficou {0} (o sistema nao concedeu {1}).", diagnostics.effectiveAccelerator, normalizedRequestedShortcut),
        );
      }

      return diagnostics;
    } catch (error) {
      logToTerminal("studio", "linux shortcut diagnostics unavailable", {
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  useEffect(() => {
    if (!notice) {
      return;
    }

    const timeout = window.setTimeout(() => setNotice(null), 4_000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    setDebugEnabled(settings.debug);
  }, [settings.debug]);

  useEffect(() => {
    void warmCaptureOverlay().catch((error) => {
      logToTerminal("studio", "overlay warmup failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, []);

  useEffect(() => {
    if (!hasTauriRuntime()) {
      return;
    }

    let disposed = false;

    const deferred = window.setTimeout(() => {
      if (disposed) {
        return;
      }

      void listMonitorsNative()
        .then((nextMonitors) => {
          if (disposed) {
            return;
          }

          setMonitors(nextMonitors);

          if (nextMonitors.length > 0) {
            setSelectedMonitorId((currentValue) => {
              if (
                currentValue !== null &&
                nextMonitors.some((item) => item.id === currentValue)
              ) {
                return currentValue;
              }

              const primaryMonitor = nextMonitors.find((item) => item.isPrimary);
              return primaryMonitor?.id ?? nextMonitors[0].id;
            });
          }
        })
        .catch((error) => {
          logToTerminal("studio", "list monitors failed", {
            error: error instanceof Error ? error.message : String(error),
          });
        });
    }, 0);

    return () => {
      disposed = true;
      window.clearTimeout(deferred);
    };
  }, []);

  useEffect(() => {
    if (!hasTauriRuntime()) {
      return;
    }

    let disposed = false;

    const refreshClipboardConfig = () => {
      void getClipboardHistoryConfig().then((clipboard) => {
        if (!disposed) {
          setPersistedSettings((current) => ({ ...normalizeEditorSettings(current), clipboard }));
        }
      });
    };
    const clipboardListener = onClipboardConfigUpdated(refreshClipboardConfig);
    void clipboardListener.then(refreshClipboardConfig).catch(() => undefined);

    const deferred = window.setTimeout(() => {
      if (disposed) {
        return;
      }

      void getServiceStatusNative()
        .then((status) => {
          if (disposed) {
            return;
          }
          setServiceStatus(status);
          setPersistedSettings((currentSettings) => {
            const normalized = normalizeEditorSettings(currentSettings);
            return {
              ...normalized,
              service: {
                launchAtLoginEnabled: status.launchAtLoginEnabled,
                serviceModeEnabled: status.serviceModeEnabled,
              },
            };
          });
        })
        .catch((error) => {
          logToTerminal("studio", "service status unavailable", {
            error: error instanceof Error ? error.message : String(error),
          });
        });

    }, 0);

    return () => {
      disposed = true;
      window.clearTimeout(deferred);
      void clipboardListener.then((unlisten) => unlisten()).catch(() => undefined);
    };
  }, [setPersistedSettings]);

  // The capture overlay runs in its own webview; persist the color picked
  // there so the next capture and the editor start with the last used color.
  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }

    let disposed = false;
    let unlisten: (() => void) | null = null;

    void listen<{ color?: string }>(CAPTURE_OVERLAY_PREFERENCES_EVENT, (event) => {
      const color = event.payload?.color?.trim();
      if (disposed || !color) {
        return;
      }
      setPersistedSettings((currentSettings) => {
        const normalized = normalizeEditorSettings(currentSettings);
        return normalized.color === color ? normalized : { ...normalized, color };
      });
    }).then((dispose) => {
      if (disposed) {
        dispose();
        return;
      }
      unlisten = dispose;
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [setPersistedSettings]);

  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }

    let disposed = false;
    let unlisten: (() => void) | null = null;

    void listen<CaptureOverlayResult>(CAPTURE_OVERLAY_RESULT_EVENT, async (event) => {
      if (disposed) {
        return;
      }

      logToTerminal("studio", "overlay result received", event.payload);

      // Hide overlays immediately from the host side to ensure native GTK surfaces
      // exit fullscreen and unmap without waiting for webview teardown
      void hideCaptureOverlay().catch((err) => {
        logToTerminal("studio", "failed to hide capture overlay after result", {
          error: err instanceof Error ? err.message : String(err),
        });
      });

      if (event.payload.status === "confirmed") {
        clearMessages();
        setSourceCapture(null);
        setSelection(null);
        setAnnotations([]);
        setRedoStack([]);

        if (event.payload.action === "annotate-rectangle") {
          setActiveTool("rectangle");
          setEditorCapture(event.payload.asset);
          setPhase("editing");
          await showMainWindowForEditing();
          return;
        }

        if (event.payload.action === "annotate-arrow") {
          setActiveTool("arrow");
          setEditorCapture(event.payload.asset);
          setPhase("editing");
          await showMainWindowForEditing();
          return;
        }

        if (event.payload.action === "annotate-text") {
          setActiveTool("text");
          setEditorCapture(event.payload.asset);
          setPhase("editing");
          await showMainWindowForEditing();
          return;
        }

        setEditorCapture(null);
        setPhase("idle");
        resetCaptureWindowSnapshot();

        try {
          if (event.payload.action === "copy") {
            await copyCaptureAsset(event.payload.asset, event.payload.annotations ?? []);
            return;
          }

          if (event.payload.action === "save") {
            const saved = await exportCaptureResultToDisk(
              event.payload.asset,
              event.payload.annotations ?? [],
            );
            setNotice(t("Imagem salva em {0}.", saved.path));
            return;
          }

          if (event.payload.action === "copy-path") {
            const saved = await exportCaptureResultToDisk(
              event.payload.asset,
              event.payload.annotations ?? [],
            );
            await copyTextToClipboard(
              saved.path,
              t("O clipboard de texto nao esta disponivel neste ambiente."),
            );
            setNotice(t("Caminho copiado: {0}", saved.path));
            return;
          }

          if (event.payload.action === "reveal") {
            const saved = await exportCaptureResultToDisk(
              event.payload.asset,
              event.payload.annotations ?? [],
            );
            await revealPathNative(saved.path);
            setNotice(t("Arquivo revelado na pasta: {0}", saved.directory));
            return;
          }

          if (event.payload.action === "open-app") {
            const saved = await exportCaptureResultToDisk(
              event.payload.asset,
              event.payload.annotations ?? [],
            );
            await openPathWithDefaultAppNative(saved.path);
            setNotice(t("Captura aberta no aplicativo padrao."));
            return;
          }

          if (event.payload.action === "print") {
            const render = await renderComposition(
              event.payload.asset,
              event.payload.annotations ?? [],
            );
            await showMainWindowForEditing();
            await printCaptureImage(render.dataUrl, event.payload.asset.name);
            setNotice(t("Imagem enviada para impressao."));
            return;
          }
        } catch (error) {
          setErrorMessage(
            describeFailure(error, t("Nao foi possivel concluir a acao rapida da captura.")),
          );
          return;
        }

        return;
      }

      if (event.payload.status === "cancelled") {
        if (captureOriginRef.current === "ui") {
          await restoreWindowAfterSystemCapture();
        } else {
          resetCaptureWindowSnapshot();
        }
      }

      if (event.payload.status === "recording") resetCaptureWindowSnapshot();

      if (event.payload.status === "error") {
        if (captureOriginRef.current === "ui") {
          await restoreWindowAfterSystemCapture();
        } else {
          resetCaptureWindowSnapshot();
        }
        setErrorMessage(event.payload.message);
      }

      setPhase("idle");
    }).then((nextUnlisten) => {
      unlisten = nextUnlisten;
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!hasTauriRuntime() || !shortcutListenerReady) {
      return;
    }

    const normalizedShortcuts = {
      captureRegion: normalizeShortcut(settings.shortcuts.captureRegion),
      captureFullscreen: normalizeShortcut(settings.shortcuts.captureFullscreen),
      captureMonitor: normalizeShortcut(settings.shortcuts.captureMonitor),
      clipboardHistory:
        settings.clipboard?.enabled && settings.shortcuts.clipboardHistory
          ? normalizeShortcut(settings.shortcuts.clipboardHistory)
          : undefined,
    };
    const signature = buildShortcutRegistrationSignature(normalizedShortcuts);
    if (signature === lastRegisteredShortcutSignature) {
      logToTerminal("studio", "skipping duplicate shortcut registration", {
        signature,
      });
      return;
    }

    lastRegisteredShortcutSignature = signature;
    let disposed = false;
    void registerGlobalShortcutsNative(normalizedShortcuts)
      .then((result) => {
        if (disposed || result.failed.length === 0) {
          void refreshLinuxShortcutState({
            notifyIdentityIssue: true,
            notifyShortcutUnavailable: true,
            requestedShortcut: normalizedShortcuts.captureRegion,
          });
          return;
        }

        const captureRegionFailed = result.failed.some((f) =>
          f.toLowerCase().includes(normalizedShortcuts.captureRegion.toLowerCase()),
        );
        const suggestion =
          captureRegionFailed && normalizedShortcuts.captureRegion === "PrintScreen"
            ? ` ${LINUX_SHORTCUT_ALTERNATIVE_HINT()}`
            : "";
        setNotice(
          t("Alguns atalhos globais nao puderam ser registrados: {0}.{1}", result.failed.join(", "), suggestion),
        );

        void refreshLinuxShortcutState({
          notifyIdentityIssue: true,
          notifyShortcutUnavailable: true,
          requestedShortcut: normalizedShortcuts.captureRegion,
        });
      })
      .catch((error) => {
        if (disposed) {
          return;
        }

        if (lastRegisteredShortcutSignature === signature) {
          lastRegisteredShortcutSignature = null;
        }

        setErrorMessage(
          describeFailure(error, t("Nao foi possivel registrar atalhos globais do sistema.")),
        );

        void refreshLinuxShortcutState({
          notifyIdentityIssue: true,
          notifyShortcutUnavailable: true,
          requestedShortcut: normalizedShortcuts.captureRegion,
        });
      });

    return () => {
      disposed = true;
    };
  }, [
    settings.shortcuts.captureRegion,
    settings.shortcuts.captureFullscreen,
    settings.shortcuts.captureMonitor,
    settings.shortcuts.clipboardHistory,
    settings.clipboard?.enabled,
    shortcutListenerReady,
  ]);

  useEffect(() => {
    if (!hasTauriRuntime()) {
      return;
    }

    let disposed = false;
    let unlistenGlobalShortcuts: (() => void) | null = null;
    let unlistenLinuxShortcutTriggered: (() => void) | null = null;
    let unlistenShortcutRegistrationFailed: (() => void) | null = null;
    let unlistenShortcutConflictDetected: (() => void) | null = null;
    let unlistenShortcutBackendChanged: (() => void) | null = null;
    let unlistenOpenInEditor: (() => void) | null = null;

    const triggerRegionCaptureFromShortcut = () => {
      if (disposed) {
        return;
      }

      void startScreenCapture("shortcut");
    };

    void listen<{ action: "capture-fullscreen" | "capture-monitor" | "capture-region" | "clipboard-history" }>(
      "global-shortcut-triggered",
      (event) => {
        if (disposed) {
          return;
        }

        if (event.payload.action === "clipboard-history") {
          return;
        }

        if (event.payload.action === "capture-region") {
          triggerRegionCaptureFromShortcut();
          return;
        }

        if (event.payload.action === "capture-fullscreen") {
          void startFullscreenCapture();
          return;
        }

        if (event.payload.action === "capture-monitor") {
          void startMonitorCapture();
        }
      },
    ).then((dispose) => {
      if (disposed) {
        dispose();
        return;
      }

      unlistenGlobalShortcuts = dispose;
      setShortcutListenerReady(true);
    });

    void getCurrentWebviewWindow().listen(
      CLIPBOARD_EDITOR_EVENT,
      () => {
        if (disposed) return;
        void takeClipboardEditorImage().then(({ content }) => {
          if (!disposed) void editImageFromDataUrl(content);
        }).catch(() => {
          if (!disposed) setNotice(t("Não foi possível abrir a imagem do histórico."));
        });
      },
    ).then((dispose) => {
      if (disposed) dispose();
      else unlistenOpenInEditor = dispose;
    });

    void listen<{ shortcut: string; backend: string }>(
      "shortcut-triggered",
      () => {
        if (disposed) {
          return;
        }

        triggerRegionCaptureFromShortcut();
      },
    ).then((dispose) => {
      unlistenLinuxShortcutTriggered = dispose;
    });

    void listen<{ shortcut: string; backend: string; error: string }>(
      "shortcut-registration-failed",
      (event) => {
        if (disposed) {
          return;
        }

        void refreshLinuxShortcutState({
          notifyIdentityIssue: true,
          notifyShortcutUnavailable: true,
          requestedShortcut: event.payload.shortcut,
        });
      },
    ).then((dispose) => {
      unlistenShortcutRegistrationFailed = dispose;
    });

    void listen<{ shortcut: string; backend: string; error: string }>(
      "shortcut-conflict-detected",
      (event) => {
        if (disposed) {
          return;
        }

        void refreshLinuxShortcutState({
          notifyIdentityIssue: true,
          notifyShortcutUnavailable: true,
          requestedShortcut: event.payload.shortcut,
        });
      },
    ).then((dispose) => {
      unlistenShortcutConflictDetected = dispose;
    });

    void listen<{ previousBackend: string; currentBackend: string }>(
      "shortcut-backend-changed",
      (event) => {
        if (disposed) {
          return;
        }

        setNotice(
          t("Backend de atalho alterado: {0} -> {1}.", event.payload.previousBackend, event.payload.currentBackend),
        );

        void refreshLinuxShortcutState({
          notifyIdentityIssue: true,
          notifyShortcutUnavailable: false,
          requestedShortcut: settings.shortcuts.captureRegion,
        });
      },
    ).then((dispose) => {
      unlistenShortcutBackendChanged = dispose;
    });

    return () => {
      disposed = true;
      unlistenGlobalShortcuts?.();
      unlistenLinuxShortcutTriggered?.();
      unlistenShortcutRegistrationFailed?.();
      unlistenShortcutConflictDetected?.();
      unlistenShortcutBackendChanged?.();
      unlistenOpenInEditor?.();
    };
  }, [selectedMonitorId, settings.fileNamePrefix, settings.shortcuts.captureRegion]);

  useEffect(() => {
    function handleInAppShortcut(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable ||
          target.closest(".lumina-shortcut-chip--recording"))
      ) {
        return;
      }

      const configured = settings.shortcuts.clipboardHistory?.trim();
      if (!settings.clipboard?.enabled || !configured) {
        return;
      }

      const parts: string[] = [];
      if (event.metaKey) parts.push("Super");
      if (event.ctrlKey) parts.push("Ctrl");
      if (event.altKey) parts.push("Alt");
      if (event.shiftKey) parts.push("Shift");

      let keyToken: string | null = null;
      if (event.code.startsWith("Key") && event.code.length === 4) {
        keyToken = event.code.slice(3).toUpperCase();
      } else if (event.code.startsWith("Digit") && event.code.length === 6) {
        keyToken = event.code.slice(5);
      } else if (event.key.length === 1 && /^[a-z0-9]$/i.test(event.key)) {
        keyToken = event.key.toUpperCase();
      } else if (event.key && !["Shift", "Control", "Alt", "Meta"].includes(event.key)) {
        keyToken = event.key;
      }

      if (!keyToken) return;
      parts.push(keyToken);
      const pressedCombo = parts.join("+").toLowerCase();
      const normalizedConfigured = normalizeShortcut(configured).toLowerCase();

      if (pressedCombo === normalizedConfigured) {
        event.preventDefault();
        event.stopPropagation();
        setIsClipboardModalOpen((open) => !open);
      }
    }

    window.addEventListener("keydown", handleInAppShortcut);
    return () => window.removeEventListener("keydown", handleInAppShortcut);
  }, [settings.clipboard?.enabled, settings.shortcuts.clipboardHistory]);

  function clearMessages() {
    setNotice(null);
    setErrorMessage(null);
  }

  function resetStudio() {
    // Hide (not close) so the overlay webviews stay warm and the next capture
    // reuses them instead of paying webview startup cost again.
    void hideCaptureOverlay();
    void exitCaptureWindow();
    setPhase("idle");
    setSourceCapture(null);
    setEditorCapture(null);
    setSelection(null);
    setAnnotations([]);
    setRedoStack([]);
    clearMessages();
  }

  async function waitCaptureDelay() {
    const delaySeconds = Math.max(0, Math.round(settings.captureDelaySeconds));

    if (delaySeconds <= 0) {
      return;
    }

    for (let remaining = delaySeconds; remaining > 0; remaining -= 1) {
      setNotice(t("Captura em {0}s...", remaining));
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 1_000);
      });
    }

    setNotice(null);
  }

  async function startScreenCapture(origin: "ui" | "shortcut" = "ui", recordingIntent = false) {
    if (captureInFlightRef.current) {
      logToTerminal("studio", "ignoring duplicate screen capture request");
      return;
    }

    const startedAt = performance.now();
    captureOriginRef.current = origin;
    captureInFlightRef.current = true;
    clearMessages();
    setPhase("capturing");
    logToTerminal("studio", "screen capture start");

    try {
      if (!recordingIntent) await waitCaptureDelay();
      logToTerminal("studio", "hiding main window for system capture");
      await prepareWindowForSystemCapture();
      const preparedAt = performance.now();
      logToTerminal("studio", "requesting native fullscreen capture");
      const asset = await captureFullscreenNative(settings.fileNamePrefix);
      const capturedAt = performance.now();
      logToTerminal("studio", "native fullscreen capture finished", {
        captureId: asset.id,
        filePath: asset.filePath,
        height: asset.height,
        width: asset.width,
      });
      logToTerminal("studio", "opening capture overlay");
      try {
        const opened = await openCaptureOverlay(asset, settings, activeTool, recordingIntent);
        if (!opened) return;
        const timings = {
          captureId: asset.id,
          prepareMs: Math.round(preparedAt - startedAt),
          captureMs: Math.round(capturedAt - preparedAt),
          overlayMs: Math.round(performance.now() - capturedAt),
          totalMs: Math.round(performance.now() - startedAt),
        };
        logToTerminal("studio", "capture overlay opened", timings);
        // Persist one compact timing record even with verbose Debug disabled.
        // Native capture timings alone do not include delivery/overlay latency.
        void invoke("debug_log", {
          source: "capture-performance", message: JSON.stringify(timings),
        }).catch(() => undefined);
        setPhase("idle");
      } catch (overlayError) {
        if (recordingIntent) throw overlayError;
        const overlayMessage = describeFailure(
          overlayError,
          t("Nao foi possivel abrir a overlay nativa."),
        );

        logToTerminal("studio", "overlay unavailable, falling back to in-window selection", {
          overlayMessage,
        });
        await restoreWindowAfterSystemCapture();
        setSourceCapture(asset);
        setSelection(createFullRegion(asset));
        setEditorCapture(null);
        setAnnotations([]);
        setRedoStack([]);
        setNotice(t("Overlay nativa indisponivel. Continuando na janela principal."));
        setPhase("selecting");
      }
    } catch (error) {
      if (captureOriginRef.current === "ui") {
        await restoreWindowAfterSystemCapture();
      }
      const message = describeFailure(
        error,
        recordingIntent ? t("Não foi possível abrir a seleção para gravar.") : t("A captura foi cancelada ou nao esta disponivel neste ambiente."),
      );

      logToTerminal("studio", "screen capture failed", { message });
      setErrorMessage(message);
      setPhase("idle");
    } finally {
      captureInFlightRef.current = false;
    }
  }

  function startRecordingSelection() {
    return startScreenCapture("ui", true);
  }

  async function startActiveWindowCapture() {
    captureOriginRef.current = "ui";
    if (captureInFlightRef.current) {
      logToTerminal("studio", "ignoring duplicate active-window capture request");
      return;
    }

    captureInFlightRef.current = true;
    clearMessages();
    setPhase("capturing");
    logToTerminal("studio", "active-window capture start");

    try {
      await waitCaptureDelay();
      await prepareWindowForSystemCapture();
      const asset = await captureActiveWindowNative(settings.fileNamePrefix);
      await restoreWindowAfterSystemCapture();
      logToTerminal("studio", "active-window capture finished", {
        captureId: asset.id,
        filePath: asset.filePath,
        height: asset.height,
        width: asset.width,
      });
      setEditorCapture(asset);
      setAnnotations([]);
      setRedoStack([]);
      setPhase("editing");
    } catch (error) {
      await restoreWindowAfterSystemCapture();
      const message = describeFailure(
        error,
        t("Nao foi possivel capturar a janela ativa."),
      );

      logToTerminal("studio", "active-window capture failed", { message });
      setErrorMessage(message);
      setPhase("idle");
    } finally {
      captureInFlightRef.current = false;
    }
  }

  async function startFullscreenCapture() {
    captureOriginRef.current = "ui";
    if (captureInFlightRef.current) {
      return;
    }

    captureInFlightRef.current = true;
    clearMessages();
    setPhase("capturing");

    try {
      await waitCaptureDelay();
      await prepareWindowForSystemCapture();
      const asset = await captureFullscreenNative(settings.fileNamePrefix);
      await restoreWindowAfterSystemCapture();
      setEditorCapture(asset);
      setAnnotations([]);
      setRedoStack([]);
      setPhase("editing");
    } catch (error) {
      await restoreWindowAfterSystemCapture();
      const message = describeFailure(error, t("Nao foi possivel capturar a tela inteira."));
      setErrorMessage(message);
      setPhase("idle");
    } finally {
      captureInFlightRef.current = false;
    }
  }

  function requestImport() {
    fileInputRef.current?.click();
  }

  async function importFile(file: File | null) {
    if (!file) {
      return;
    }

    clearMessages();

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error(t("Nao foi possivel ler o arquivo.")));
        reader.readAsDataURL(file);
      });

      const asset = await createCaptureFromDataUrl(
        dataUrl,
        createCaptureName(settings.fileNamePrefix),
        "imported",
      );

      setSourceCapture(asset);
      setSelection(null);
      setPhase("selecting");
    } catch (error) {
      const message = describeFailure(error, t("Nao foi possivel importar a imagem."));
      setErrorMessage(message);
      setPhase("idle");
    }
  }

  async function editImageFromDataUrl(dataUrl: string) {
    clearMessages();
    try {
      const asset = await createCaptureFromDataUrl(
        dataUrl,
        createCaptureName(settings.fileNamePrefix),
        "imported",
      );
      setSourceCapture(asset);
      setEditorCapture(asset);
      setAnnotations([]);
      setRedoStack([]);
      setPhase("editing");
      await showMainWindowForEditing();
    } catch (error) {
      const message = describeFailure(error, t("Nao foi possivel abrir a imagem no editor."));
      setErrorMessage(message);
    }
  }

  async function confirmSelection(regionOverride?: Region) {
    if (!sourceCapture) {
      return;
    }

    const nextRegion =
      regionOverride
        ? regionOverride
        : selection && isValidRegion(selection)
          ? selection
        : createFullRegion(sourceCapture);

    try {
      const cropped = await cropCaptureAsset(
        sourceCapture,
        nextRegion,
        createCaptureName(settings.fileNamePrefix),
      );

      await exitCaptureWindow();
      setEditorCapture(cropped);
      setAnnotations([]);
      setRedoStack([]);
      setPhase("editing");
    } catch (error) {
      const message = describeFailure(error, t("Nao foi possivel aplicar o recorte."));
      setErrorMessage(message);
    }
  }

  function useFullCapture() {
    if (!sourceCapture) {
      return;
    }

    const fullRegion = createFullRegion(sourceCapture);
    setSelection(fullRegion);
    void confirmSelection(fullRegion);
  }

  function undoLastAnnotation() {
    setAnnotations((currentAnnotations) => {
      if (currentAnnotations.length === 0) {
        return currentAnnotations;
      }

      const removedAnnotation = currentAnnotations[currentAnnotations.length - 1];
      setRedoStack((currentRedo) => [...currentRedo, removedAnnotation]);
      return currentAnnotations.slice(0, -1);
    });
  }

  function redoLastAnnotation() {
    setRedoStack((currentRedo) => {
      if (currentRedo.length === 0) {
        return currentRedo;
      }

      const restoredAnnotation = currentRedo[currentRedo.length - 1];
      setAnnotations((currentAnnotations) => [...currentAnnotations, restoredAnnotation]);
      return currentRedo.slice(0, -1);
    });
  }

  function updateAnnotations(
    updater:
      | Annotation[]
      | ((currentAnnotations: Annotation[]) => Annotation[]),
  ) {
    setRedoStack([]);
    setAnnotations(updater);
  }

  function clearAnnotations() {
    setAnnotations([]);
    setRedoStack([]);
  }

  function updateSettings(nextValues: Partial<EditorSettings>) {
    if (nextValues.clipboard) {
      const clipboard = { ...DEFAULT_CLIPBOARD_CONFIG, ...nextValues.clipboard };
      return setClipboardHistoryConfig(clipboard).then(() => {
        mergeSettings({ ...nextValues, clipboard });
      }).catch((error) => setNotice(String(error)));
    }
    mergeSettings(nextValues);
  }

  function mergeSettings(nextValues: Partial<EditorSettings>) {
    if (nextValues.color && typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void emit(CAPTURE_OVERLAY_PREFERENCES_EVENT, { color: nextValues.color }).catch(() => undefined);
    }

    setPersistedSettings((currentSettings) => {
      const baseSettings = normalizeEditorSettings(currentSettings);

      const next = normalizeEditorSettings({
        ...baseSettings,
        ...nextValues,
        service: nextValues.service
          ? { ...baseSettings.service, ...nextValues.service }
          : baseSettings.service,
        clipboard: nextValues.clipboard
          ? { ...baseSettings.clipboard, ...nextValues.clipboard }
          : baseSettings.clipboard,
        shortcuts: nextValues.shortcuts
          ? {
              ...baseSettings.shortcuts,
              ...nextValues.shortcuts,
            }
          : baseSettings.shortcuts,
      });

      return next;
    });
  }

  function resetSettings() {
    void getClipboardHistoryConfig().then(async (current) => {
      const clipboard = {
        ...DEFAULT_CLIPBOARD_CONFIG,
        persistHistory: current.persistHistory,
        clearOnExit: current.clearOnExit,
      };
      await setClipboardHistoryConfig(clipboard);
      setPersistedSettings({
        ...defaultSettings,
        shortcuts: { ...defaultSettings.shortcuts },
        service: { ...defaultSettings.service },
        clipboard,
      });
      clearMessages();
      setNotice(t("Configurações restauradas para o padrão."));
    }).catch((error) => setNotice(String(error)));
  }

  async function syncServiceSettings(status: NativeServiceStatus) {
    setServiceStatus(status);
    setPersistedSettings((currentSettings) => {
      const normalized = normalizeEditorSettings(currentSettings);
      return {
        ...normalized,
        service: {
          launchAtLoginEnabled: status.launchAtLoginEnabled,
          serviceModeEnabled: status.serviceModeEnabled,
        },
      };
    });
  }

  async function setServiceModeEnabled(enabled: boolean) {
    if (!hasTauriRuntime()) {
      setErrorMessage(t("Modo servico so esta disponivel no app desktop."));
      return;
    }

    setServiceBusy(true);
    clearMessages();
    try {
      const status = await setServiceModeEnabledNative(enabled);
      await syncServiceSettings(status);
      setNotice(
        enabled
          ? t("Modo servico ativado. Fechar a janela principal mantem o app em background.")
          : t("Modo servico desativado."),
      );
    } catch (error) {
      setErrorMessage(describeFailure(error, t("Nao foi possivel atualizar o modo servico.")));
    } finally {
      setServiceBusy(false);
    }
  }

  async function setLaunchAtLoginEnabled(enabled: boolean) {
    if (!hasTauriRuntime()) {
      setErrorMessage(t("Inicializar com o sistema so esta disponivel no app desktop."));
      return;
    }

    setServiceBusy(true);
    clearMessages();
    try {
      const status = await setLaunchAtLoginEnabledNative(enabled);
      await syncServiceSettings(status);
      setNotice(
        enabled
          ? t("Inicializacao automatica ativada para este usuario.")
          : t("Inicializacao automatica desativada."),
      );
    } catch (error) {
      setErrorMessage(describeFailure(error, t("Nao foi possivel atualizar a inicializacao automatica.")));
    } finally {
      setServiceBusy(false);
    }
  }

  async function storeHistoryEntry(
    title: string,
    action: HistoryEntry["action"],
    dataUrl: string,
    width: number,
    height: number,
    source: CaptureAsset["source"],
    filePath?: string,
  ) {
    const historyEntry = await createHistoryEntry(
      title,
      action,
      source,
      dataUrl,
      width,
      height,
      filePath,
    );

    setHistory((currentHistory) => [historyEntry, ...currentHistory].slice(0, MAX_HISTORY_ITEMS));
  }

  async function copyTextToClipboard(text: string, fallbackMessage: string) {
    if (hasTauriRuntime()) {
      await copyTextToClipboardNative(text);
      return;
    }

    if (!navigator.clipboard?.writeText) {
      throw new Error(fallbackMessage);
    }
    await navigator.clipboard.writeText(text);
  }

  async function exportNativeSelectionCapture(asset: CaptureAsset) {
    if (!asset.filePath) {
      throw new Error(t("A captura selecionada nao possui um arquivo local exportavel."));
    }

    const saved = await saveCaptureFileNative(asset.filePath, `${asset.name}.png`);

    await storeHistoryEntry(
      saved.fileName,
      "saved",
      asset.dataUrl,
      asset.width,
      asset.height,
      asset.source,
      saved.path,
    );

    return saved;
  }

  async function exportCaptureResultToDisk(
    asset: CaptureAsset,
    nextAnnotations: Annotation[],
  ) {
    if (nextAnnotations.length === 0 && asset.filePath) {
      return await exportNativeSelectionCapture(asset);
    }

    const render = await renderComposition(asset, nextAnnotations);
    const bytes = Array.from(new Uint8Array(await render.blob.arrayBuffer()));
    const saved = await saveCaptureBytesNative(bytes, `${asset.name}.png`);

    await storeHistoryEntry(
      saved.fileName,
      "saved",
      render.dataUrl,
      render.width,
      render.height,
      asset.source,
      saved.path,
    );

    return saved;
  }

  async function saveCurrentComposition() {
    if (!editorCapture) {
      return;
    }

    try {
      await saveCaptureAsset(editorCapture, annotations);
    } catch (error) {
      const message = describeFailure(error, t("Nao foi possivel salvar a captura."));
      setErrorMessage(message);
    }
  }

  async function printCurrentComposition() {
    if (!editorCapture) {
      return;
    }

    try {
      const render = await renderComposition(editorCapture, annotations);
      await printCaptureImage(render.dataUrl, editorCapture.name);
      setNotice(t("Imagem enviada para impressao."));
    } catch (error) {
      setErrorMessage(
        describeFailure(error, t("Nao foi possivel imprimir a captura.")),
      );
    }
  }

  async function openCurrentInDefaultApp() {
    if (!editorCapture) {
      return;
    }

    try {
      const saved = await exportCaptureResultToDisk(editorCapture, annotations);

      if (hasTauriRuntime()) {
        await openPathWithDefaultAppNative(saved.path);
        setNotice(t("Captura aberta no aplicativo padrao."));
      } else {
        window.open(saved.path, "_blank", "noopener,noreferrer");
      }
    } catch (error) {
      setErrorMessage(
        describeFailure(error, t("Nao foi possivel abrir a captura em outro aplicativo.")),
      );
    }
  }

  async function copyCurrentComposition() {
    if (!editorCapture) {
      return;
    }

    try {
      await copyCaptureAsset(editorCapture, annotations);
    } catch (error) {
      const message = describeFailure(error, t("Nao foi possivel copiar a imagem."));
      setErrorMessage(message);
    }
  }

  async function startMonitorCapture() {
    if (captureInFlightRef.current || selectedMonitorId === null) {
      return;
    }

    captureInFlightRef.current = true;
    clearMessages();
    setPhase("capturing");
    logToTerminal("studio", "monitor capture start", { selectedMonitorId });

    try {
      await waitCaptureDelay();
      await prepareWindowForSystemCapture();
      const asset = await captureMonitorNative(selectedMonitorId, settings.fileNamePrefix);
      await restoreWindowAfterSystemCapture();
      setEditorCapture(asset);
      setAnnotations([]);
      setRedoStack([]);
      setPhase("editing");
    } catch (error) {
      await restoreWindowAfterSystemCapture();
      const message = describeFailure(
        error,
        t("Nao foi possivel capturar o monitor selecionado."),
      );
      setErrorMessage(message);
      setPhase("idle");
    } finally {
      captureInFlightRef.current = false;
    }
  }

  async function saveCaptureAsset(asset: CaptureAsset, nextAnnotations: Annotation[]) {
    const render = await renderComposition(asset, nextAnnotations);
    const filename = `${asset.name}.png`;

    downloadBlob(render.blob, filename);
    await storeHistoryEntry(
      filename,
      "saved",
      render.dataUrl,
      render.width,
      render.height,
      asset.source,
      asset.filePath,
    );
    setNotice(t("Imagem exportada como {0}.", filename));
  }

  async function copyCaptureAsset(asset: CaptureAsset, nextAnnotations: Annotation[]) {
    const render = await renderComposition(asset, nextAnnotations);

    if (hasTauriRuntime()) {
      const bytes = Array.from(new Uint8Array(await render.blob.arrayBuffer()));
      await copyImagePngToClipboardNative(bytes);
      await storeHistoryEntry(
        `${asset.name}.png`,
        "copied",
        render.dataUrl,
        render.width,
        render.height,
        asset.source,
        asset.filePath,
      );
      setNotice(t("Imagem copiada para o clipboard."));
      return;
    }

    if (!("ClipboardItem" in window) || !navigator.clipboard?.write) {
      throw new Error(t("Clipboard de imagem nao esta disponivel neste ambiente."));
    }

    const clipboardItem = new window.ClipboardItem({
      [render.blob.type]: render.blob,
    });

    await navigator.clipboard.write([clipboardItem]);
    await storeHistoryEntry(
      `${asset.name}.png`,
      "copied",
      render.dataUrl,
      render.width,
      render.height,
      asset.source,
      asset.filePath,
    );
    setNotice(t("Imagem copiada para o clipboard."));
  }

  function dataUrlToBytesArray(dataUrl: string) {
    const base64 = dataUrl.split(",")[1] ?? "";
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return Array.from(bytes);
  }

  function resolveHistoryEntryData(entry: HistoryEntry) {
    if (entry.filePath && hasTauriRuntime()) {
      return {
        dataUrl: convertFileSrc(entry.filePath),
        fromThumbnail: false,
      };
    }

    if (entry.dataUrl) {
      return {
        dataUrl: entry.dataUrl,
        fromThumbnail: false,
      };
    }

    if (entry.thumbnailDataUrl) {
      return {
        dataUrl: entry.thumbnailDataUrl,
        fromThumbnail: true,
      };
    }

    return null;
  }

  async function copyHistoryEntry(entry: HistoryEntry) {
    const resolved = resolveHistoryEntryData(entry);

    if (!resolved) {
      clearMessages();
      setErrorMessage(t("Dados da entrada nao estao disponiveis para copiar."));
      return;
    }

    clearMessages();

    try {
      const sourceAsset = await createCaptureFromDataUrl(
        resolved.dataUrl,
        entry.title,
        entry.source,
      );
      const dataUrl = sourceAsset.dataUrl;

      if (hasTauriRuntime()) {
        const bytes = dataUrlToBytesArray(dataUrl);
        await copyImagePngToClipboardNative(bytes);
        await storeHistoryEntry(
          entry.title,
          "copied",
          dataUrl,
          sourceAsset.width,
          sourceAsset.height,
          entry.source,
          entry.filePath,
        );
        setNotice(t("Imagem copiada para o clipboard."));
        return;
      }

      const blob = await (await fetch(dataUrl)).blob();
      if (!("ClipboardItem" in window) || !navigator.clipboard?.write) {
        throw new Error(t("Clipboard de imagem nao esta disponivel neste ambiente."));
      }

      const clipboardItem = new (window as any).ClipboardItem({ [blob.type]: blob });
      await (navigator as any).clipboard.write([clipboardItem]);
      await storeHistoryEntry(
        entry.title,
        "copied",
        dataUrl,
        sourceAsset.width,
        sourceAsset.height,
        entry.source,
        entry.filePath,
      );
      setNotice(t("Imagem copiada para o clipboard."));
    } catch (error) {
      setErrorMessage(describeFailure(error, t("Nao foi possivel copiar a imagem do historico.")));
    }
  }

  async function revealHistoryEntry(entry: HistoryEntry) {
    if (entry.filePath && hasTauriRuntime()) {
      try {
        await revealPathNative(entry.filePath);
        setNotice(t("Arquivo revelado na pasta."));
        return;
      } catch (err) {
        logToTerminal("studio", "direct file reveal failed, falling back to data export", {
          error: err instanceof Error ? err.message : String(err),
          filePath: entry.filePath,
        });
      }
    }

    const resolved = resolveHistoryEntryData(entry);

    if (!resolved) {
      setErrorMessage(t("Dados da entrada nao estao disponiveis para revelar."));
      return;
    }

    clearMessages();

    try {
      const { dataUrl, fromThumbnail } = resolved;

      if (!hasTauriRuntime()) {
        const blob = await (await fetch(dataUrl)).blob();
        downloadBlob(blob, entry.title);
        setNotice(t("Arquivo baixado no navegador."));
        return;
      }

      const bytes = dataUrlToBytesArray(dataUrl);
      const saved = await saveCaptureBytesNative(bytes, entry.title);
      await revealPathNative(saved.path);
      setNotice(
        fromThumbnail
          ? t("Arquivo revelado na pasta (origem: miniatura): {0}", saved.directory)
          : t("Arquivo revelado na pasta: {0}", saved.directory),
      );
    } catch (error) {
      setErrorMessage(describeFailure(error, t("Nao foi possivel revelar o arquivo do historico.")));
    }
  }

  async function openHistoryEntry(entry: HistoryEntry) {
    const resolved = resolveHistoryEntryData(entry);

    if (!resolved) {
      setErrorMessage(t("Dados da entrada nao estao disponiveis para abrir."));
      return;
    }

    clearMessages();

    try {
      const { dataUrl } = resolved;

      if (!hasTauriRuntime()) {
        window.open(dataUrl, "_blank", "noopener,noreferrer");
        setNotice(t("Captura aberta em nova aba."));
        return;
      }

      const bytes = dataUrlToBytesArray(dataUrl);
      const saved = await saveCaptureBytesNative(bytes, entry.title);

      await openPathWithDefaultAppNative(saved.path);
      setNotice(t("Captura aberta no aplicativo padrao."));
    } catch (error) {
      setErrorMessage(describeFailure(error, t("Nao foi possivel abrir o arquivo do historico.")));
    }
  }

  async function editHistoryEntry(entry: HistoryEntry) {
    const resolved = resolveHistoryEntryData(entry);

    if (!resolved) {
      setErrorMessage(t("Dados da entrada nao estao disponiveis para editar."));
      return;
    }

    clearMessages();

    try {
      const { dataUrl, fromThumbnail } = resolved;
      const asset = await createCaptureFromDataUrl(dataUrl, entry.title, entry.source);
      setEditorCapture(asset);
      setAnnotations([]);
      setRedoStack([]);
      setPhase("editing");
      setNotice(
        fromThumbnail
          ? t("Miniatura aberta no editor.")
          : t("Captura aberta no editor."),
      );
    } catch (error) {
      setErrorMessage(describeFailure(error, t("Nao foi possivel abrir a captura no editor.")));
    }
  }

  function deleteHistoryEntry(id: string) {
    setHistory((current) => current.filter((item) => item.id !== id));
    setNotice(t("Item removido do histórico."));
  }

  function clearAllHistory() {
    setHistory([]);
    setNotice(t("Histórico limpo."));
  }

  async function openCapturesFolder() {
    if (!hasTauriRuntime()) {
      setNotice(t("Pasta de capturas: Imagens/LuminaShot"));
      return;
    }
    try {
      const dummy = await saveCaptureBytesNative([0], "luminashot-folder-probe.tmp");
      await revealPathNative(dummy.path);
    } catch {
      setNotice(t("Pasta de capturas aberta."));
    }
  }

  async function openDebugLogFolder() {
    if (!hasTauriRuntime()) {
      setNotice(t("A pasta de logs está disponível no app desktop."));
      return;
    }

    clearMessages();
    try {
      const directory = await openDebugLogFolderNative();
      setNotice(t("Pasta de logs aberta: {0}", directory));
    } catch (error) {
      setErrorMessage(describeFailure(error, t("Não foi possível abrir a pasta de logs.")));
    }
  }

  return {
    activeTool,
    annotations,
    editorCapture,
    errorMessage,
    fileInputRef,
    history,
    linuxPortalIdentityStatus,
    linuxShortcutDiagnostics,
    monitors,
    notice,
    phase,
    redoStack,
    selection,
    selectedMonitorId,
    settings,
    serviceBusy,
    serviceStatus,
    sourceCapture,
    clearAnnotations,
    confirmSelection,
    copyCurrentComposition,
    openCurrentInDefaultApp,
    importFile,
    requestImport,
    redoLastAnnotation,
    resetStudio,
    saveCurrentComposition,
    setSelectedMonitorId,
    setActiveTool,
    setAnnotations: updateAnnotations,
    setSelection,
    startActiveWindowCapture,
    startFullscreenCapture,
    startMonitorCapture,
    startScreenCapture,
    startRecordingSelection,
    resetSettings,
    setLaunchAtLoginEnabled,
    setServiceModeEnabled,
    undoLastAnnotation,
    printCurrentComposition,
    updateSettings,
    useFullCapture,
    copyHistoryEntry,
    revealHistoryEntry,
    openHistoryEntry,
    editHistoryEntry,
    deleteHistoryEntry,
    clearAllHistory,
    openCapturesFolder,
    openDebugLogFolder,
    isClipboardModalOpen,
    setIsClipboardModalOpen,
    editImageFromDataUrl,
    setNotice,
  };
}
