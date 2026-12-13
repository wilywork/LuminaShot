import type { Region } from "../../../../types/luminashot";

export interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SelectionMetrics {
  boxStyle: React.CSSProperties;
  toolbarStyle: React.CSSProperties;
  topMask: React.CSSProperties;
  leftMask: React.CSSProperties;
  rightMask: React.CSSProperties;
  bottomMask: React.CSSProperties;
}

export type ResizeHandle = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";

export const RESIZE_HANDLES: ResizeHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export const HANDLE_CURSORS: Record<ResizeHandle, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
};

/**
 * Each edge named in the handle follows the pointer; normalizeRegion re-orders
 * the corners, so dragging past the opposite edge flips the selection instead
 * of jamming at zero size.
 */
export function resizeRegionWithHandle(
  origin: Region,
  handle: ResizeHandle,
  pointX: number,
  pointY: number,
): Region {
  const x0 = handle.includes("w") ? pointX : origin.x;
  const x1 = handle.includes("e") ? pointX : origin.x + origin.width;
  const y0 = handle.includes("n") ? pointY : origin.y;
  const y1 = handle.includes("s") ? pointY : origin.y + origin.height;

  return normalizeRegion(x0, y0, x1, y1);
}

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function normalizeRegion(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): Region {
  return {
    x: Math.round(Math.min(startX, endX)),
    y: Math.round(Math.min(startY, endY)),
    width: Math.max(1, Math.round(Math.abs(endX - startX))),
    height: Math.max(1, Math.round(Math.abs(endY - startY))),
  };
}

/**
 * Converts a pointer event position into workspace (capture) coordinates,
 * mapping through the viewport this overlay window is showing.
 */
export function pointFromClient(
  clientX: number,
  clientY: number,
  containerBounds: DOMRect,
  viewport: ViewportRect,
  workspace: { width: number; height: number },
) {
  const x =
    viewport.x + ((clientX - containerBounds.left) / containerBounds.width) * viewport.width;
  const y =
    viewport.y + ((clientY - containerBounds.top) / containerBounds.height) * viewport.height;

  return {
    x: clamp(x, 0, workspace.width),
    y: clamp(y, 0, workspace.height),
  };
}

export function clientFromPoint(
  workspaceX: number,
  workspaceY: number,
  containerBounds: { height: number; left: number; top: number; width: number },
  viewport: ViewportRect,
) {
  const clientX =
    containerBounds.left +
    ((workspaceX - viewport.x) / (viewport.width || 1)) * containerBounds.width;
  const clientY =
    containerBounds.top +
    ((workspaceY - viewport.y) / (viewport.height || 1)) * containerBounds.height;

  return {
    x: Math.round(clientX),
    y: Math.round(clientY),
  };
}

export function isPointInViewport(
  pointX: number,
  pointY: number,
  viewport: ViewportRect,
) {
  return (
    pointX >= viewport.x &&
    pointX < viewport.x + viewport.width &&
    pointY >= viewport.y &&
    pointY < viewport.y + viewport.height
  );
}

/**
 * With one overlay window per monitor, the selection is broadcast to every
 * overlay so the highlight stays in sync — but floating UI (toolbar, badges)
 * must render on a single window. The owner is the overlay whose viewport
 * contains the selection center. If the center falls in a gap, use the
 * monitor with the largest visible part of the selection.
 */
export function isSelectionAnchorInViewport(
  selection: Region,
  viewport: ViewportRect,
  viewports?: ViewportRect[],
) {
  const centerX = selection.x + selection.width / 2;
  const centerY = selection.y + selection.height / 2;
  if (!viewports?.length) return isPointInViewport(centerX, centerY, viewport);

  let owner = viewports.find((candidate) => isPointInViewport(centerX, centerY, candidate));
  if (!owner) {
    let largestArea = 0;
    for (const candidate of viewports) {
      if (!selectionIntersectsViewport(selection, candidate)) continue;
      const width = Math.min(selection.x + selection.width, candidate.x + candidate.width) - Math.max(selection.x, candidate.x);
      const height = Math.min(selection.y + selection.height, candidate.y + candidate.height) - Math.max(selection.y, candidate.y);
      const area = width * height;
      if (area > largestArea) {
        largestArea = area;
        owner = candidate;
      }
    }
  }

  return owner?.x === viewport.x && owner.y === viewport.y && owner.width === viewport.width && owner.height === viewport.height;
}

/** True when any part of the selection is visible inside this viewport. */
export function selectionIntersectsViewport(selection: Region, viewport: ViewportRect) {
  return (
    selection.x < viewport.x + viewport.width &&
    selection.x + selection.width > viewport.x &&
    selection.y < viewport.y + viewport.height &&
    selection.y + selection.height > viewport.y
  );
}

/**
 * Computes percentage-based styles for the selection box, the four dim masks
 * around it and the floating toolbar anchor, all relative to the viewport of
 * the current overlay window.
 */
export function computeSelectionMetrics(
  selection: Region,
  viewport: ViewportRect,
  toolbarClearance: number,
): SelectionMetrics {
  const left = ((selection.x - viewport.x) / viewport.width) * 100;
  const top = ((selection.y - viewport.y) / viewport.height) * 100;
  const width = (selection.width / viewport.width) * 100;
  const height = (selection.height / viewport.height) * 100;

  // When the selection crosses into another monitor these percentages go
  // negative/over 100. A negative width/height is invalid CSS and the CSSOM
  // silently keeps the previous value, leaving a stale mask on screen — so
  // every mask edge is clamped to the viewport before building the styles.
  const maskLeft = clamp(left, 0, 100);
  const maskTop = clamp(top, 0, 100);
  const maskRight = clamp(left + width, 0, 100);
  const maskBottom = clamp(top + height, 0, 100);

  const selectionBottom = selection.y + selection.height;
  const toolbarFitsBelow =
    selectionBottom + toolbarClearance < viewport.y + viewport.height;

  return {
    boxStyle: {
      left: `${left}%`,
      top: `${top}%`,
      width: `${width}%`,
      height: `${height}%`,
    },
    toolbarStyle: {
      left: `${clamp(left + width / 2, 12, 88)}%`,
      top: toolbarFitsBelow
        ? `calc(${clamp(top + height, 0, 100)}% + 6px)`
        : `calc(${clamp(top, 0, 100)}% - ${toolbarClearance}px)`,
    },
    topMask: { left: "0%", top: "0%", width: "100%", height: `${maskTop}%` },
    leftMask: {
      left: "0%",
      top: `${maskTop}%`,
      width: `${maskLeft}%`,
      height: `${maskBottom - maskTop}%`,
    },
    rightMask: {
      left: `${maskRight}%`,
      top: `${maskTop}%`,
      width: `${100 - maskRight}%`,
      height: `${maskBottom - maskTop}%`,
    },
    bottomMask: {
      left: "0%",
      top: `${maskBottom}%`,
      width: "100%",
      height: `${100 - maskBottom}%`,
    },
  };
}

/**
 * Styles that place the full source image inside the selection box so the
 * selected area shows the exact same pixels (and rendering pipeline) as the
 * frozen background image — no canvas color shift.
 */
export function computeBackdropStyle(
  selection: Region,
  source: { width: number; height: number },
): React.CSSProperties {
  return {
    width: `${(source.width / selection.width) * 100}%`,
    height: `${(source.height / selection.height) * 100}%`,
    left: `${(-selection.x / selection.width) * 100}%`,
    top: `${(-selection.y / selection.height) * 100}%`,
  };
}
