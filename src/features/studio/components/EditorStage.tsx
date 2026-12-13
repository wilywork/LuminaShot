import { t } from "../../../i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  Annotation,
  AnnotationTool,
  CaptureAsset,
  EditorSettings,
  HistoryEntry,
  LinuxPortalIdentityStatus,
  LinuxShortcutDiagnostics,
  NativeMonitorInfo,
  NativeServiceStatus,
} from "../../../types/luminashot";
import { normalizeRegion, renderEditorCanvas } from "../../../utils/canvas";
import { OverlayToolbarButton } from "./OverlayToolbarButton";
import { TopBar } from "./TopBar";
import { SettingsModal } from "./SettingsModal";
import { RecentHistoryList } from "./RecentHistoryList";
import { HistoryModal } from "./HistoryModal";

export interface EditorStageProps {
  activeTool: AnnotationTool;
  annotations: Annotation[];
  capture: CaptureAsset;
  history: HistoryEntry[];
  linuxPortalIdentityStatus?: LinuxPortalIdentityStatus | null;
  linuxShortcutDiagnostics?: LinuxShortcutDiagnostics | null;
  monitors?: NativeMonitorInfo[];
  notice?: string | null;
  onAnnotationsChange: (
    updater:
      | Annotation[]
      | ((currentAnnotations: Annotation[]) => Annotation[]),
  ) => void;
  onBack?: () => void;
  onClear: () => void;
  onCopy: () => void;
  onHistoryClear?: () => void;
  onHistoryCopy?: (entry: HistoryEntry) => void;
  onHistoryDelete?: (id: string) => void;
  onHistoryEdit?: (entry: HistoryEntry) => void;
  onHistoryReveal?: (entry: HistoryEntry) => void;
  onNewCapture: () => void;
  onOpenCapturesFolder?: () => void;
  onOpenDebugLogFolder?: () => void;
  onOpenInApp: () => void;
  onPrint: () => void;
  onRedo: () => void;
  onResetSettings?: () => void;
  onSave: () => void;
  onSelectedMonitorChange?: (monitorId: number) => void;
  onSetLaunchAtLoginEnabled?: (enabled: boolean) => void;
  onSetServiceModeEnabled?: (enabled: boolean) => void;
  onToolChange: (tool: AnnotationTool) => void;
  onUndo: () => void;
  onUpdateSettings: (nextValues: Partial<EditorSettings>) => void;
  redoCount: number;
  selectedMonitorId?: number | null;
  serviceBusy?: boolean;
  serviceStatus?: NativeServiceStatus | null;
  settings: EditorSettings;
}

interface PointerStart {
  pointerId: number;
  x: number;
  y: number;
}

const defaultEditorColorOptions = [
  "#7c3aed",
  "#ffb703",
  "#ff5a5f",
  "#00b894",
  "#4dabf7",
  "#ffffff",
];

function isSameColor(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

// <input type="color"> only accepts lowercase #rrggbb values.
function toColorInputValue(color: string) {
  const normalized = color.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(normalized) ? normalized : "#000000";
}

function createDraftAnnotation(
  tool: AnnotationTool,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  settings: EditorSettings,
): Annotation {
  const region = normalizeRegion(startX, startY, endX, endY);

  if (tool === "rectangle") {
    return {
      id: "draft",
      kind: "rectangle",
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      color: settings.color,
      strokeWidth: settings.strokeWidth,
    };
  }

  if (tool === "line") {
    return {
      id: "draft",
      kind: "line",
      fromX: Math.round(startX),
      fromY: Math.round(startY),
      toX: Math.round(endX),
      toY: Math.round(endY),
      color: settings.color,
      strokeWidth: settings.strokeWidth,
    };
  }

  if (tool === "circle") {
    return {
      id: "draft",
      kind: "circle",
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      color: settings.color,
      strokeWidth: settings.strokeWidth,
    };
  }

  if (tool === "highlight") {
    return {
      id: "draft",
      kind: "highlight",
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      color: settings.color,
      opacity: 0.28,
    };
  }

  if (tool === "solid") {
    return {
      id: "draft",
      kind: "solid",
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      color: settings.color,
    };
  }

  if (tool === "blur") {
    return {
      id: "draft",
      kind: "blur",
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      radius: Math.max(2, settings.strokeWidth),
    };
  }

  if (tool === "pixelate") {
    return {
      id: "draft",
      kind: "pixelate",
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      blockSize: Math.max(4, settings.strokeWidth),
    };
  }

  return {
    id: "draft",
    kind: "arrow",
    fromX: Math.round(startX),
    fromY: Math.round(startY),
    toX: Math.round(endX),
    toY: Math.round(endY),
    color: settings.color,
    strokeWidth: settings.strokeWidth,
  };
}

function toolLabel(tool: AnnotationTool) {
  switch (tool) {
    case "rectangle":
      return t("Retângulo");
    case "arrow":
      return t("Seta");
    case "line":
      return t("Linha");
    case "circle":
      return t("Círculo");
    case "pencil":
      return t("Lápis");
    case "text":
      return t("Texto");
    case "highlight":
      return "Highlight";
    case "blur":
      return "Blur";
    case "pixelate":
      return "Pixelate";
    case "number":
      return t("Número");
    case "solid":
      return t("Sólido");
    default:
      return t("Retângulo");
  }
}

export function EditorStage({
  activeTool,
  annotations,
  capture,
  history,
  linuxPortalIdentityStatus,
  linuxShortcutDiagnostics,
  monitors = [],
  onAnnotationsChange,
  onBack,
  onClear,
  onCopy,
  onHistoryClear,
  onHistoryCopy,
  onHistoryDelete,
  onHistoryEdit,
  onHistoryReveal,
  onNewCapture,
  onOpenCapturesFolder,
  onOpenDebugLogFolder,
  onOpenInApp,
  onPrint,
  onRedo,
  onResetSettings,
  onSave,
  onSelectedMonitorChange,
  onSetLaunchAtLoginEnabled,
  onSetServiceModeEnabled,
  onToolChange,
  onUndo,
  onUpdateSettings,
  redoCount,
  selectedMonitorId = null,
  serviceBusy = false,
  serviceStatus = null,
  settings,
}: EditorStageProps) {
  const editorColorOptions = useMemo(() => {
    const list = [...defaultEditorColorOptions];
    const current = settings.color?.trim().toLowerCase();
    if (current && !list.some((c) => isSameColor(c, current)) && /^#[0-9a-f]{6}$/.test(current)) {
      list.unshift(current);
    }
    return list;
  }, [settings.color]);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isFullHistoryOpen, setIsFullHistoryOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const pointerStartRef = useRef<PointerStart | null>(null);
  const pointerMoveFrameRef = useRef<number | null>(null);
  const pendingPointerPointRef = useRef<{ x: number; y: number } | null>(null);
  const draftAnnotationRef = useRef<Annotation | null>(null);
  const [draftAnnotation, setDraftAnnotation] = useState<Annotation | null>(null);
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string; scale: number } | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);

  const handleReturnToHome = onBack || onNewCapture;

  function commitTextDraft() {
    if (!textDraft) {
      return;
    }

    const content = textDraft.value.trim();

    if (content.length > 0) {
      onAnnotationsChange((currentAnnotations) => [
        ...currentAnnotations,
        {
          color: settings.color,
          fontFamily: "Bahnschrift",
          fontSize: Math.max(18, settings.strokeWidth * 6),
          fontWeight: 700,
          id: `${Date.now()}-text`,
          kind: "text",
          text: content,
          x: textDraft.x,
          y: textDraft.y,
        },
      ]);
    }

    setTextDraft(null);
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    renderEditorCanvas(canvas, capture, annotations, draftAnnotation);
  }, [annotations, capture, draftAnnotation]);

  useEffect(() => {
    draftAnnotationRef.current = draftAnnotation;
  }, [draftAnnotation]);

  useEffect(() => {
    if (textDraft && textInputRef.current) {
      if (document.activeElement !== textInputRef.current) {
        textInputRef.current.focus({ preventScroll: true });
      }
    }
  }, [textDraft?.x, textDraft?.y]);

  function isTypingTarget(target: EventTarget | null) {
    if (!(target instanceof HTMLElement)) {
      return false;
    }
    return ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable;
  }

  // Keyboard Shortcuts support for EditorStage
  useEffect(() => {
    if (isSettingsOpen) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (isTypingTarget(event.target)) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        handleReturnToHome();
        return;
      }

      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        onUndo();
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (redoCount > 0) {
          onRedo();
        }
        return;
      }

      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "c") {
        event.preventDefault();
        onCopy();
        return;
      }

      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        onSave();
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "p") {
        event.preventDefault();
        onPrint();
        return;
      }

      if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === "r") onToolChange("rectangle");
        if (key === "a") onToolChange("arrow");
        if (key === "l") onToolChange("line");
        if (key === "c") onToolChange("circle");
        if (key === "p") onToolChange("pencil");
        if (key === "t") onToolChange("text");
        if (key === "h") onToolChange("highlight");
        if (key === "b") onToolChange("blur");
        if (key === "x") onToolChange("pixelate");
        if (key === "n") onToolChange("number");
        if (key === "g") onToolChange("solid");
        if (event.key === "[" || event.key === "-") {
          onUpdateSettings({ strokeWidth: Math.max(1, settings.strokeWidth - 1) });
        }
        if (event.key === "]" || event.key === "=" || event.key === "+") {
          onUpdateSettings({ strokeWidth: Math.min(16, settings.strokeWidth + 1) });
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    isSettingsOpen,
    handleReturnToHome,
    onUndo,
    onRedo,
    redoCount,
    onCopy,
    onSave,
    onPrint,
    onToolChange,
    onUpdateSettings,
    settings.strokeWidth,
  ]);

  function getCanvasPoint(event: React.PointerEvent<HTMLDivElement>) {
    const frame = frameRef.current;
    if (!frame) {
      return null;
    }

    const bounds = frame.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * capture.width,
      y: ((event.clientY - bounds.top) / bounds.height) * capture.height,
    };
  }

  function handleWheel(event: React.WheelEvent<HTMLDivElement>) {
    if (event.deltaY === 0) {
      return;
    }

    event.preventDefault();
    const direction = event.deltaY < 0 ? 1 : -1;
    onUpdateSettings({
      strokeWidth: Math.max(1, Math.min(16, settings.strokeWidth + direction)),
    });
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    const point = getCanvasPoint(event);
    if (!point) {
      return;
    }

    if (activeTool === "text") {
      commitTextDraft();
      const rect = frameRef.current?.getBoundingClientRect();
      const scale = rect ? capture.width / rect.width : 1;
      setTextDraft({
        x: Math.round(point.x),
        y: Math.round(point.y),
        value: "",
        scale,
      });
      return;
    }

    if (activeTool === "number") {
      onAnnotationsChange((currentAnnotations) => {
        const nextValue =
          currentAnnotations.filter((item) => item.kind === "number").length + 1;
        return [
          ...currentAnnotations,
          {
            id: `${Date.now()}-number`,
            kind: "number",
            value: nextValue,
            x: Math.round(point.x),
            y: Math.round(point.y),
            color: settings.color,
            radius: Math.max(12, settings.strokeWidth * 2),
          },
        ];
      });
      return;
    }

    if (activeTool === "pencil") {
      pointerStartRef.current = {
        pointerId: event.pointerId,
        x: point.x,
        y: point.y,
      };

      setDraftAnnotation({
        id: "draft",
        kind: "pencil",
        color: settings.color,
        strokeWidth: settings.strokeWidth,
        points: [{ x: Math.round(point.x), y: Math.round(point.y) }],
      });
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }

    pointerStartRef.current = {
      pointerId: event.pointerId,
      x: point.x,
      y: point.y,
    };

    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const start = pointerStartRef.current;
    if (!start || start.pointerId !== event.pointerId) {
      return;
    }

    const point = getCanvasPoint(event);
    if (!point) {
      return;
    }

    pendingPointerPointRef.current = point;

    if (pointerMoveFrameRef.current !== null) {
      return;
    }

    pointerMoveFrameRef.current = window.requestAnimationFrame(() => {
      pointerMoveFrameRef.current = null;
      const nextPoint = pendingPointerPointRef.current;
      if (!nextPoint) {
        return;
      }

      if (activeTool === "pencil") {
        setDraftAnnotation((currentDraft) => {
          if (!currentDraft || currentDraft.kind !== "pencil") {
            return currentDraft;
          }

          const nextX = Math.round(nextPoint.x);
          const nextY = Math.round(nextPoint.y);
          const lastPoint = currentDraft.points[currentDraft.points.length - 1];
          if (lastPoint && lastPoint.x === nextX && lastPoint.y === nextY) {
            return currentDraft;
          }

          return {
            ...currentDraft,
            points: [...currentDraft.points, { x: nextX, y: nextY }],
          };
        });
        return;
      }

      setDraftAnnotation(
        createDraftAnnotation(
          activeTool,
          start.x,
          start.y,
          nextPoint.x,
          nextPoint.y,
          settings,
        ),
      );
    });
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const start = pointerStartRef.current;
    if (!start || start.pointerId !== event.pointerId) {
      pointerStartRef.current = null;
      setDraftAnnotation(null);
      return;
    }

    pointerStartRef.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);

    if (pointerMoveFrameRef.current !== null) {
      window.cancelAnimationFrame(pointerMoveFrameRef.current);
      pointerMoveFrameRef.current = null;
    }

    const endPoint = pendingPointerPointRef.current ?? getCanvasPoint(event);
    pendingPointerPointRef.current = null;
    if (!endPoint) {
      setDraftAnnotation(null);
      return;
    }

    const currentDraft = draftAnnotationRef.current;
    const finalizedDraft =
      activeTool === "pencil"
        ? currentDraft
        : createDraftAnnotation(
            activeTool,
            start.x,
            start.y,
            endPoint.x,
            endPoint.y,
            settings,
          );

    if (!finalizedDraft) {
      setDraftAnnotation(null);
      return;
    }

    if (activeTool === "pencil" && finalizedDraft.kind === "pencil") {
      if (finalizedDraft.points.length < 2) {
        setDraftAnnotation(null);
        return;
      }

      onAnnotationsChange((currentAnnotations) => [
        ...currentAnnotations,
        {
          ...finalizedDraft,
          id: `${Date.now()}-${finalizedDraft.kind}`,
        },
      ]);
      setDraftAnnotation(null);
      return;
    }

    onAnnotationsChange((currentAnnotations) => [
      ...currentAnnotations,
      {
        ...finalizedDraft,
        id: `${Date.now()}-${finalizedDraft.kind}`,
      },
    ]);
    setDraftAnnotation(null);
  }

  useEffect(() => {
    return () => {
      if (pointerMoveFrameRef.current !== null) {
        window.cancelAnimationFrame(pointerMoveFrameRef.current);
        pointerMoveFrameRef.current = null;
      }
    };
  }, []);

  function handleToggleTheme() {
    const nextTheme = (settings.theme || "dark") === "dark" ? "light" : "dark";
    onUpdateSettings({ theme: nextTheme });
  }

  function handleOpenCapturesFolder() {
    if (onOpenCapturesFolder) {
      onOpenCapturesFolder();
    } else if (history.length > 0) {
      onHistoryReveal?.(history[0]);
    }
  }

  return (
    <div
      className={`lumina-app-container ${
        settings.theme === "light" ? "lumina-theme-light" : "lumina-theme-dark"
      }`}
    >
      {/* 1. Window TopBar with Custom Controls */}
      <TopBar
        onOpenSettings={() => setIsSettingsOpen(true)}
        theme={settings.theme || "dark"}
        onToggleTheme={handleToggleTheme}
      />

      {/* 2. Editor Layout */}
      <main className="lumina-editor-layout">
        {/* Header Toolbar */}
        <section className="lumina-editor-header">
          <div className="lumina-editor-header-left">
            {/* Back to Home / Close Editor Button */}
            <OverlayToolbarButton
              icon="back"
              label={t("Voltar")}
              onClick={handleReturnToHome}
              title={t("Voltar ao início (Esc)")}
            />

            <div className="overlay-toolbar-divider" />

            <div className="lumina-editor-header-info">
              <div className="lumina-editor-title-row">
                <span className="eyebrow eyebrow--dark">{t("Editor rápido")}</span>
                <h2 className="lumina-editor-title" title={capture.name}>
                  {capture.name}
                </h2>
              </div>
              <div className="lumina-editor-meta-row">
                <span className="lumina-badge-pill">
                  {capture.width} × {capture.height} px
                </span>
                <span className="lumina-badge-pill lumina-badge-pill--active">
                  {toolLabel(activeTool)}
                </span>
              </div>
            </div>
          </div>

          <div className="lumina-editor-actions">
            <OverlayToolbarButton
              icon="fullscreen"
              label={t("Nova captura")}
              onClick={onNewCapture}
              title={t("Nova captura")}
            />
            <OverlayToolbarButton
              disabled={annotations.length === 0}
              icon="undo"
              label={t("Desfazer")}
              onClick={onUndo}
              title={t("Desfazer (Ctrl+Z)")}
            />
            <OverlayToolbarButton
              disabled={redoCount === 0}
              icon="redo"
              label={t("Refazer")}
              onClick={onRedo}
              title={t("Refazer (Ctrl+Shift+Z)")}
            />
            <OverlayToolbarButton
              disabled={annotations.length === 0}
              icon="clear"
              label={t("Limpar")}
              onClick={onClear}
              title={t("Limpar anotações")}
            />
            <div className="overlay-toolbar-divider" />
            <OverlayToolbarButton
              icon="copy"
              label={t("Copiar imagem")}
              onClick={onCopy}
              title={t("Copiar imagem (Ctrl+C)")}
            />
            <OverlayToolbarButton
              icon="open"
              label={t("Abrir em app")}
              onClick={onOpenInApp}
              title={t("Abrir no aplicativo padrão")}
            />
            <OverlayToolbarButton
              icon="print"
              label={t("Imprimir")}
              onClick={onPrint}
              title={t("Imprimir (Ctrl+P)")}
            />
            <OverlayToolbarButton
              icon="save"
              label={t("Salvar PNG")}
              onClick={onSave}
              title={t("Salvar PNG (Ctrl+S)")}
              tone="primary"
            />
          </div>
        </section>

        {/* Editor 2-Column Grid */}
        <div className="lumina-editor-grid">
          {/* Left: Canvas Area */}
          <section className="lumina-editor-canvas-panel">
            <div
              className="lumina-editor-canvas-frame"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onWheel={handleWheel}
              ref={frameRef}
            >
              <canvas className="lumina-editor-canvas" ref={canvasRef} />
              {textDraft ? (
                <textarea
                  rows={1}
                  className="canvas-inline-text"
                  onBlur={commitTextDraft}
                  onChange={(event) => {
                    const target = event.currentTarget;
                    target.style.height = "auto";
                    target.style.height = `${target.scrollHeight}px`;
                    const newValue = target.value;
                    setTextDraft((currentDraft) =>
                      currentDraft ? { ...currentDraft, value: newValue } : currentDraft,
                    );
                  }}
                  onClick={(event) => event.stopPropagation()}
                  onMouseDown={(event) => event.stopPropagation()}
                  onMouseUp={(event) => event.stopPropagation()}
                  onPointerDown={(event) => event.stopPropagation()}
                  onPointerUp={(event) => event.stopPropagation()}
                  onPointerMove={(event) => event.stopPropagation()}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      commitTextDraft();
                    }

                    if (event.key === "Escape") {
                      event.preventDefault();
                      setTextDraft(null);
                    }
                  }}
                  onKeyUp={(event) => event.stopPropagation()}
                  onKeyPress={(event) => event.stopPropagation()}
                  spellCheck={false}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  ref={textInputRef as React.RefObject<HTMLTextAreaElement>}
                  style={{
                    color: settings.color,
                    fontSize: `${Math.max(18, settings.strokeWidth * 6) * textDraft.scale}px`,
                    left: `${(textDraft.x / capture.width) * 100}%`,
                    top: `${(textDraft.y / capture.height) * 100}%`,
                    maxWidth: `calc(100% - ${(textDraft.x / capture.width) * 100}% - 10px)`,
                  }}
                  value={textDraft.value}
                />
              ) : null}
            </div>
          </section>

          {/* Right: Sidebar with Tools & Settings */}
          <aside className="lumina-editor-sidebar">
            {/* Tools Card */}
            <section className="lumina-card">
              <div className="lumina-card-header">
                <h3 className="lumina-card-title">{t("Ferramentas")}</h3>
                <span className="metric-chip">{annotations.length}</span>
              </div>

              <div className="lumina-tools-grid">
                {(
                  [
                    { tool: "rectangle", icon: "rectangle", title: t("Retângulo (R)") },
                    { tool: "arrow", icon: "arrow", title: t("Seta (A)") },
                    { tool: "line", icon: "line", title: t("Linha (L)") },
                    { tool: "circle", icon: "circle", title: t("Círculo (C)") },
                    { tool: "pencil", icon: "pencil", title: t("Lápis (P)") },
                    { tool: "text", icon: "text", title: t("Texto (T)") },
                    { tool: "highlight", icon: "highlight", title: "Highlight (H)" },
                    { tool: "blur", icon: "blur", title: "Blur (B)" },
                    { tool: "pixelate", icon: "pixelate", title: "Pixelate (X)" },
                    { tool: "number", icon: "number", title: t("Número (N)") },
                    { tool: "solid", icon: "solid", title: t("Sólido (G)") },
                  ] as const
                ).map(({ tool, icon, title }) => (
                  <OverlayToolbarButton
                    active={tool === activeTool}
                    icon={icon}
                    key={tool}
                    label={toolLabel(tool)}
                    onClick={() => onToolChange(tool)}
                    title={title}
                  />
                ))}
              </div>

              {/* Color Selection */}
              <div className="lumina-sidebar-section">
                <div className="lumina-sidebar-label">
                  <span>{t("Cor da anotação")}</span>
                </div>
                <div className="overlay-swatches" title={t("Cor da anotação")}>
                  {editorColorOptions.map((colorOption) => (
                    <button
                      aria-label={t("Usar cor {0}", colorOption)}
                      className={
                        isSameColor(colorOption, settings.color)
                          ? "overlay-swatch overlay-swatch--active"
                          : "overlay-swatch"
                      }
                      key={colorOption}
                      onClick={() => onUpdateSettings({ color: colorOption })}
                      style={{ background: colorOption }}
                      title={t("Usar cor {0}", colorOption)}
                      type="button"
                    />
                  ))}
                  <input
                    aria-label={t("Selecionar cor personalizada")}
                    className={
                      editorColorOptions.some((option) => isSameColor(option, settings.color))
                        ? "overlay-color-picker"
                        : "overlay-color-picker overlay-color-picker--active"
                    }
                    onChange={(event) =>
                      onUpdateSettings({ color: event.currentTarget.value })
                    }
                    title={t("Selecionar cor personalizada")}
                    type="color"
                    value={toColorInputValue(settings.color)}
                  />
                </div>
              </div>

              {/* Stroke Width Selection */}
              <div className="lumina-sidebar-section">
                <div className="lumina-sidebar-label">
                  <span>{t("Espessura do traço")}</span>
                  <span className="lumina-badge-pill">{settings.strokeWidth}px</span>
                </div>
                <div className="lumina-sidebar-thickness-control">
                  <OverlayToolbarButton
                    compact
                    icon="minus"
                    onClick={() =>
                      onUpdateSettings({
                        strokeWidth: Math.max(1, settings.strokeWidth - 1),
                      })
                    }
                    title={t("Reduzir espessura (- ou [)")}
                  />
                  <input
                    aria-label={t("Espessura")}
                    className="lumina-sidebar-slider"
                    max={16}
                    min={1}
                    onChange={(event) =>
                      onUpdateSettings({
                        strokeWidth: Number(event.currentTarget.value),
                      })
                    }
                    type="range"
                    value={settings.strokeWidth}
                  />
                  <OverlayToolbarButton
                    compact
                    icon="plus"
                    onClick={() =>
                      onUpdateSettings({
                        strokeWidth: Math.min(16, settings.strokeWidth + 1),
                      })
                    }
                    title={t("Aumentar espessura (+ ou ])")}
                  />
                </div>
              </div>
            </section>

            {/* Standard Recent History Section */}
            <RecentHistoryList
              history={history}
              onHistoryCopy={onHistoryCopy || onCopy}
              onHistoryReveal={onHistoryReveal || (() => {})}
              onHistoryEdit={onHistoryEdit || (() => {})}
              onHistoryDelete={onHistoryDelete}
              onOpenFullHistory={() => setIsFullHistoryOpen(true)}
            />
          </aside>
        </div>
      </main>

      {/* 4. History Modal */}
      <HistoryModal
        isOpen={isFullHistoryOpen}
        onClose={() => setIsFullHistoryOpen(false)}
        history={history}
        onHistoryCopy={onHistoryCopy || onCopy}
        onHistoryReveal={onHistoryReveal || (() => {})}
        onHistoryEdit={onHistoryEdit || (() => {})}
        onHistoryDelete={onHistoryDelete}
        onHistoryClear={onHistoryClear}
        onOpenCapturesFolder={handleOpenCapturesFolder}
      />

      {/* 5. Settings Modal Integration */}
      {onResetSettings && (
        <SettingsModal
          isOpen={isSettingsOpen}
          linuxPortalIdentityStatus={linuxPortalIdentityStatus ?? null}
          linuxShortcutDiagnostics={linuxShortcutDiagnostics ?? null}
          monitors={monitors}
          onClose={() => setIsSettingsOpen(false)}
          onOpenCapturesFolder={handleOpenCapturesFolder}
          onResetSettings={onResetSettings}
          onSelectedMonitorChange={onSelectedMonitorChange ?? (() => {})}
          onSetLaunchAtLoginEnabled={onSetLaunchAtLoginEnabled ?? (() => {})}
          onSetServiceModeEnabled={onSetServiceModeEnabled ?? (() => {})}
          onOpenDebugLogFolder={onOpenDebugLogFolder ?? (() => {})}
          onUpdateSettings={onUpdateSettings}
          selectedMonitorId={selectedMonitorId}
          serviceBusy={serviceBusy}
          serviceStatus={serviceStatus}
          settings={settings}
        />
      )}
    </div>
  );
}
