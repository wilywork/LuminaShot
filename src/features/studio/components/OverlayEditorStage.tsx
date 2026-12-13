import { nativeMessage } from "../../../i18n/native";
import { t } from "../../../i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
    Annotation,
    AnnotationTool,
    CaptureAsset,
    EditorSettings,
    RecordingAudioOptions,
    Region,
} from "../../../types/luminashot";
import {
    normalizeRegion,
    renderAnnotationsCanvas,
    type AnnotationBackdrop,
} from "../../../utils/canvas";
import {
    findTopmostAnnotationAtPoint,
    getAnnotationBounds,
    resizeAnnotation,
    translateAnnotation,
    type AnnotationResizeHandle,
    type BoxResizeHandle,
} from "../../../utils/annotationHitTest";
import { loadImageCached } from "../../../utils/imageCache";
import { RECORDING_TOOLBAR_WIDTH, RecordingToolbar } from "./selection/RecordingToolbar";
import {
    clamp,
    computeSelectionMetrics,
    HANDLE_CURSORS,
    pointFromClient,
    RESIZE_HANDLES,
    resizeRegionWithHandle,
    type ResizeHandle,
    type ViewportRect,
} from "./selection/selectionGeometry";
import {
    useToolbarClamp,
    useVerticalToolbarClamp,
} from "./selection/useToolbarClamp";
import {
    OverlayToolbarButton,
    type OverlayToolbarIconName,
} from "./OverlayToolbarButton";

const TOOLBAR_CLEARANCE_PX = 56;

interface OverlayEditorStageProps {
  activeTool: AnnotationTool | null;
  annotations: Annotation[];
  errorMessage?: string | null;
  /** Floating UI (toolbar, badges) renders only on the overlay that started editing. */
  isToolbarHost?: boolean;
  onCancel: () => void;
  onClear: () => void;
  onColorChange: (color: string) => void;
  onCopy: () => void;
  onCopyPath: () => void;
  onOpenInApp: () => void;
  onPrint: () => void;
  onStartRecording?: (options: RecordingAudioOptions) => void;
  recordingAudio?: RecordingAudioOptions;
  recordingIntent?: boolean;
  recordingStarting?: boolean;
  onRedo: () => void;
  onReveal: () => void;
  onSave: () => void;
  onSelectedAnnotationChange?: (hasSelected: boolean) => void;
  onStrokeWidthChange: (strokeWidth: number) => void;
  onToolChange: (tool: AnnotationTool | null) => void;
  onUndo: () => void;
  onAnnotationsChange: (
    updater:
      | Annotation[]
      | ((currentAnnotations: Annotation[]) => Annotation[]),
  ) => void;
  /** Reports the local in-progress annotation so it can be mirrored live on other monitors. */
  onDraftChange?: (draft: Annotation | null) => void;
  /** In-progress annotation being drawn on another monitor. */
  remoteDraft?: Annotation | null;
  /** Enables the resize handles; receives the new crop region while dragging. */
  onSelectionChange?: (region: Region) => void;
  selection: Region;
  settings: EditorSettings;
  sourceCapture: CaptureAsset;
  viewport?: ViewportRect;
}

interface PointerStart {
  pointerId: number;
  x: number;
  y: number;
}

interface ToolbarAction {
  active: boolean;
  compact?: boolean;
  icon: OverlayToolbarIconName;
  label?: string;
  onClick: () => void;
  title: string;
}

const defaultOverlayColorOptions = ["#7c3aed", "#ffb703", "#ff5a5f", "#00b894", "#4dabf7", "#ffffff"];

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

export function OverlayEditorStage({
  activeTool,
  annotations,
  errorMessage,
  isToolbarHost = true,
  onAnnotationsChange,
  onDraftChange,
  remoteDraft = null,
  onCancel,
  onClear,
  onColorChange,
  onCopy,
  onCopyPath,
  onOpenInApp,
  onPrint,
  onStartRecording,
  recordingAudio,
  recordingIntent,
  recordingStarting = false,
  onRedo,
  onReveal,
  onSave,
  onSelectedAnnotationChange,
  onSelectionChange,
  onStrokeWidthChange,
  onToolChange,
  onUndo,
  selection,
  settings,
  sourceCapture,
  viewport,
}: OverlayEditorStageProps) {
  const effectiveViewport: ViewportRect = useMemo(
    () =>
      viewport ?? {
        x: 0,
        y: 0,
        width: sourceCapture.width,
        height: sourceCapture.height,
      },
    [viewport, sourceCapture.width, sourceCapture.height],
  );
  const frameRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const pointerStartRef = useRef<PointerStart | null>(null);
  // Selection movement and crop resizing share one pointer capture. During a
  // resize annotations are translated because the crop origin changes; during
  // a move they stay in the same selection-local coordinates.
  const selectionDragStateRef = useRef<{
    pointerId: number;
    handle: ResizeHandle | null;
    startX: number;
    startY: number;
    originRegion: Region;
    originAnnotations: Annotation[];
    appliedDx: number;
    appliedDy: number;
  } | null>(null);
  const [activeSelectionDrag, setActiveSelectionDrag] = useState<"move" | ResizeHandle | null>(null);
  const pointerMoveFrameRef = useRef<number | null>(null);
  const pendingPointerPointRef = useRef<{ x: number; y: number } | null>(null);
  const [draftAnnotation, setDraftAnnotation] = useState<Annotation | null>(null);
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string; scale: number } | null>(null);
  const [backdropImage, setBackdropImage] = useState<HTMLImageElement | null>(null);

  // Selected annotation states when no tool is active
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(null);
  const [editingAnnotation, setEditingAnnotation] = useState<Annotation | null>(null);
  const annotationDragStateRef = useRef<{
    pointerId: number;
    type: "move" | "resize";
    annotationId: string;
    handle?: AnnotationResizeHandle;
    originAnnotation: Annotation;
    startX: number;
    startY: number;
  } | null>(null);
  const [activeAnnotationDrag, setActiveAnnotationDrag] = useState<"move" | AnnotationResizeHandle | null>(null);

  useEffect(() => {
    onSelectedAnnotationChange?.(selectedAnnotationId !== null);
  }, [selectedAnnotationId, onSelectedAnnotationChange]);

  useEffect(() => {
    let active = true;

    void loadImageCached(sourceCapture.dataUrl).then((image) => {
      if (active) {
        setBackdropImage(image);
      }
    });

    return () => {
      active = false;
    };
  }, [sourceCapture.dataUrl]);

  useEffect(() => {
    if (!activeTool) {
      setDraftAnnotation(null);
      pointerStartRef.current = null;
    } else {
      setSelectedAnnotationId(null);
      setEditingAnnotation(null);
      annotationDragStateRef.current = null;
      setActiveAnnotationDrag(null);
    }
  }, [activeTool]);

  const selectedAnnotation = useMemo(() => {
    if (!selectedAnnotationId || activeTool !== null) return null;
    if (editingAnnotation && editingAnnotation.id === selectedAnnotationId) {
      return editingAnnotation;
    }
    return annotations.find((item) => item.id === selectedAnnotationId) ?? null;
  }, [annotations, selectedAnnotationId, activeTool, editingAnnotation]);

  const overlayColorOptions = useMemo(() => {
    const list = [...defaultOverlayColorOptions];
    const current = settings.color?.trim().toLowerCase();
    if (current && !list.some((c) => isSameColor(c, current)) && /^#[0-9a-f]{6}$/.test(current)) {
      list.unshift(current);
    }
    return list;
  }, [settings.color]);

  const toolActions: ToolbarAction[] = [
    { active: activeTool === "rectangle", icon: "rectangle", label: t("Retangulo"), onClick: () => onToolChange(activeTool === "rectangle" ? null : "rectangle"), title: t("Retangulo (R)") },
    { active: activeTool === "arrow", icon: "arrow", label: t("Seta"), onClick: () => onToolChange(activeTool === "arrow" ? null : "arrow"), title: t("Seta (A)") },
    { active: activeTool === "line", icon: "line", label: t("Linha"), onClick: () => onToolChange(activeTool === "line" ? null : "line"), title: t("Linha (L)") },
    { active: activeTool === "circle", icon: "circle", label: t("Circulo"), onClick: () => onToolChange(activeTool === "circle" ? null : "circle"), title: t("Circulo (C)") },
    { active: activeTool === "pencil", icon: "pencil", label: t("Lapis"), onClick: () => onToolChange(activeTool === "pencil" ? null : "pencil"), title: t("Lapis (P)") },
    { active: activeTool === "text", icon: "text", label: t("Texto"), onClick: () => onToolChange(activeTool === "text" ? null : "text"), title: t("Texto (T)") },
    { active: activeTool === "highlight", icon: "highlight", label: "Highlight", onClick: () => onToolChange(activeTool === "highlight" ? null : "highlight"), title: "Highlight (H)" },
    { active: activeTool === "blur", icon: "blur", label: "Blur", onClick: () => onToolChange(activeTool === "blur" ? null : "blur"), title: "Blur (B)" },
    { active: activeTool === "pixelate", icon: "pixelate", label: "Pixelate", onClick: () => onToolChange(activeTool === "pixelate" ? null : "pixelate"), title: "Pixelate (X)" },
    { active: activeTool === "number", icon: "number", label: t("Numero"), onClick: () => onToolChange(activeTool === "number" ? null : "number"), title: t("Numeracao (N)") },
    { active: activeTool === "solid", icon: "solid", label: t("Solido"), onClick: () => onToolChange(activeTool === "solid" ? null : "solid"), title: t("Solido (G)") },
  ];

  const actionButtons: ToolbarAction[] = [
    { active: false, compact: true, icon: "close", onClick: onCancel, title: t("Cancelar captura (Esc)") },
    { active: false, compact: true, icon: "undo", onClick: onUndo, title: t("Desfazer (Ctrl+Z)") },
    { active: false, compact: true, icon: "redo", onClick: onRedo, title: t("Refazer (Ctrl+Shift+Z)") },
    { active: false, compact: true, icon: "clear", onClick: onClear, title: t("Limpar anotacoes") },
    { active: false, compact: true, icon: "copy", onClick: onCopy, title: t("Copiar (Ctrl+C)") },
    { active: false, compact: true, icon: "save", onClick: onSave, title: t("Salvar (Ctrl+S)") },
    { active: false, compact: true, icon: "print", onClick: onPrint, title: t("Imprimir (Ctrl+P)") },
    { active: false, compact: true, icon: "path", onClick: onCopyPath, title: t("Copiar caminho (Ctrl+Shift+C)") },
    { active: false, compact: true, icon: "open", onClick: onOpenInApp, title: t("Abrir app (Ctrl+Shift+O)") },
    { active: false, compact: true, icon: "folder", onClick: onReveal, title: t("Abrir pasta (Ctrl+O)") },
  ];

  // Mirror the local draft to the sibling overlays (rAF already throttles the
  // pointer-move updates that feed it).
  useEffect(() => {
    onDraftChange?.(draftAnnotation);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftAnnotation]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const backdrop: AnnotationBackdrop | undefined = backdropImage
      ? { image: backdropImage, offsetX: selection.x, offsetY: selection.y }
      : undefined;

    const effectiveAnnotations = editingAnnotation
      ? annotations.map((a) => (a.id === editingAnnotation.id ? editingAnnotation : a))
      : annotations;

    renderAnnotationsCanvas(
      canvas,
      selection.width,
      selection.height,
      effectiveAnnotations,
      draftAnnotation ?? remoteDraft,
      backdrop,
    );
  }, [selection.x, selection.y, selection.width, selection.height, annotations, editingAnnotation, draftAnnotation, remoteDraft, backdropImage]);

  useEffect(() => {
    if (!textDraft) {
      return;
    }

    if (document.activeElement !== textInputRef.current) {
      textInputRef.current?.focus({ preventScroll: true });
    }
  }, [textDraft?.x, textDraft?.y]);

  function isTypingTarget(target: EventTarget | null) {
    if (!(target instanceof HTMLElement)) {
      return false;
    }

    return ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable;
  }

  function handleColorChange(nextColor: string) {
    onColorChange(nextColor);
    if (selectedAnnotation && "color" in selectedAnnotation) {
      onAnnotationsChange((prev) =>
        prev.map((a) => (a.id === selectedAnnotation.id ? { ...a, color: nextColor } : a))
      );
    }
  }

  function handleStrokeWidthChange(nextWidth: number) {
    const clamped = Math.max(1, Math.min(50, nextWidth));
    onStrokeWidthChange(clamped);
    if (selectedAnnotation) {
      if ("strokeWidth" in selectedAnnotation) {
        onAnnotationsChange((prev) =>
          prev.map((a) => (a.id === selectedAnnotation.id ? { ...a, strokeWidth: clamped } : a))
        );
      } else if (selectedAnnotation.kind === "text") {
        const delta = clamped - settings.strokeWidth;
        const newFontSize = Math.max(10, Math.min(120, selectedAnnotation.fontSize + delta * 2));
        onAnnotationsChange((prev) =>
          prev.map((a) => (a.id === selectedAnnotation.id ? { ...a, fontSize: newFontSize } : a))
        );
      } else if (selectedAnnotation.kind === "number") {
        const delta = clamped - settings.strokeWidth;
        const newRadius = Math.max(8, Math.min(60, selectedAnnotation.radius + delta));
        onAnnotationsChange((prev) =>
          prev.map((a) => (a.id === selectedAnnotation.id ? { ...a, radius: newRadius } : a))
        );
      }
    }
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (isTypingTarget(event.target)) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (textDraft) {
          setTextDraft(null);
          return;
        }
        if (draftAnnotation) {
          setDraftAnnotation(null);
          pointerStartRef.current = null;
          return;
        }
        if (selectedAnnotationId !== null) {
          setSelectedAnnotationId(null);
          return;
        }
        if (activeTool !== null) {
          onToolChange(null);
          return;
        }
        onCancel();
        return;
      }

      if ((event.key === "Delete" || event.key === "Backspace") && selectedAnnotationId !== null) {
        event.preventDefault();
        event.stopPropagation();
        onAnnotationsChange((prev) => prev.filter((a) => a.id !== selectedAnnotationId));
        setSelectedAnnotationId(null);
        return;
      }

      if (
        selectedAnnotation &&
        (event.key === "ArrowLeft" ||
          event.key === "ArrowRight" ||
          event.key === "ArrowUp" ||
          event.key === "ArrowDown")
      ) {
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey || event.ctrlKey ? 10 : 1;
        let dx = 0;
        let dy = 0;
        if (event.key === "ArrowLeft") dx = -step;
        if (event.key === "ArrowRight") dx = step;
        if (event.key === "ArrowUp") dy = -step;
        if (event.key === "ArrowDown") dy = step;

        const updated = translateAnnotation(selectedAnnotation, dx, dy);
        onAnnotationsChange((prev) =>
          prev.map((a) => (a.id === selectedAnnotation.id ? updated : a))
        );
        return;
      }

      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        onUndo();
      }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        onRedo();
      }
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "c") {
        event.preventDefault();
        onCopy();
      }
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        onSave();
      }
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        onPrint();
      }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "c") {
        event.preventDefault();
        onCopyPath();
      }
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "o") {
        event.preventDefault();
        onReveal();
      }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "o") {
        event.preventDefault();
        onOpenInApp();
      }

      if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === "r") onToolChange(activeTool === "rectangle" ? null : "rectangle");
        if (key === "a") onToolChange(activeTool === "arrow" ? null : "arrow");
        if (key === "l") onToolChange(activeTool === "line" ? null : "line");
        if (key === "c") onToolChange(activeTool === "circle" ? null : "circle");
        if (key === "p") onToolChange(activeTool === "pencil" ? null : "pencil");
        if (key === "t") onToolChange(activeTool === "text" ? null : "text");
        if (key === "h") onToolChange(activeTool === "highlight" ? null : "highlight");
        if (key === "b") onToolChange(activeTool === "blur" ? null : "blur");
        if (key === "x") onToolChange(activeTool === "pixelate" ? null : "pixelate");
        if (key === "n") onToolChange(activeTool === "number" ? null : "number");
        if (key === "g") onToolChange(activeTool === "solid" ? null : "solid");
        if (event.key === "[" || event.key === "-") handleStrokeWidthChange(settings.strokeWidth - 1);
        if (event.key === "]" || event.key === "=") handleStrokeWidthChange(settings.strokeWidth + 1);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    activeTool,
    draftAnnotation,
    onCancel,
    onUndo,
    onRedo,
    onCopy,
    onSave,
    onPrint,
    onCopyPath,
    onReveal,
    onOpenInApp,
    onToolChange,
    onStrokeWidthChange,
    onAnnotationsChange,
    selectedAnnotation,
    selectedAnnotationId,
    settings.strokeWidth,
    textDraft,
  ]);

  function getCanvasPoint(
    event: React.PointerEvent<any> | React.MouseEvent<any> | { clientX: number; clientY: number },
  ) {
    const frame = frameRef.current;
    if (!frame) return null;
    const bounds = frame.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * selection.width,
      y: ((event.clientY - bounds.top) / bounds.height) * selection.height,
    };
  }

  function handleWheel(event: React.WheelEvent<HTMLDivElement>) {
    if ((!activeTool && !selectedAnnotation) || event.deltaY === 0) {
      return;
    }

    event.preventDefault();
    const direction = event.deltaY < 0 ? 1 : -1;
    handleStrokeWidthChange(settings.strokeWidth + direction);
  }

  function handleAnnotationResizeHandlePointerDown(handle: AnnotationResizeHandle, event: React.PointerEvent<any>) {
    if (event.button !== 0 || !selectedAnnotation) return;
    event.stopPropagation();
    event.preventDefault();
    const point = getCanvasPoint(event);
    if (!point) return;

    annotationDragStateRef.current = {
      pointerId: event.pointerId,
      type: "resize",
      annotationId: selectedAnnotation.id,
      handle,
      originAnnotation: selectedAnnotation,
      startX: point.x,
      startY: point.y,
    };
    setActiveAnnotationDrag(handle);
    frameRef.current?.setPointerCapture(event.pointerId);
  }

  function handleAnnotationBodyPointerDown(annotation: Annotation, event: React.PointerEvent<any>) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const point = getCanvasPoint(event);
    if (!point) return;

    setSelectedAnnotationId(annotation.id);
    annotationDragStateRef.current = {
      pointerId: event.pointerId,
      type: "move",
      annotationId: annotation.id,
      originAnnotation: annotation,
      startX: point.x,
      startY: point.y,
    };
    setActiveAnnotationDrag("move");
    frameRef.current?.setPointerCapture(event.pointerId);
  }

  function handleAnnotationDoubleClick(annotation: Annotation, event: React.MouseEvent) {
    if (annotation.kind === "text") {
      event.stopPropagation();
      event.preventDefault();
      setTextDraft({
        x: annotation.x,
        y: annotation.y,
        value: annotation.text,
        scale: annotation.fontSize / Math.max(18, settings.strokeWidth * 6),
      });
      onAnnotationsChange((prev) => prev.filter((a) => a.id !== annotation.id));
      setSelectedAnnotationId(null);
    }
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!activeTool) {
      const point = getCanvasPoint(event);
      if (!point) return;

      const hit = findTopmostAnnotationAtPoint(annotations, point.x, point.y);
      if (hit) {
        handleAnnotationBodyPointerDown(hit, event);
        return;
      }

      setSelectedAnnotationId(null);
      handleSelectionMovePointerDown(event);
      return;
    }

    const point = getCanvasPoint(event);
    if (!point) return;

    if (activeTool === "text") {
      return;
    }

    if (activeTool === "number") {
      onAnnotationsChange((currentAnnotations) => {
        const nextValue = currentAnnotations.filter((item) => item.kind === "number").length + 1;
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
      pointerStartRef.current = { pointerId: event.pointerId, x: point.x, y: point.y };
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

    pointerStartRef.current = { pointerId: event.pointerId, x: point.x, y: point.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!activeTool) {
      const dragState = annotationDragStateRef.current;
      if (dragState && dragState.pointerId === event.pointerId) {
        const point = getCanvasPoint(event);
        if (!point) return;
        const dx = point.x - dragState.startX;
        const dy = point.y - dragState.startY;

        if (dragState.type === "move") {
          const next = translateAnnotation(dragState.originAnnotation, dx, dy);
          setEditingAnnotation(next);
        } else if (dragState.type === "resize" && dragState.handle) {
          const next = resizeAnnotation(dragState.originAnnotation, dragState.handle, dx, dy);
          setEditingAnnotation(next);
        }
        return;
      }

      if (!activeSelectionDrag && !annotationDragStateRef.current) {
        const point = getCanvasPoint(event);
        if (point) {
          const hit = findTopmostAnnotationAtPoint(annotations, point.x, point.y);
          setHoveredAnnotationId(hit ? hit.id : null);
        }
      }
      return;
    }

    const start = pointerStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const point = getCanvasPoint(event);
    if (!point) return;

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
          if (!currentDraft || currentDraft.kind !== "pencil") return currentDraft;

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

      setDraftAnnotation(createDraftAnnotation(activeTool, start.x, start.y, nextPoint.x, nextPoint.y, settings));
    });
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (!activeTool) {
      const dragState = annotationDragStateRef.current;
      if (dragState && dragState.pointerId === event.pointerId) {
        if (editingAnnotation) {
          onAnnotationsChange((prev) =>
            prev.map((a) => (a.id === editingAnnotation.id ? editingAnnotation : a))
          );
          setEditingAnnotation(null);
        }
        annotationDragStateRef.current = null;
        setActiveAnnotationDrag(null);
        try {
          frameRef.current?.releasePointerCapture(event.pointerId);
        } catch {}
      }
      return;
    }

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

    const finalizedDraft =
      activeTool === "pencil"
        ? draftAnnotation
        : createDraftAnnotation(activeTool, start.x, start.y, endPoint.x, endPoint.y, settings);

    if (!finalizedDraft) {
      setDraftAnnotation(null);
      return;
    }

    if (activeTool === "pencil" && finalizedDraft.kind === "pencil" && finalizedDraft.points.length < 2) {
      setDraftAnnotation(null);
      return;
    }

    onAnnotationsChange((currentAnnotations) => [
      ...currentAnnotations,
      { ...finalizedDraft, id: `${Date.now()}-${finalizedDraft.kind}` },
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

  function handleClick(event: React.MouseEvent<HTMLDivElement>) {
    if (activeTool !== "text") {
      return;
    }

    if (event.target instanceof HTMLInputElement) {
      return;
    }

    const point = getCanvasPoint(event);

    if (!point) {
      return;
    }

    const bounds = frameRef.current?.getBoundingClientRect();
    const scale = bounds ? bounds.width / selection.width : 1;
    setTextDraft({ x: Math.round(point.x), y: Math.round(point.y), value: "", scale });
  }

  function commitTextDraft(): Annotation | null {
    if (!textDraft) {
      return null;
    }

    const content = textDraft.value.trim();
    let committed: Annotation | null = null;

    if (content) {
      const annotation: Annotation = {
        id: `${Date.now()}-text`,
        kind: "text",
        text: content,
        x: textDraft.x,
        y: textDraft.y,
        color: settings.color,
        fontSize: Math.max(18, settings.strokeWidth * 6),
      };

      onAnnotationsChange((currentAnnotations) => [...currentAnnotations, annotation]);
      committed = annotation;
    }

    setTextDraft(null);
    return committed;
  }

  function getWorkspacePoint(event: { clientX: number; clientY: number }) {
    const stage = stageRef.current;

    if (!stage) {
      return null;
    }

    return pointFromClient(
      event.clientX,
      event.clientY,
      stage.getBoundingClientRect(),
      effectiveViewport,
      { width: sourceCapture.width, height: sourceCapture.height },
    );
  }

  function handleResizeHandlePointerDown(
    event: React.PointerEvent<HTMLSpanElement>,
    handle: ResizeHandle,
  ) {
    if (event.button !== 0 || !onSelectionChange) {
      return;
    }

    const stage = stageRef.current;
    const point = getWorkspacePoint(event);

    if (!stage || !point) {
      return;
    }

    // Without this the editor frame underneath would start an annotation.
    event.stopPropagation();

    // A pending text draft is anchored in selection-local coordinates; commit
    // it now so the resize translation below keeps it glued to the image.
    const committedText = commitTextDraft();

    selectionDragStateRef.current = {
      pointerId: event.pointerId,
      handle,
      startX: point.x,
      startY: point.y,
      originRegion: selection,
      originAnnotations: committedText ? [...annotations, committedText] : annotations,
      appliedDx: 0,
      appliedDy: 0,
    };
    setActiveSelectionDrag(handle);
    stage.setPointerCapture(event.pointerId);
  }

  function handleSelectionMovePointerDown(event: React.PointerEvent<HTMLElement>) {
    if (event.button !== 0 || !onSelectionChange) {
      return;
    }

    const stage = stageRef.current;
    const point = getWorkspacePoint(event);

    if (!stage || !point) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    commitTextDraft();

    selectionDragStateRef.current = {
      pointerId: event.pointerId,
      handle: null,
      startX: point.x,
      startY: point.y,
      originRegion: selection,
      originAnnotations: annotations,
      appliedDx: 0,
      appliedDy: 0,
    };
    setActiveSelectionDrag("move");
    stage.setPointerCapture(event.pointerId);
  }

  function handleStagePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const dragState = selectionDragStateRef.current;

    if (!dragState || dragState.pointerId !== event.pointerId || !onSelectionChange) {
      return;
    }

    const point = getWorkspacePoint(event);

    if (!point) {
      return;
    }

    if (!dragState.handle) {
      onSelectionChange({
        ...dragState.originRegion,
        x: Math.round(clamp(
          dragState.originRegion.x + point.x - dragState.startX,
          0,
          sourceCapture.width - dragState.originRegion.width,
        )),
        y: Math.round(clamp(
          dragState.originRegion.y + point.y - dragState.startY,
          0,
          sourceCapture.height - dragState.originRegion.height,
        )),
      });
      return;
    }

    const nextRegion = resizeRegionWithHandle(
      dragState.originRegion,
      dragState.handle,
      point.x,
      point.y,
    );

    onSelectionChange(nextRegion);

    // Selection-local coordinates shift when the crop origin moves; translate
    // the drag-start snapshot so annotations stay anchored to the pixels.
    const dx = dragState.originRegion.x - nextRegion.x;
    const dy = dragState.originRegion.y - nextRegion.y;

    if (dx !== dragState.appliedDx || dy !== dragState.appliedDy) {
      dragState.appliedDx = dx;
      dragState.appliedDy = dy;
      onAnnotationsChange(
        dragState.originAnnotations.map((annotation) =>
          translateAnnotation(annotation, dx, dy),
        ),
      );
    }
  }

  function handleStagePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const dragState = selectionDragStateRef.current;

    if (!dragState || dragState.pointerId !== event.pointerId) {
      return;
    }

    selectionDragStateRef.current = null;
    setActiveSelectionDrag(null);

    if (stageRef.current?.hasPointerCapture(event.pointerId)) {
      stageRef.current.releasePointerCapture(event.pointerId);
    }
  }

  const selectionMetrics = useMemo(
    () => computeSelectionMetrics(selection, effectiveViewport, TOOLBAR_CLEARANCE_PX),
    [selection, effectiveViewport],
  );
  const toolbarRef = useToolbarClamp<HTMLDivElement>(
    JSON.stringify(selectionMetrics.toolbarStyle),
  );
  const selectionHeightPx =
    (selection.height / effectiveViewport.height) * window.innerHeight;
  const compactToolGrid = selectionHeightPx < 240 || window.innerHeight < 620;
  const toolToolbarWidth = compactToolGrid ? 88 : 48;
  const selectionLeft = ((selection.x - effectiveViewport.x) / effectiveViewport.width) * 100;
  const selectionRight = ((selection.x + selection.width - effectiveViewport.x) / effectiveViewport.width) * 100;
  const roomOnLeft = window.innerWidth * selectionLeft / 100;
  const toolbarTop = `${((selection.y + selection.height / 2 - effectiveViewport.y) / effectiveViewport.height) * 100}%`;
  const annotationsOnRight = window.innerWidth * (1 - selectionRight / 100) >= toolToolbarWidth + 18;
  const combinedLeftSpace = RECORDING_TOOLBAR_WIDTH + toolToolbarWidth + 24;
  const annotationsInside = Boolean(onStartRecording) && !annotationsOnRight && roomOnLeft < combinedLeftSpace;
  const toolToolbarStyle = { top: toolbarTop, left: `calc(${selectionLeft}% - ${toolToolbarWidth + 6}px)` };
  if (annotationsOnRight) {
    toolToolbarStyle.left = `calc(${selectionRight}% + 6px)`;
  } else if (annotationsInside) {
    toolToolbarStyle.left = `calc(${Math.min(100, selectionRight)}% - ${toolToolbarWidth + 12}px)`;
  }
  const recordingToolbarOffset = RECORDING_TOOLBAR_WIDTH + 6 + (annotationsOnRight || annotationsInside ? 0 : toolToolbarWidth + 6);
  const recordingToolbarStyle = {
    left: roomOnLeft >= recordingToolbarOffset + 6
      ? `calc(${selectionLeft}% - ${recordingToolbarOffset}px)`
      : `calc(${Math.max(0, selectionLeft)}% + 12px)`,
    top: toolbarTop,
  };
  const toolToolbarRef = useVerticalToolbarClamp<HTMLDivElement>(
    JSON.stringify([toolToolbarStyle, compactToolGrid]),
    toolbarRef,
  );

  function renderSelectionBoxAndHandles(annotation: Annotation) {
    if (annotation.kind === "line" || annotation.kind === "arrow") {
      const fromLeft = `${(annotation.fromX / selection.width) * 100}%`;
      const fromTop = `${(annotation.fromY / selection.height) * 100}%`;
      const toLeft = `${(annotation.toX / selection.width) * 100}%`;
      const toTop = `${(annotation.toY / selection.height) * 100}%`;

      return (
        <>
          <svg className="annotation-selection-svg">
            <line
              className="annotation-selection-guide"
              x1={fromLeft}
              x2={toLeft}
              y1={fromTop}
              y2={toTop}
            />
          </svg>
          <div
            className="annotation-handle annotation-handle--circle annotation-handle--start"
            onPointerDown={(e) => handleAnnotationResizeHandlePointerDown("start", e)}
            style={{ left: fromLeft, top: fromTop }}
            title={t("Ajustar ponto inicial")}
          />
          <div
            className="annotation-handle annotation-handle--circle annotation-handle--end"
            onPointerDown={(e) => handleAnnotationResizeHandlePointerDown("end", e)}
            style={{ left: toLeft, top: toTop }}
            title={t("Ajustar ponto final")}
          />
        </>
      );
    }

    if (annotation.kind === "number") {
      const r = Math.max(12, annotation.radius);
      const left = `${((annotation.x - r) / selection.width) * 100}%`;
      const top = `${((annotation.y - r) / selection.height) * 100}%`;
      const w = `${((r * 2) / selection.width) * 100}%`;
      const h = `${((r * 2) / selection.height) * 100}%`;

      return (
        <div
          className="annotation-selection-box"
          onPointerDown={(e) => handleAnnotationBodyPointerDown(annotation, e)}
          style={{
            borderRadius: "50%",
            height: h,
            left,
            top,
            width: w,
          }}
          title={t("Arrastar número")}
        />
      );
    }

    const bounds = getAnnotationBounds(annotation);
    const left = `${(bounds.x / selection.width) * 100}%`;
    const top = `${(bounds.y / selection.height) * 100}%`;
    const width = `${(bounds.width / selection.width) * 100}%`;
    const height = `${(bounds.height / selection.height) * 100}%`;

    const isBox =
      annotation.kind === "rectangle" ||
      annotation.kind === "circle" ||
      annotation.kind === "solid" ||
      annotation.kind === "highlight" ||
      annotation.kind === "blur" ||
      annotation.kind === "pixelate";

    const isPencil = annotation.kind === "pencil";

    return (
      <div
        className="annotation-selection-box"
        onDoubleClick={(e) => handleAnnotationDoubleClick(annotation, e)}
        onPointerDown={(e) => handleAnnotationBodyPointerDown(annotation, e)}
        style={{ height, left, top, width }}
        title={annotation.kind === "text" ? t("Arrastar (duplo clique para editar texto)") : t("Arrastar desenho")}
      >
        {isBox
          ? (["nw", "n", "ne", "e", "se", "s", "sw", "w"] as BoxResizeHandle[]).map((handle) => {
              const posMap: Record<BoxResizeHandle, { left: string; top: string }> = {
                nw: { left: "0%", top: "0%" },
                n: { left: "50%", top: "0%" },
                ne: { left: "100%", top: "0%" },
                e: { left: "100%", top: "50%" },
                se: { left: "100%", top: "100%" },
                s: { left: "50%", top: "100%" },
                sw: { left: "0%", top: "100%" },
                w: { left: "0%", top: "50%" },
              };
              return (
                <div
                  className={`annotation-handle annotation-handle--${handle}`}
                  key={handle}
                  onPointerDown={(e) => handleAnnotationResizeHandlePointerDown(handle, e)}
                  style={posMap[handle]}
                />
              );
            })
          : null}
        {isPencil
          ? (["nw", "ne", "se", "sw"] as BoxResizeHandle[]).map((handle) => {
              const posMap: Record<string, { left: string; top: string }> = {
                nw: { left: "0%", top: "0%" },
                ne: { left: "100%", top: "0%" },
                se: { left: "100%", top: "100%" },
                sw: { left: "0%", top: "100%" },
              };
              return (
                <div
                  className={`annotation-handle annotation-handle--${handle}`}
                  key={handle}
                  onPointerDown={(e) => handleAnnotationResizeHandlePointerDown(handle, e)}
                  style={posMap[handle]}
                />
              );
            })
          : null}
      </div>
    );
  }

  return (
    <main
      className="flameshot-overlay"
      onContextMenu={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <div
        className={
          activeSelectionDrag
            ? "flameshot-stage flameshot-stage--dragging"
            : "flameshot-stage"
        }
        onPointerCancel={handleStagePointerUp}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        ref={stageRef}
        style={
          activeSelectionDrag
            ? { cursor: activeSelectionDrag === "move" ? "grabbing" : HANDLE_CURSORS[activeSelectionDrag] }
            : undefined
        }
      >
        <div className="flameshot-mask" style={selectionMetrics.topMask} />
        <div className="flameshot-mask" style={selectionMetrics.leftMask} />
        <div className="flameshot-mask" style={selectionMetrics.rightMask} />
        <div className="flameshot-mask" style={selectionMetrics.bottomMask} />

        <div className="flameshot-selection flameshot-selection--editing" style={selectionMetrics.boxStyle}>
          {isToolbarHost ? (
            <span
              className="flameshot-dimensions flameshot-dimensions--draggable"
              onPointerDown={handleSelectionMovePointerDown}
              title={t("Arrastar selecao")}
            >
              {selection.width} x {selection.height}
            </span>
          ) : null}
          <div
            className={`flameshot-editor-frame ${
              !activeTool
                ? hoveredAnnotationId
                  ? "flameshot-editor-frame--pointer"
                  : "flameshot-editor-frame--move"
                : ""
            }`}
            onClick={handleClick}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onWheel={handleWheel}
            ref={frameRef}
            style={
              !activeTool
                ? {
                    cursor: activeAnnotationDrag
                      ? activeAnnotationDrag === "move"
                        ? "grabbing"
                        : (HANDLE_CURSORS[activeAnnotationDrag as ResizeHandle] ?? "crosshair")
                      : activeSelectionDrag === "move"
                        ? "grabbing"
                        : hoveredAnnotationId
                          ? "pointer"
                          : "move",
                  }
                : undefined
            }
          >
            <canvas className="flameshot-editor-canvas" ref={canvasRef} />
            {selectedAnnotation && !activeTool ? renderSelectionBoxAndHandles(selectedAnnotation) : null}
            {textDraft ? (
              <textarea
                rows={1}
                className="canvas-inline-text canvas-inline-text--overlay"
                onBlur={commitTextDraft}
                onChange={(event) => {
                  const target = event.currentTarget;
                  target.style.height = "auto";
                  target.style.height = `${target.scrollHeight}px`;
                  const newValue = target.value;
                  setTextDraft((currentDraft) =>
                    currentDraft
                      ? { ...currentDraft, value: newValue }
                      : currentDraft,
                  );
                }}
                onClick={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                onMouseUp={(event) => event.stopPropagation()}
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
                onPointerDown={(event) => event.stopPropagation()}
                onPointerUp={(event) => event.stopPropagation()}
                onPointerMove={(event) => event.stopPropagation()}
                ref={textInputRef as any}
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                style={{
                  color: settings.color,
                  fontSize: `${Math.max(18, settings.strokeWidth * 6) * textDraft.scale}px`,
                  left: `${(textDraft.x / selection.width) * 100}%`,
                  top: `${(textDraft.y / selection.height) * 100}%`,
                  maxWidth: `calc(100% - ${(textDraft.x / selection.width) * 100}% - 10px)`
                }}
                value={textDraft.value}
              />
            ) : null}
          </div>

          {onSelectionChange ? (
            <>
              {(["n", "e", "s", "w"] as const).map((edge) => (
                <span
                  aria-label={t("Arrastar selecao")}
                  className={`flameshot-selection-move-edge flameshot-selection-move-edge--${edge}`}
                  key={`move-${edge}`}
                  onPointerDown={handleSelectionMovePointerDown}
                  role="button"
                  title={t("Arrastar selecao")}
                />
              ))}
              {RESIZE_HANDLES.map((handle) => (
                <span
                  className={`flameshot-handle flameshot-handle--${handle}`}
                  key={handle}
                  onPointerDown={(event) => handleResizeHandlePointerDown(event, handle)}
                />
              ))}
            </>
          ) : null}
        </div>

        {isToolbarHost ? (
          <>
            {onStartRecording ? (
              <RecordingToolbar
                actionsRef={toolbarRef}
                autoFocus={recordingIntent}
                initialAudio={recordingAudio}
                onStart={onStartRecording}
                selection={selection}
                starting={recordingStarting}
                style={recordingToolbarStyle}
              />
            ) : null}
            <div
              aria-label={t("Ferramentas de anotacao")}
              className={
                compactToolGrid
                  ? "flameshot-toolbar flameshot-toolbar--tools flameshot-toolbar--tools-compact"
                  : "flameshot-toolbar flameshot-toolbar--tools"
              }
              onPointerDown={(event) => event.stopPropagation()}
              ref={toolToolbarRef}
              role="toolbar"
              style={toolToolbarStyle}
            >
              {toolActions.map((action) => (
                <OverlayToolbarButton
                  active={action.active}
                  compact
                  icon={action.icon}
                  key={action.title}
                  onClick={action.onClick}
                  title={action.title}
                />
              ))}
            </div>

            <div
              aria-label={t("Acoes da captura")}
              className="flameshot-toolbar flameshot-toolbar--actions"
              onPointerDown={(event) => event.stopPropagation()}
              ref={toolbarRef}
              role="toolbar"
              style={selectionMetrics.toolbarStyle}
            >
              {actionButtons.map((action) => (
                <OverlayToolbarButton
                  compact
                  icon={action.icon}
                  key={action.title}
                  onClick={action.onClick}
                  title={action.title}
                />
              ))}
              <div aria-hidden="true" className="overlay-toolbar-divider" />
              <div aria-label={t("Cor da anotação")} className="overlay-swatches" role="group">
                {overlayColorOptions.map((colorOption) => (
                  <button
                    aria-label={t("Usar cor {0}", colorOption)}
                    aria-pressed={isSameColor(colorOption, settings.color)}
                    className="overlay-swatch"
                    key={colorOption}
                    onClick={() => handleColorChange(colorOption)}
                    style={{ color: colorOption }}
                    title={t("Usar cor {0}", colorOption)}
                    type="button"
                  />
                ))}
                <label className="overlay-custom-color">
                  <input
                    aria-label={t("Selecionar cor personalizada")}
                    onChange={(event) => handleColorChange(event.currentTarget.value)}
                    title={t("Selecionar cor personalizada")}
                    type="color"
                    value={toColorInputValue(settings.color)}
                  />
                  <span aria-hidden="true" className="overlay-custom-color__icon" />
                </label>
              </div>
              <div aria-label={t("Espessura do traço")} className="overlay-thickness" role="group">
                <OverlayToolbarButton compact icon="minus" onClick={() => handleStrokeWidthChange(settings.strokeWidth - 1)} title={t("Reduzir espessura")} />
                <output className="overlay-thickness__value">
                  {settings.strokeWidth}<span>px</span>
                </output>
                <OverlayToolbarButton compact icon="plus" onClick={() => handleStrokeWidthChange(settings.strokeWidth + 1)} title={t("Aumentar espessura")} />
              </div>
            </div>
          </>
        ) : null}

        {errorMessage ? <div className="overlay-error" role="alert">{nativeMessage(errorMessage)}</div> : null}
      </div>
    </main>
  );
}
