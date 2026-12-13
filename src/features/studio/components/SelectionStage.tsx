import { t } from "../../../i18n";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  getCursorPositionNative,
  getOverlayPointerOwnerNative,
  watchOverlayPointerNative,
} from "../../../lib/nativeCapture";
import {
  CAPTURE_OVERLAY_POINTER_ACTIVE_EVENT,
  detectLinuxPlatform,
  type OverlayPointerActiveMessage,
} from "../../../lib/overlayWindow";
import type { CaptureAsset, Region } from "../../../types/luminashot";
import { SelectionHint } from "./selection/SelectionHint";
import {
  SelectionToolbar,
  type SelectionToolbarAction,
} from "./selection/SelectionToolbar";
import {
  clamp,
  clientFromPoint,
  computeSelectionMetrics,
  HANDLE_CURSORS,
  isPointInViewport,
  isSelectionAnchorInViewport,
  normalizeRegion,
  pointFromClient,
  RESIZE_HANDLES,
  resizeRegionWithHandle,
  type ResizeHandle,
  type ViewportRect,
} from "./selection/selectionGeometry";

const TOOLBAR_CLEARANCE_PX = 84;
// The overlay is shown around the time this component mounts, so the compositor
// may not have delivered the pointer enter yet on the first poll. Keep asking
// briefly; the window that owns the pointer normally answers within a frame.
const POINTER_OWNER_POLL_INTERVAL_MS = 40;
const POINTER_OWNER_POLL_TIMEOUT_MS = 900;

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

interface SelectionStageProps {
  capture: CaptureAsset;
  /** False while another monitor is editing: dimmed, outline only, no input. */
  interactive?: boolean;
  onCancel: () => void;
  onConfirm: (selection?: Region) => void;
  onCopy?: () => void;
  onCopyPath?: () => void;
  onReveal?: () => void;
  onSave?: () => void;
  onSelectFull: () => void;
  onSelectionChange: (selection: Region | null) => void;
  selection: Region | null;
  viewport?: ViewportRect;
  viewports?: ViewportRect[];
  recordingAvailable?: boolean;
  recordingIntent?: boolean;
}

interface DragState {
  pointerId: number;
  mode: "create" | "move" | "resize";
  handle: ResizeHandle | null;
  startX: number;
  startY: number;
  /** Selection at pointer-down; move/resize are computed against it. */
  origin: Region | null;
}

export function SelectionStage({
  capture,
  interactive = true,
  onCancel,
  onConfirm,
  onCopy,
  onCopyPath,
  onReveal,
  onSave,
  onSelectFull,
  onSelectionChange,
  selection,
  viewport,
  viewports,
  recordingAvailable = false,
  recordingIntent = false,
}: SelectionStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<DragState | null>(null);
  const windowLabelRef = useRef<string>(getInitialWindowLabel());
  const effectiveViewport: ViewportRect = useMemo(
    () => viewport ?? { x: 0, y: 0, width: capture.width, height: capture.height },
    [viewport, capture.width, capture.height],
  );
  // Starts empty on purpose. capture.cursorX/Y comes from the same global
  // cursor query as getCursorPositionNative, and on Wayland that query returns
  // the spot where the pointer last left an overlay rather than where it is
  // now. Seeding from it painted the hint on the monitor the previous capture
  // ended on, at that old position, on top of the hint the monitor really under
  // the cursor was drawing. The hint is now placed only from a trusted native
  // reading or from a real DOM pointer event.
  const [hintPosition, setHintPosition] = useState<{ x: number; y: number } | null>(null);
  // Whether this window currently owns the hint. Ownership is exclusive: both
  // sources that can grant it — the backend pointer-owner query and a DOM
  // pointer event — can only ever be true for the window under the cursor.
  const hintOwnedRef = useRef(false);
  // The effect below re-runs on every selection change; the pointer query only
  // makes sense once, right after the overlay appears.
  const pointerProbeStartedRef = useRef(false);
  // Mirrors dragStateRef for rendering: locks the stage cursor and disables
  // handle hit-areas while a drag is in flight.
  const [activeDrag, setActiveDrag] = useState<"create" | "move" | ResizeHandle | null>(null);
  const hasSelection = Boolean(selection && selection.width > 1 && selection.height > 1);
  const quickActions = [
    {
      compact: true,
      icon: "close",
      onClick: onCancel,
      title: t("Cancelar captura (Esc)"),
    },
    onCopy
      ? {
          compact: true,
          icon: "copy",
          onClick: onCopy,
          title: t("Copiar imagem (Ctrl+C)"),
        }
      : null,
    onSave
      ? {
          compact: true,
          icon: "save",
          onClick: onSave,
          title: t("Salvar captura (Ctrl+S)"),
        }
      : null,
    onCopyPath
      ? {
          icon: "path",
          label: t("Caminho"),
          onClick: onCopyPath,
          title: t("Copiar caminho do arquivo (Ctrl+Shift+C)"),
        }
      : null,
    onReveal
      ? {
          compact: true,
          icon: "folder",
          onClick: onReveal,
          title: t("Abrir pasta do arquivo (Ctrl+O)"),
        }
      : null,
    {
      icon: "fullscreen",
      label: t("Tela inteira"),
      onClick: onSelectFull,
      title: t("Selecionar tela inteira (Espaco)"),
    },
  ].filter(Boolean) as SelectionToolbarAction[];

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const step = event.ctrlKey || event.metaKey ? 10 : 1;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
        return;
      }

      if (!interactive) {
        return;
      }

      if (event.key === "Enter" && hasSelection) {
        onConfirm();
      }

      if (event.key === " ") {
        event.preventDefault();
        onSelectFull();
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === "c" &&
        hasSelection &&
        onCopy
      ) {
        event.preventDefault();
        onCopy();
      }

      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "s" && hasSelection && onSave) {
        event.preventDefault();
        onSave();
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "c" &&
        hasSelection &&
        onCopyPath
      ) {
        event.preventDefault();
        onCopyPath();
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "o" && hasSelection && onReveal) {
        event.preventDefault();
        onReveal();
      }

      if (!event.ctrlKey && !event.metaKey && !event.altKey && hasSelection) {
        if (selection && event.key.startsWith("Arrow")) {
          event.preventDefault();

          const axisX = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
          const axisY = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;

          if (axisX === 0 && axisY === 0) {
            return;
          }

          if (event.shiftKey) {
            const nextWidth = clamp(
              selection.width + axisX * step,
              1,
              capture.width - selection.x,
            );
            const nextHeight = clamp(
              selection.height + axisY * step,
              1,
              capture.height - selection.y,
            );

            onSelectionChange({
              ...selection,
              width: nextWidth,
              height: nextHeight,
            });
            return;
          }

          const nextX = clamp(
            selection.x + axisX * step,
            0,
            capture.width - selection.width,
          );
          const nextY = clamp(
            selection.y + axisY * step,
            0,
            capture.height - selection.height,
          );

          onSelectionChange({
            ...selection,
            x: nextX,
            y: nextY,
          });
        }
      }
    }

    window.focus();
    containerRef.current?.focus();

    let unlistenPointerActive: (() => void) | undefined;

    function showHint(position: { x: number; y: number }) {
      hintOwnedRef.current = true;
      setHintPosition(position);
    }

    function hideHint() {
      hintOwnedRef.current = false;
      setHintPosition(null);
    }

    // Read through a call so TypeScript does not carry a narrowing of this ref
    // across the awaits below, where a DOM event can change it.
    function hintOwned() {
      return hintOwnedRef.current;
    }

    /** Tell the other overlays to drop their hint: the pointer is over here. */
    function claimPointer() {
      if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
        return;
      }

      const message: OverlayPointerActiveMessage = { sourceLabel: windowLabelRef.current };

      void emit(CAPTURE_OVERLAY_POINTER_ACTIVE_EVENT, message).catch(() => undefined);
    }

    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void listen<OverlayPointerActiveMessage>(
        CAPTURE_OVERLAY_POINTER_ACTIVE_EVENT,
        (event) => {
          const payload = event.payload;

          if (!payload || payload.sourceLabel === windowLabelRef.current) {
            return;
          }

          hideHint();
        },
      ).then((unlisten) => {
        unlistenPointerActive = unlisten;
      }).catch(() => undefined);
    }

    // Probed once per mount. The backend reports which overlay window the
    // pointer is inside, which answers placement and ownership in one call — no
    // election here, and correct on Wayland, where no global cursor position
    // exists. Polled because the overlay is still being shown when this runs.
    //
    // Waiting for a DOM pointer event instead is not enough: these overlay
    // windows are reused between captures, and WebKit does not re-fire
    // pointerover for a window it still believes the cursor is inside, which
    // left the hint missing until the mouse moved.
    if (!pointerProbeStartedRef.current) {
      pointerProbeStartedRef.current = true;
      void probePointerOwner();
    }

    async function probePointerOwner() {
      const label = windowLabelRef.current;
      const hasTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

      if (hasTauri && label && detectLinuxPlatform()) {
        // Arms the crossing events this query reads. Idempotent, and safe to
        // call after the overlay is already on screen.
        await watchOverlayPointerNative(label).catch(() => undefined);

        for (
          let waited = 0;
          waited <= POINTER_OWNER_POLL_TIMEOUT_MS;
          waited += POINTER_OWNER_POLL_INTERVAL_MS
        ) {
          if (hintOwned()) {
            // A DOM pointer event already settled it.
            return;
          }

          const owner = await getOverlayPointerOwnerNative().catch(() => null);

          if (hintOwned()) {
            return;
          }

          if (owner) {
            if (owner.label === label) {
              // Scaled through the window size the backend reported, so the
              // display scale factor never has to be reasoned about.
              showHint({
                x: (owner.x / owner.width) * window.innerWidth,
                y: (owner.y / owner.height) * window.innerHeight,
              });
            } else {
              hideHint();
            }

            return;
          }

          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, POINTER_OWNER_POLL_INTERVAL_MS);
          });
        }
      }

      // Fallback for platforms with no GTK overlay window to ask (Windows,
      // macOS), where the global cursor query is trustworthy.
      const pos = await getCursorPositionNative().catch(() => null);

      if (!pos || !pos.trusted || hintOwned()) {
        return;
      }

      if (!isPointInViewport(pos.x, pos.y, effectiveViewport)) {
        hideHint();
        return;
      }

      const container = containerRef.current;
      const bounds = container
        ? container.getBoundingClientRect()
        : { height: window.innerHeight, left: 0, top: 0, width: window.innerWidth };

      showHint(clientFromPoint(pos.x, pos.y, bounds, effectiveViewport));
    }

    function handleGlobalPointerEvidence(event: PointerEvent) {
      const wasOwned = hintOwnedRef.current;

      hintOwnedRef.current = true;

      // No hint is drawn while dragging or once a selection exists, but the
      // event is still proof of ownership and must silence the siblings.
      if (!dragStateRef.current && !selection) {
        setHintPosition({ x: event.clientX, y: event.clientY });
      }

      if (!wasOwned) {
        claimPointer();
      }
    }

    // Nothing here clears the hint on pointerleave/mouseleave/blur any more.
    // The overlays tile every monitor, so leaving one always means entering a
    // sibling, and that sibling's claim already hides this one. Those DOM
    // events fire spuriously while the overlay is revealed and focus is moved
    // to the primary window — which is what hid the hint on every capture
    // after the first, once the position had settled early enough to be seen.
    window.addEventListener("pointermove", handleGlobalPointerEvidence, { passive: true });
    window.addEventListener("pointerover", handleGlobalPointerEvidence, { passive: true });
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      unlistenPointerActive?.();
      window.removeEventListener("pointermove", handleGlobalPointerEvidence);
      window.removeEventListener("pointerover", handleGlobalPointerEvidence);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    capture.height,
    capture.virtualX,
    capture.virtualY,
    capture.width,
    effectiveViewport,
    hasSelection,
    interactive,
    onCancel,
    onConfirm,
    onCopy,
    onCopyPath,
    onReveal,
    onSave,
    onSelectFull,
    onSelectionChange,
    selection,
  ]);

  function getWorkspacePoint(event: { clientX: number; clientY: number }) {
    const container = containerRef.current;

    if (!container) {
      return null;
    }

    return pointFromClient(
      event.clientX,
      event.clientY,
      container.getBoundingClientRect(),
      effectiveViewport,
      { width: capture.width, height: capture.height },
    );
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!interactive || event.button !== 0) {
      return;
    }

    const container = containerRef.current;
    const point = getWorkspacePoint(event);

    if (!container || !point) {
      return;
    }

    const insideSelection =
      hasSelection &&
      selection &&
      point.x >= selection.x &&
      point.x <= selection.x + selection.width &&
      point.y >= selection.y &&
      point.y <= selection.y + selection.height;

    if (insideSelection && selection) {
      dragStateRef.current = {
        pointerId: event.pointerId,
        mode: "move",
        handle: null,
        startX: point.x,
        startY: point.y,
        origin: selection,
      };
      setActiveDrag("move");
      container.setPointerCapture(event.pointerId);
      return;
    }

    dragStateRef.current = {
      pointerId: event.pointerId,
      mode: "create",
      handle: null,
      startX: point.x,
      startY: point.y,
      origin: null,
    };
    setActiveDrag("create");

    onSelectionChange({
      x: Math.round(point.x),
      y: Math.round(point.y),
      width: 1,
      height: 1,
    });

    container.setPointerCapture(event.pointerId);
  }

  function handleHandlePointerDown(
    event: React.PointerEvent<HTMLSpanElement>,
    handle: ResizeHandle,
  ) {
    if (!interactive || event.button !== 0 || !selection) {
      return;
    }

    const container = containerRef.current;
    const point = getWorkspacePoint(event);

    if (!container || !point) {
      return;
    }

    // Without this the stage's pointer-down would start a fresh selection.
    event.stopPropagation();

    dragStateRef.current = {
      pointerId: event.pointerId,
      mode: "resize",
      handle,
      startX: point.x,
      startY: point.y,
      origin: selection,
    };
    setActiveDrag(handle);
    container.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!interactive) {
      return;
    }

    const dragState = dragStateRef.current;

    // Hint placement and cross-window pointer ownership live in the
    // window-level pointermove/pointerover listener, which sees these events
    // once they bubble. Duplicating them here let this handler place the hint
    // even after a sibling had claimed the cursor.
    if (!dragState) {
      return;
    }

    if (dragState.pointerId !== event.pointerId) {
      return;
    }

    const point = getWorkspacePoint(event);

    if (!point) {
      return;
    }

    if (dragState.mode === "move" && dragState.origin) {
      const origin = dragState.origin;
      onSelectionChange({
        ...origin,
        x: clamp(
          Math.round(origin.x + point.x - dragState.startX),
          0,
          capture.width - origin.width,
        ),
        y: clamp(
          Math.round(origin.y + point.y - dragState.startY),
          0,
          capture.height - origin.height,
        ),
      });
      return;
    }

    if (dragState.mode === "resize" && dragState.origin && dragState.handle) {
      onSelectionChange(
        resizeRegionWithHandle(dragState.origin, dragState.handle, point.x, point.y),
      );
      return;
    }

    onSelectionChange(
      normalizeRegion(dragState.startX, dragState.startY, point.x, point.y),
    );
  }

  function finishDragSelection(
    dragState: DragState,
    event: React.PointerEvent<HTMLDivElement>,
  ): Region | null {
    const point = getWorkspacePoint(event);

    if (!point) {
      return selection;
    }

    if (dragState.mode === "move" && dragState.origin) {
      return {
        ...dragState.origin,
        x: clamp(
          Math.round(dragState.origin.x + point.x - dragState.startX),
          0,
          capture.width - dragState.origin.width,
        ),
        y: clamp(
          Math.round(dragState.origin.y + point.y - dragState.startY),
          0,
          capture.height - dragState.origin.height,
        ),
      };
    }

    if (dragState.mode === "resize" && dragState.origin && dragState.handle) {
      return resizeRegionWithHandle(
        dragState.origin,
        dragState.handle,
        point.x,
        point.y,
      );
    }

    return normalizeRegion(dragState.startX, dragState.startY, point.x, point.y);
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const container = containerRef.current;
    const dragState = dragStateRef.current;

    if (!container || !dragState || dragState.pointerId !== event.pointerId) {
      return;
    }

    const completedSelection = finishDragSelection(dragState, event);

    dragStateRef.current = null;
    setActiveDrag(null);
    container.releasePointerCapture(event.pointerId);

    if (completedSelection) {
      onSelectionChange(completedSelection);

      // The annotation tools are part of the capture UI now. Completing a
      // valid drag enters that unified stage immediately, with no intermediate
      // "Editar" action for the user to discover and click.
      if (completedSelection.width > 1 && completedSelection.height > 1) {
        onConfirm(completedSelection);
      }
    }
  }

  function handlePointerCancel(event: React.PointerEvent<HTMLDivElement>) {
    const container = containerRef.current;
    const dragState = dragStateRef.current;

    if (!container || !dragState || dragState.pointerId !== event.pointerId) {
      return;
    }

    dragStateRef.current = null;
    setActiveDrag(null);

    if (container.hasPointerCapture(event.pointerId)) {
      container.releasePointerCapture(event.pointerId);
    }
  }

  const selectionMetrics = useMemo(
    () =>
      selection
        ? computeSelectionMetrics(selection, effectiveViewport, TOOLBAR_CLEARANCE_PX)
        : null,
    [effectiveViewport, selection],
  );
  // The selection is mirrored on every monitor overlay, but floating UI must
  // appear only on the monitor that owns the selection center.
  const isToolbarHost =
    interactive &&
    !activeDrag &&
    selection !== null &&
    isSelectionAnchorInViewport(selection, effectiveViewport, viewports);

  // While dragging, the pointer is captured by the stage; freezing the cursor
  // there keeps it stable even when the pointer crosses other elements.
  const stageCursor =
    activeDrag === "create"
      ? "crosshair"
      : activeDrag === "move"
        ? "grabbing"
        : activeDrag
          ? HANDLE_CURSORS[activeDrag]
          : undefined;

  return (
    <main
      className="flameshot-overlay"
      onContextMenu={(event) => {
        event.preventDefault();
        onCancel();
      }}
      onPointerEnter={() => window.focus()}
      tabIndex={-1}
    >
      <div
        className={[
          "flameshot-stage",
          interactive ? "" : "flameshot-stage--frozen",
          activeDrag ? "flameshot-stage--dragging" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        onDoubleClick={() => interactive && selection && onConfirm()}
        onPointerCancel={handlePointerCancel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        ref={containerRef}
        style={stageCursor ? { cursor: stageCursor } : undefined}
      >
        {!selection ? <div className="flameshot-mask flameshot-mask--full" /> : null}

        <SelectionHint
          visible={!selection && hintPosition !== null}
          recordingAvailable={recordingAvailable}
          recordingIntent={recordingIntent}
          x={hintPosition?.x ?? 0}
          y={hintPosition?.y ?? 0}
        />

        {selectionMetrics && selection ? (
          <>
            <div className="flameshot-mask" style={selectionMetrics.topMask} />
            <div className="flameshot-mask" style={selectionMetrics.leftMask} />
            <div className="flameshot-mask" style={selectionMetrics.rightMask} />
            <div className="flameshot-mask" style={selectionMetrics.bottomMask} />

            <div className="flameshot-selection" style={selectionMetrics.boxStyle}>
              {isToolbarHost ? (
                <span className="flameshot-dimensions">
                  {selection.width} × {selection.height}
                </span>
              ) : null}

              {interactive && hasSelection
                ? RESIZE_HANDLES.map((handle) => (
                    <span
                      className={`flameshot-handle flameshot-handle--${handle}`}
                      key={handle}
                      onPointerDown={(event) => handleHandlePointerDown(event, handle)}
                    />
                  ))
                : null}

            </div>

            {isToolbarHost ? (
              <SelectionToolbar
                actions={quickActions}
                style={selectionMetrics.toolbarStyle}
              />
            ) : null}
          </>
        ) : null}

      </div>
    </main>
  );
}
