import { t } from "../i18n";
import { invoke } from "@tauri-apps/api/core";
import { emit, emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { OverlayEditorStage } from "../features/studio/components/OverlayEditorStage";
import { SelectionStage } from "../features/studio/components/SelectionStage";
import { logToTerminal } from "../lib/debugLog";
import { DEFAULT_RECORDING_AUDIO, DEFAULT_RECORDING_COUNTDOWN_SECONDS, normalizeRecordingCountdownSeconds, normalizeRecordingFps, normalizeRecordingQuality } from "../lib/recordingPreferences";
import {
    CAPTURE_OVERLAY_BOOTSTRAPPED_EVENT,
    CAPTURE_OVERLAY_BOOTSTRAP_REQUEST_EVENT,
    CAPTURE_OVERLAY_CLOSE_EVENT,
    CAPTURE_OVERLAY_EDITOR_DRAFT_EVENT,
    CAPTURE_OVERLAY_EDITOR_STATE_EVENT,
    CAPTURE_OVERLAY_PREFERENCES_EVENT,
    CAPTURE_OVERLAY_READY_EVENT,
    CAPTURE_OVERLAY_RESULT_EVENT,
    CAPTURE_OVERLAY_SELECTION_EVENT,
    OVERLAY_HANDOFF_HEAD_START_MS,
    detectLinuxPlatform,
    detectWindowsPlatform,
    isCaptureOverlayWindow,
    listenForCaptureOverlayOpen,
} from "../lib/overlayWindow";
import type {
    Annotation,
    AnnotationTool,
    CaptureAsset,
    CaptureOverlayResult,
    EditorSettings,
    RecordingAudioOptions,
    Region,
} from "../types/luminashot";
import {
    createCaptureName,
    createFullRegion,
    cropCaptureAsset,
    isValidRegion,
    renderComposition,
} from "../utils/canvas";
import { isSelectionAnchorInViewport } from "../features/studio/components/selection/selectionGeometry";

interface OverlaySelectionMessage {
  region: Region | null;
  stage: "selecting" | "editing";
  sourceLabel: string;
  ts: number;
}

interface OverlayEditorStateMessage {
  annotations: Annotation[];
  color: string;
  sourceLabel: string;
  strokeWidth: number;
  tool: AnnotationTool | null;
  ts: number;
}

interface OverlayEditorDraftMessage {
  draft: Annotation | null;
  sourceLabel: string;
  ts: number;
}

function readPrefixFromQuery() {
  const params = new URLSearchParams(window.location.search);
  return params.get("prefix")?.trim() || "luminashot";
}

function readPreferredToolFromQuery(): AnnotationTool | null {
  const params = new URLSearchParams(window.location.search);
  const preferredTool = params.get("preferredTool");

  if (
    preferredTool === "rectangle" ||
    preferredTool === "arrow" ||
    preferredTool === "line" ||
    preferredTool === "circle" ||
    preferredTool === "pencil" ||
    preferredTool === "text" ||
    preferredTool === "highlight" ||
    preferredTool === "solid" ||
    preferredTool === "blur" ||
    preferredTool === "pixelate" ||
    preferredTool === "number"
  ) {
    return preferredTool;
  }

  return null;
}

function getPersistedEditorColor(): string {
  try {
    if (typeof window !== "undefined") {
      const raw = window.localStorage.getItem("luminashot:settings");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.color && typeof parsed.color === "string" && parsed.color.trim()) {
          return parsed.color.trim();
        }
      }
    }
  } catch {}
  return "#7C3AED";
}

function readSettingsFromQuery(): EditorSettings {
  const params = new URLSearchParams(window.location.search);
  const strokeWidth = Number(params.get("strokeWidth"));
  const persistedColor = getPersistedEditorColor();

  return {
    captureDelaySeconds: 0,
    color: params.get("color")?.trim() || persistedColor,
    debug: true,
    fileNamePrefix: readPrefixFromQuery(),
    service: {
      launchAtLoginEnabled: true,
      serviceModeEnabled: true,
    },
    shortcuts: {
      captureRegion: "PrintScreen",
      captureFullscreen: "Ctrl+Shift+S",
      captureMonitor: "Ctrl+Shift+M",
    },
    strokeWidth: Number.isFinite(strokeWidth) && strokeWidth > 0 ? strokeWidth : 6,
  };
}

function readCaptureFromQuery(): CaptureAsset | null {
  const params = new URLSearchParams(window.location.search);
  const imagePath = params.get("imagePath");
  const filePath = params.get("filePath")?.trim() || undefined;
  const width = Number(params.get("width"));
  const height = Number(params.get("height"));
  const virtualX = Number(params.get("virtualX"));
  const virtualY = Number(params.get("virtualY"));
  const cursorXRaw = params.get("cursorX");
  const cursorYRaw = params.get("cursorY");
  const cursorX =
    cursorXRaw !== null && cursorXRaw !== "" && Number.isFinite(Number(cursorXRaw))
      ? Number(cursorXRaw)
      : undefined;
  const cursorY =
    cursorYRaw !== null && cursorYRaw !== "" && Number.isFinite(Number(cursorYRaw))
      ? Number(cursorYRaw)
      : undefined;
  const id = params.get("captureId");
  const createdAt = params.get("createdAt");
  const mode = params.get("mode");
  const name = params.get("name");

  if (
    !imagePath ||
    !id ||
    !createdAt ||
    !name ||
    Number.isNaN(width) ||
    Number.isNaN(height) ||
    Number.isNaN(virtualX) ||
    Number.isNaN(virtualY) ||
    !mode
  ) {
    return null;
  }

  return {
    id,
    createdAt,
    cursorX,
    cursorY,
    dataUrl: imagePath,
    filePath,
    width,
    height,
    mode: mode as CaptureAsset["mode"],
    name,
    source: "native-desktop",
    virtualX,
    virtualY,
  };
}

function parseViewport(raw: string): Region | undefined {
  const values = raw.split(",").map(Number);
  if (values.length !== 4 || !values.every(Number.isSafeInteger)) return undefined;
  const [x, y, width, height] = values;
  if (x < 0 || y < 0 || width <= 0 || height <= 0) return undefined;
  return { x, y, width, height };
}

function readViewportFromQuery() {
  return parseViewport(new URLSearchParams(window.location.search).get("viewport") ?? "");
}

function readViewportsFromQuery() {
  const raw = new URLSearchParams(window.location.search).get("viewports");
  return raw?.split(";").map(parseViewport).filter((viewport) => viewport !== undefined);
}

function readRecordingAudioFromQuery(): RecordingAudioOptions {
  const params = new URLSearchParams(window.location.search);
  return {
    microphone: params.get("recordingMicrophone") === "1",
    systemAudio: params.get("recordingSystemAudio") === "1",
  };
}

// On Wayland, hiding a fullscreen overlay requires special care to release grabs
async function safeHideOverlay() {
  const currentWindow = getCurrentWebviewWindow();

  if (!detectLinuxPlatform()) {
    // The desktop-spanning Windows overlay is borderless, never fullscreen.
    await currentWindow.hide();
    return;
  }

  if (detectLinuxPlatform()) {
    try {
      logToTerminal("overlay-app", "invoking linux_unfullscreen_and_hide_window", {
        label: currentWindow.label,
      });
      await invoke("linux_unfullscreen_and_hide_window", {
        windowLabel: currentWindow.label,
      });
      return;
    } catch (error) {
      logToTerminal("overlay-app", "linux_unfullscreen_and_hide_window failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  try {
    const isFullscreen = await currentWindow.isFullscreen();
    if (isFullscreen) {
      await currentWindow.setFullscreen(false);
      // Small delay to let Wayland process the fullscreen exit
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 16);
      });
    }
  } catch (error) {
    logToTerminal("overlay-app", "fullscreen exit failed during safe hide", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  await currentWindow.hide();
}

function getInitialWindowLabel(): string {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    try {
      return getCurrentWebviewWindow().label;
    } catch {
      // ignore
    }
  }
  return "";
}

export function CaptureOverlayApp() {
  const [recordingStarting, setRecordingStarting] = useState(false);
  const [recordingAudio, setRecordingAudio] = useState(readRecordingAudioFromQuery);
  const [recordingQuality, setRecordingQuality] = useState(() => normalizeRecordingQuality(new URLSearchParams(window.location.search).get("recordingQuality")));
  const [recordingFps, setRecordingFps] = useState(() => normalizeRecordingFps(Number(new URLSearchParams(window.location.search).get("recordingFps"))));
  const [recordingCountdownSeconds, setRecordingCountdownSeconds] = useState(() => {
    const seconds = new URLSearchParams(window.location.search).get("recordingCountdownSeconds");
    return normalizeRecordingCountdownSeconds(Number(seconds ?? DEFAULT_RECORDING_COUNTDOWN_SECONDS));
  });
  const [recordingIntent, setRecordingIntent] = useState(() => new URLSearchParams(window.location.search).get("recordingIntent") === "1");
  const recordingStartingRef = useRef(false);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [, setRedoStack] = useState<Annotation[]>([]);
  const [capture, setCapture] = useState<CaptureAsset | null>(() => readCaptureFromQuery());
  const [selection, setSelection] = useState<Region | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fileNamePrefix, setFileNamePrefix] = useState(() => readPrefixFromQuery());
  const [preferredTool, setPreferredTool] = useState<AnnotationTool | null>(() => readPreferredToolFromQuery());
  const [sessionToken, setSessionToken] = useState(0);
  const [stage, setStage] = useState<"selecting" | "editing">("selecting");
  const [isSessionActive, setIsSessionActive] = useState<boolean>(() => Boolean(readCaptureFromQuery()));
  const isSessionActiveRef = useRef(isSessionActive);
  isSessionActiveRef.current = isSessionActive;
  // In-progress annotation from another monitor, mirrored live while dragging.
  const [remoteDraft, setRemoteDraft] = useState<Annotation | null>(null);
  const [settings, setSettings] = useState<EditorSettings>(() => readSettingsFromQuery());
  const [sessionViewport, setSessionViewport] = useState(readViewportFromQuery);
  const [sessionViewports, setSessionViewports] = useState(readViewportsFromQuery);
  const windowLabelRef = useRef<string>(getInitialWindowLabel());
  const applyingRemoteEditorStateRef = useRef(false);
  const lastOpenCaptureIdRef = useRef<string | null>(null);
  const readyCaptureIdRef = useRef<string | null>(null);
  // Mirror of `stage` for the event listeners (registered once, so their
  // closures would otherwise see the initial value forever).
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const preferredToolRef = useRef(preferredTool);
  preferredToolRef.current = preferredTool;
  const [hasSelectedAnnotation, setHasSelectedAnnotation] = useState(false);
  const hasSelectedAnnotationRef = useRef(false);
  hasSelectedAnnotationRef.current = hasSelectedAnnotation;

  // The overlay document owns these classes for its entire lifetime. Keeping
  // them on the root prevents a one-frame dark background when the selection
  // component is replaced by the annotation component.
  useLayoutEffect(() => {
    document.documentElement.classList.add("capture-overlay-active");
    document.body.classList.add("capture-overlay-open");

    return () => {
      document.documentElement.classList.remove("capture-overlay-active");
      document.body.classList.remove("capture-overlay-open");
    };
  }, []);

  function reportCaptureImageLoaded(image: HTMLImageElement) {
    if (!capture || readyCaptureIdRef.current === capture.id) {
      return;
    }
    if (image.naturalWidth !== capture.width || image.naturalHeight !== capture.height) {
      logToTerminal("overlay-app", "capture image dimensions do not match", { captureId: capture.id });
      return;
    }
    readyCaptureIdRef.current = capture.id;
    void emit(CAPTURE_OVERLAY_READY_EVENT, {
      captureId: capture.id,
      sourceLabel: windowLabelRef.current,
      ts: Date.now(),
    }).catch((error) => {
      logToTerminal("overlay-app", "emit overlay-ready failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  const viewport = useMemo(() => {
    if (!capture) {
      return null;
    }

    return sessionViewport ?? {
      x: 0,
      y: 0,
      width: capture.width,
      height: capture.height,
    };
  }, [capture, sessionViewport]);

  // One frozen image remains mounted across selecting -> editing. Previously
  // each stage owned another <img>, so the browser briefly exposed the dark
  // document while replacing and decoding an identical image.
  const persistentBackgroundStyle = useMemo(() => {
    if (!capture || !viewport) {
      return undefined;
    }

    return {
      height: `${(capture.height / viewport.height) * 100}%`,
      left: `${(-viewport.x / viewport.width) * 100}%`,
      top: `${(-viewport.y / viewport.height) * 100}%`,
      width: `${(capture.width / viewport.width) * 100}%`,
    } as const;
  }, [capture, viewport]);

  useEffect(() => {
    logToTerminal("overlay-app", "capture viewport applied", {
      captureId: capture?.id,
      label: windowLabelRef.current,
      viewport,
    });
  }, [capture?.id, viewport]);

  useEffect(() => {
    function syncFreshColor() {
      const fresh = getPersistedEditorColor();
      setSettings((current) => (current.color === fresh ? current : { ...current, color: fresh }));
    }

    function handleStorage(e: StorageEvent) {
      if (e.key === "luminashot:settings" && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed?.color && typeof parsed.color === "string") {
            setSettings((current) => ({ ...current, color: parsed.color.trim() }));
          }
        } catch {}
      }
    }

    window.addEventListener("storage", handleStorage);
    window.addEventListener("focus", syncFreshColor);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("focus", syncFreshColor);
    };
  }, []);

  useEffect(() => {
    if (!isSessionActive) {
      return;
    }
    const fresh = getPersistedEditorColor();
    setSettings((current) => (current.color === fresh ? current : { ...current, color: fresh }));
    if (typeof window !== "undefined") {
      window.focus();
    }
  }, [isSessionActive]);

  useEffect(() => {
    function handleGlobalKeyDown(event: KeyboardEvent) {
      if (!isSessionActiveRef.current) {
        return;
      }
      if (event.key === "Escape") {
        if (event.target instanceof HTMLElement) {
          const tagName = event.target.tagName.toLowerCase();
          if (tagName === "input" || tagName === "textarea" || event.target.isContentEditable) {
            return;
          }
        }
        event.preventDefault();
        event.stopPropagation();

        if (stageRef.current === "editing" && hasSelectedAnnotationRef.current) {
          return;
        }

        if (stageRef.current === "editing" && preferredToolRef.current !== null) {
          setPreferredTool(null);
          return;
        }

        void handleCancel();
      }
    }

    window.addEventListener("keydown", handleGlobalKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown, true);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }

    let disposed = false;
    const cleanupFns: Array<() => void> = [];

    const announceBootstrapped = () => emitTo("main", CAPTURE_OVERLAY_BOOTSTRAPPED_EVENT, {
      sourceLabel: windowLabelRef.current,
    }).catch((error) => {
      logToTerminal("overlay-app", "emit overlay-bootstrapped failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });

    const label = windowLabelRef.current;
    const bootstrapRequestListener = listen(CAPTURE_OVERLAY_BOOTSTRAP_REQUEST_EVENT, () => {
      // Wait for both listeners before acknowledging a probe from the opener.
      void listenersReady.then(() => { if (!disposed) void announceBootstrapped(); })
        .catch(() => undefined); // Registration failures are logged below.
    }, { target: { kind: "WebviewWindow", label } });
    const preferencesListener = listen<{ color?: string }>(CAPTURE_OVERLAY_PREFERENCES_EVENT, (event) => {
      const nextColor = event.payload?.color?.trim();
      if (!disposed && nextColor) {
        setSettings((current) => ({ ...current, color: nextColor }));
      }
    });
    const openListener = listenForCaptureOverlayOpen(label, (event) => {
      if (disposed) {
        return;
      }

      // Keep session initialization idempotent for repeated delivery.
      if (lastOpenCaptureIdRef.current === event.payload.capture.id) {
        return;
      }
      lastOpenCaptureIdRef.current = event.payload.capture.id;

      logToTerminal("overlay-app", "overlay-open event received", {
        captureId: event.payload.capture.id,
        label,
        viewport: event.payload.viewport,
      });

      // IPC events are outside React's discrete event handling. A concurrent
      // update in a hidden WebView2 renderer may wait for a future paint, but
      // the opener is waiting for this commit before it will show the window.
      // Commit now so the image starts loading while the native window is hidden.
      flushSync(() => {
        const activeColor = event.payload.color?.trim() || getPersistedEditorColor();
        setFileNamePrefix(event.payload.fileNamePrefix);
        setPreferredTool(null);
        setSettings({
          captureDelaySeconds: 0,
          color: activeColor,
          debug: true,
          fileNamePrefix: event.payload.fileNamePrefix,
          service: {
            launchAtLoginEnabled: true,
            serviceModeEnabled: true,
          },
          shortcuts: {
            captureRegion: "PrintScreen",
            captureFullscreen: "Ctrl+Shift+S",
            captureMonitor: "Ctrl+Shift+M",
          },
          strokeWidth: event.payload.strokeWidth,
        });
        setIsSessionActive(true);
        setSessionViewport(event.payload.viewport);
        setSessionViewports(event.payload.viewports);
        setRecordingAudio(event.payload.recordingAudio ?? DEFAULT_RECORDING_AUDIO);
        setRecordingQuality(normalizeRecordingQuality(event.payload.recordingQuality));
        setRecordingFps(normalizeRecordingFps(event.payload.recordingFps));
        setRecordingCountdownSeconds(normalizeRecordingCountdownSeconds(event.payload.recordingCountdownSeconds));
        setRecordingIntent(event.payload.recordingIntent === true);
        resetOverlayState(event.payload.capture);
      });
    });
    const registerCleanup = (unlisten: () => void) => {
      if (disposed) unlisten();
      else cleanupFns.push(unlisten);
    };
    const listenersReady = Promise.all([
      bootstrapRequestListener.then(registerCleanup),
      openListener.then(registerCleanup),
      preferencesListener.then(registerCleanup),
    ]);
    void listenersReady.then(() => {
      if (disposed) return;
      // A warmed native window is usable only once this listener is installed.
      void announceBootstrapped();
    }).catch((error) => {
      logToTerminal("overlay-app", "failed to register overlay-open listener", {
        error: error instanceof Error ? error.message : String(error),
      });
    });

    void listen<OverlaySelectionMessage>(CAPTURE_OVERLAY_SELECTION_EVENT, (event) => {
      if (disposed) {
        return;
      }

      const payload = event.payload;
      if (!payload || payload.sourceLabel === windowLabelRef.current) {
        return;
      }

      if (payload.stage === "editing") {
        // Another monitor entered editing: join it so the part of the
        // selection on this screen can be annotated too. The host keeps the
        // toolbar; annotations are mirrored via the editor-state event.
        // While already editing this is a live crop-resize from a sibling —
        // only the region changes, annotations arrive via editor-state.
        setSelection(payload.region);

        if (stageRef.current !== "editing") {
          setAnnotations([]);
          setRedoStack([]);
          setRemoteDraft(null);
          setPreferredTool(null);
          setStage("editing");
        }
        return;
      }

      setSelection(payload.region);
      setStage("selecting");
    }).then((unlisten) => {
      cleanupFns.push(unlisten);
    }).catch((error) => {
      logToTerminal("overlay-app", "failed to register overlay-selection listener", {
        error: error instanceof Error ? error.message : String(error),
      });
    });

    void listen<OverlayEditorStateMessage>(CAPTURE_OVERLAY_EDITOR_STATE_EVENT, (event) => {
      if (disposed) {
        return;
      }

      const payload = event.payload;
      if (!payload || payload.sourceLabel === windowLabelRef.current) {
        return;
      }

      applyingRemoteEditorStateRef.current = true;
      setAnnotations(payload.annotations);
      setPreferredTool(payload.tool);
      setSettings((currentSettings) => ({
        ...currentSettings,
        color: payload.color,
        strokeWidth: payload.strokeWidth,
      }));
    }).then((unlisten) => {
      cleanupFns.push(unlisten);
    }).catch((error) => {
      logToTerminal("overlay-app", "failed to register editor-state listener", {
        error: error instanceof Error ? error.message : String(error),
      });
    });

    void listen<OverlayEditorDraftMessage>(CAPTURE_OVERLAY_EDITOR_DRAFT_EVENT, (event) => {
      if (disposed) {
        return;
      }

      const payload = event.payload;
      if (!payload || payload.sourceLabel === windowLabelRef.current) {
        return;
      }

      setRemoteDraft(payload.draft);
    }).then((unlisten) => {
      cleanupFns.push(unlisten);
    }).catch((error) => {
      logToTerminal("overlay-app", "failed to register editor-draft listener", {
        error: error instanceof Error ? error.message : String(error),
      });
    });

    void listen(CAPTURE_OVERLAY_CLOSE_EVENT, () => {
      if (disposed) {
        return;
      }

      setIsSessionActive(false);

      // No paint-wait here: the main window hides overlays in parallel, and
      // once this window is hidden rAF stops firing — a parked waitForNextPaint
      // would resume only when the NEXT session shows the window, and its
      // pending safeHideOverlay would then kill the fresh overlay. Stale-frame
      // ghosts are prevented by the ready-gate on the show side instead.
      void safeHideOverlay().then(() => {
        resetOverlayState(null);
      });
    }).then((unlisten) => {
      cleanupFns.push(unlisten);
    }).catch((error) => {
      logToTerminal("overlay-app", "failed to register overlay-close listener", {
        error: error instanceof Error ? error.message : String(error),
      });
    });

    return () => {
      disposed = true;
      for (const cleanup of cleanupFns) {
        cleanup();
      }
    };
  }, []);

  // Mirrors annotations and tool settings to the sibling overlays while
  // editing, so a selection spanning monitors can be annotated from any of
  // them. The ref breaks the echo: state applied from a remote message must
  // not be broadcast back.
  useEffect(() => {
    if (stage !== "editing") {
      return;
    }

    if (applyingRemoteEditorStateRef.current) {
      applyingRemoteEditorStateRef.current = false;
      return;
    }

    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }

    void emit(CAPTURE_OVERLAY_EDITOR_STATE_EVENT, {
      annotations,
      color: settings.color,
      sourceLabel: windowLabelRef.current,
      strokeWidth: settings.strokeWidth,
      tool: preferredTool,
      ts: Date.now(),
    } satisfies OverlayEditorStateMessage).catch((error) => {
      logToTerminal("overlay-app", "broadcast editor state failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, [stage, annotations, preferredTool, settings.color, settings.strokeWidth]);

  // Live preview across monitors: the in-progress annotation is broadcast on
  // every change (already rAF-throttled by the editor) so the other screens
  // draw it while the user is still dragging.
  function handleEditorDraftChange(draft: Annotation | null) {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }

    void emit(CAPTURE_OVERLAY_EDITOR_DRAFT_EVENT, {
      draft,
      sourceLabel: windowLabelRef.current,
      ts: Date.now(),
    } satisfies OverlayEditorDraftMessage).catch((error) => {
      logToTerminal("overlay-app", "broadcast editor draft failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  function broadcastSelection(nextSelection: Region | null) {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }

    void emit(CAPTURE_OVERLAY_SELECTION_EVENT, {
      region: nextSelection,
      sourceLabel: windowLabelRef.current,
      stage: "selecting",
      ts: Date.now(),
    } satisfies OverlaySelectionMessage).catch((error) => {
      logToTerminal("overlay-app", "broadcast selection failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  function handleSelectionChange(next: Region | null) {
    setSelection(next);
    broadcastSelection(next);
  }

  // Crop-resize from the editor's border handles: same broadcast as
  // beginEditing so the sibling overlays track the new region live.
  function handleEditorSelectionChange(next: Region) {
    setSelection(next);

    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }

    void emit(CAPTURE_OVERLAY_SELECTION_EVENT, {
      region: next,
      sourceLabel: windowLabelRef.current,
      stage: "editing",
      ts: Date.now(),
    } satisfies OverlaySelectionMessage).catch((error) => {
      logToTerminal("overlay-app", "broadcast editor selection failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  function resetOverlayState(nextCapture: CaptureAsset | null = null) {
    setAnnotations([]);
    setRedoStack([]);
    setRemoteDraft(null);
    setCapture(nextCapture);
    setSelection(null);
    setErrorMessage(null);
    setStage("selecting");
    setPreferredTool(null);
    setHasSelectedAnnotation(false);
    hasSelectedAnnotationRef.current = false;
    setSessionToken((currentValue) => currentValue + 1);
  }

  async function closeOverlayWithResult(payload: CaptureOverlayResult) {
    if (recordingStartingRef.current && payload.status !== "recording") return;
    setIsSessionActive(false);
    logToTerminal("overlay-app", "closing overlay with result", payload);

    // Hand the result to the main window first so it begins surfacing behind
    // the still-visible overlay. Unmapping the overlay before the main window
    // is on its way up flashes the desktop between the two.
    try {
      await emitTo("main", CAPTURE_OVERLAY_RESULT_EVENT, payload);
    } catch (error) {
      logToTerminal("overlay-app", "emit overlay result failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const isAnnotationHandoff =
      payload.status === "confirmed" &&
      (payload.action === "annotate-rectangle" ||
        payload.action === "annotate-arrow" ||
        payload.action === "annotate-text" ||
        payload.action === "print");

    if (isAnnotationHandoff) {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, OVERLAY_HANDOFF_HEAD_START_MS);
      });
    }

    // Hide while the capture is still on screen — clearing state first would
    // paint a blank frame the user can see. Siblings hide via the close event;
    // the ready-gate on the next show prevents stale-frame ghosts.
    try {
      await emit(CAPTURE_OVERLAY_CLOSE_EVENT, { ts: Date.now() });
    } catch (error) {
      logToTerminal("overlay-app", "broadcast close failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    await safeHideOverlay();

    if (detectLinuxPlatform()) {
      // Wayland needs to finish releasing its grabs. Hidden Windows timers
      // can be throttled and must not delay clearing the previous session.
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 8);
      });
    }

    // Clear selection, annotations, and reset capture.
    resetOverlayState(null);
  }

  async function handleCancel() {
    await closeOverlayWithResult({ status: "cancelled" });
  }

  async function handleStartRecording(options: RecordingAudioOptions) {
    if (!selection || !capture || recordingStartingRef.current) return;
    if (selection.width < 64 || selection.height < 64) {
      setErrorMessage(t("Selecione uma área de pelo menos 64 × 64 pixels para gravar."));
      return;
    }

    recordingStartingRef.current = true;
    setRecordingStarting(true);
    setErrorMessage(null);
    try {
      await invoke("start_screen_recording", {
        request: {
          ...selection,
          ...options,
          ...(detectLinuxPlatform() ? { captureId: capture.id } : {}),
          quality: recordingQuality,
          fps: recordingFps,
          countdownSeconds: recordingCountdownSeconds,
          x: Math.round(selection.x + capture.virtualX),
          y: Math.round(selection.y + capture.virtualY),
        },
      });
      await closeOverlayWithResult({ status: "recording" });
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      recordingStartingRef.current = false;
      setRecordingStarting(false);
    }
  }

  async function captureSelectionRegion(
    regionOverride?: Region,
  ) {
    if (!capture) {
      return null;
    }

    const nextRegion =
      regionOverride
        ? regionOverride
        : selection && isValidRegion(selection)
          ? selection
          : createFullRegion(capture);

    try {
      const croppedCapture = await cropCaptureAsset(
        capture,
        nextRegion,
        createCaptureName(fileNamePrefix),
      );

      return { croppedCapture, nextRegion };
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : t("Nao foi possivel capturar a regiao selecionada.");

      setErrorMessage(message);
      logToTerminal("overlay-app", "capture region failed", { message });
      return null;
    }
  }

  function handleConfirm(regionOverride?: Region) {
    beginEditing(null, regionOverride);
  }

  async function handleCopy(regionOverride?: Region) {
    await completeWithAction("copy", regionOverride);
  }

  async function handleSave(regionOverride?: Region) {
    await completeWithAction("save", regionOverride);
  }

  async function handleCopyPath(regionOverride?: Region) {
    await completeWithAction("copy-path", regionOverride);
  }

  async function handleReveal(regionOverride?: Region) {
    await completeWithAction("reveal", regionOverride);
  }

  async function completeWithAction(
    action: "copy" | "save" | "copy-path" | "reveal" | "print" | "open-app",
    regionOverride?: Region,
  ) {
    const asset =
      stage === "editing"
        ? await composeEditedCapture()
        : ((await captureSelectionRegion(regionOverride))?.croppedCapture ?? null);

    if (!asset) {
      return;
    }

    await closeOverlayWithResult({ action, asset, status: "confirmed" });
  }

  function beginEditing(tool: AnnotationTool | null, regionOverride?: Region) {
    if (!capture) {
      return;
    }

    const nextRegion =
      regionOverride ??
      (selection && isValidRegion(selection) ? selection : createFullRegion(capture));

    void emit(CAPTURE_OVERLAY_SELECTION_EVENT, {
      region: nextRegion,
      sourceLabel: windowLabelRef.current,
      stage: "editing",
      ts: Date.now(),
    } satisfies OverlaySelectionMessage).catch((error) => {
      logToTerminal("overlay-app", "broadcast editing stage failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });

    setPreferredTool(tool);
    setSelection(nextRegion);
    setAnnotations([]);
    setRedoStack([]);
    setErrorMessage(null);
    setStage("editing");
  }

  /**
   * Builds the final asset from the original capture: a client-side crop, so
   * the exported pixels are exactly what the user saw on screen, plus the
   * annotation layer when present.
   */
  async function composeEditedCapture(): Promise<CaptureAsset | null> {
    if (!capture || !selection) {
      return null;
    }

    try {
      const cropped = await cropCaptureAsset(
        capture,
        selection,
        createCaptureName(fileNamePrefix),
      );

      if (annotations.length === 0) {
        return cropped;
      }

      const render = await renderComposition(cropped, annotations);

      return {
        ...cropped,
        dataUrl: render.dataUrl,
        filePath: undefined,
        height: render.height,
        width: render.width,
      } satisfies CaptureAsset;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : t("Nao foi possivel finalizar a imagem anotada.");

      setErrorMessage(message);
      return null;
    }
  }

  function handleColorChange(color: string) {
    setSettings((currentSettings) => ({
      ...currentSettings,
      color,
    }));

    try {
      const raw = window.localStorage.getItem("luminashot:settings");
      if (raw) {
        const parsed = JSON.parse(raw);
        parsed.color = color;
        window.localStorage.setItem("luminashot:settings", JSON.stringify(parsed));
      }
    } catch {}

    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void emit(CAPTURE_OVERLAY_PREFERENCES_EVENT, { color }).catch((error) => {
        logToTerminal("overlay-app", "emit overlay-preferences failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
  }

  function handleStrokeWidthChange(strokeWidth: number) {
    setSettings((currentSettings) => ({
      ...currentSettings,
      strokeWidth: Math.max(2, Math.min(18, Math.round(strokeWidth))),
    }));
  }

  function handleUndo() {
    setAnnotations((currentAnnotations) => {
      if (currentAnnotations.length === 0) {
        return currentAnnotations;
      }

      const removed = currentAnnotations[currentAnnotations.length - 1];
      setRedoStack((currentRedo) => [...currentRedo, removed]);
      return currentAnnotations.slice(0, -1);
    });
  }

  function handleRedo() {
    setRedoStack((currentRedo) => {
      if (currentRedo.length === 0) {
        return currentRedo;
      }

      const restored = currentRedo[currentRedo.length - 1];
      setAnnotations((currentAnnotations) => [...currentAnnotations, restored]);
      return currentRedo.slice(0, -1);
    });
  }

  function handleClear() {
    setAnnotations([]);
    setRedoStack([]);
  }

  function handleAnnotationsChange(
    updater:
      | Annotation[]
      | ((currentAnnotations: Annotation[]) => Annotation[]),
  ) {
    setRedoStack([]);
    setAnnotations(updater);
  }

  async function handlePrint() {
    if (stage !== "editing") {
      return;
    }

    await completeWithAction("print");
  }

  async function handleOpenInApp() {
    if (stage !== "editing") {
      return;
    }

    await completeWithAction("open-app");
  }

  function handleSelectFull() {
    if (!capture) {
      return;
    }

    const fullRegion = createFullRegion(capture);
    beginEditing(null, fullRegion);
  }

  if (!isSessionActive || !capture || !viewport) {
    return (
      <main
        className="overlay-loading-screen"
        tabIndex={-1}
      />
    );
  }

  const showsEditorToolbar = selection
    ? isSelectionAnchorInViewport(selection, viewport, sessionViewports)
    : false;
  const supportsRecording = (detectWindowsPlatform() || detectLinuxPlatform()) && isCaptureOverlayWindow(windowLabelRef.current);

  const activeStage = stage === "editing" && selection ? (
    <OverlayEditorStage
        activeTool={preferredTool}
        annotations={annotations}
        errorMessage={errorMessage}
        isToolbarHost={showsEditorToolbar}
        key={`overlay-stage-${sessionToken}-${capture.id}`}
        onAnnotationsChange={handleAnnotationsChange}
        onDraftChange={handleEditorDraftChange}
        remoteDraft={remoteDraft}
        onCancel={() => void handleCancel()}
        onClear={handleClear}
        onColorChange={handleColorChange}
        onCopy={() => void handleCopy()}
        onCopyPath={() => void handleCopyPath()}
        onOpenInApp={() => void handleOpenInApp()}
        onPrint={() => void handlePrint()}
        onStartRecording={supportsRecording ? (options) => void handleStartRecording(options) : undefined}
        recordingAudio={recordingAudio}
        recordingIntent={recordingIntent}
        recordingStarting={recordingStarting}
        onRedo={handleRedo}
        onReveal={() => void handleReveal()}
        onSave={() => void handleSave()}
        onSelectedAnnotationChange={setHasSelectedAnnotation}
        onSelectionChange={handleEditorSelectionChange}
        onStrokeWidthChange={handleStrokeWidthChange}
        onToolChange={setPreferredTool}
        onUndo={handleUndo}
        selection={selection}
        settings={settings}
        sourceCapture={capture}
        viewport={viewport}
    />
  ) : (
    <SelectionStage
      capture={capture}
      key={`overlay-stage-${sessionToken}-${capture.id}`}
      onCancel={() => void handleCancel()}
      onConfirm={handleConfirm}
      onCopy={() => void handleCopy()}
      onCopyPath={() => void handleCopyPath()}
      onReveal={() => void handleReveal()}
      onSave={() => void handleSave()}
      onSelectFull={handleSelectFull}
      onSelectionChange={handleSelectionChange}
      selection={selection}
      viewport={viewport}
      viewports={sessionViewports}
      recordingAvailable={supportsRecording}
      recordingIntent={recordingIntent}
    />
  );

  return (
    <>
      <img
        alt={t("Captura congelada")}
        crossOrigin="anonymous"
        decoding="sync"
        className="flameshot-background flameshot-background--persistent"
        draggable={false}
        key={capture.id}
        onLoad={(event) => reportCaptureImageLoaded(event.currentTarget)}
        onError={() => logToTerminal("overlay-app", "capture image could not be loaded", { captureId: capture.id })}
        src={capture.dataUrl}
        style={persistentBackgroundStyle}
      />
      {activeStage}
    </>
  );
}
