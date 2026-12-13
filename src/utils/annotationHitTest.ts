import type { Annotation } from "../types/luminashot";

export interface AnnotationBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type BoxResizeHandle =
  | "nw"
  | "n"
  | "ne"
  | "e"
  | "se"
  | "s"
  | "sw"
  | "w";

export type LineResizeHandle = "start" | "end";

export type AnnotationResizeHandle = BoxResizeHandle | LineResizeHandle;

/**
 * Calculates Euclidean distance from a point (px, py) to a line segment (x1, y1) -> (x2, y2).
 */
export function pointToSegmentDistance(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(px - x1, py - y1);
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Estimates text width and height given text and fontSize.
 */
export function estimateTextDimensions(text: string, fontSize: number): { width: number; height: number } {
  const lines = text.split("\n");
  let maxLineLen = 1;
  for (const line of lines) {
    if (line.length > maxLineLen) {
      maxLineLen = line.length;
    }
  }
  // Approximate proportional font width factor ~0.62 of fontSize
  const width = Math.max(24, Math.round(maxLineLen * fontSize * 0.62 + 8));
  const lineHeight = Math.max(fontSize * 1.15, fontSize + 2);
  const height = Math.max(20, Math.round(lines.length * lineHeight + 4));
  return { width, height };
}

/**
 * Returns the axis-aligned bounding box of any annotation in canvas coordinates.
 */
export function getAnnotationBounds(annotation: Annotation): AnnotationBounds {
  switch (annotation.kind) {
    case "rectangle":
    case "circle":
    case "highlight":
    case "solid":
    case "blur":
    case "pixelate": {
      const minX = Math.min(annotation.x, annotation.x + annotation.width);
      const minY = Math.min(annotation.y, annotation.y + annotation.height);
      const width = Math.abs(annotation.width);
      const height = Math.abs(annotation.height);
      return { x: minX, y: minY, width, height };
    }
    case "line":
    case "arrow": {
      const minX = Math.min(annotation.fromX, annotation.toX);
      const minY = Math.min(annotation.fromY, annotation.toY);
      const width = Math.max(1, Math.abs(annotation.toX - annotation.fromX));
      const height = Math.max(1, Math.abs(annotation.toY - annotation.fromY));
      return { x: minX, y: minY, width, height };
    }
    case "number": {
      const r = Math.max(12, annotation.radius);
      return {
        x: annotation.x - r,
        y: annotation.y - r,
        width: r * 2,
        height: r * 2,
      };
    }
    case "text": {
      const { width, height } = estimateTextDimensions(annotation.text, annotation.fontSize);
      return {
        x: annotation.x,
        y: annotation.y,
        width,
        height,
      };
    }
    case "pencil": {
      if (annotation.points.length === 0) {
        return { x: 0, y: 0, width: 0, height: 0 };
      }
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const pt of annotation.points) {
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.y > maxY) maxY = pt.y;
      }
      return {
        x: minX,
        y: minY,
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
      };
    }
  }
}

/**
 * Tests whether a point (px, py) hits an annotation.
 * Returns true if the point falls within the interactive hit area of the annotation.
 */
export function hitTestAnnotation(
  annotation: Annotation,
  px: number,
  py: number,
  tolerance = 8,
): boolean {
  switch (annotation.kind) {
    case "line": {
      const tol = Math.max(tolerance, annotation.strokeWidth / 2 + 4);
      return pointToSegmentDistance(px, py, annotation.fromX, annotation.fromY, annotation.toX, annotation.toY) <= tol;
    }
    case "arrow": {
      const tol = Math.max(tolerance, annotation.strokeWidth / 2 + 4);
      if (pointToSegmentDistance(px, py, annotation.fromX, annotation.fromY, annotation.toX, annotation.toY) <= tol) {
        return true;
      }
      // Arrow tip hit check
      const tipDist = Math.hypot(px - annotation.toX, py - annotation.toY);
      return tipDist <= Math.max(tol * 1.5, annotation.strokeWidth * 2.5);
    }
    case "rectangle": {
      const minX = Math.min(annotation.x, annotation.x + annotation.width);
      const maxX = Math.max(annotation.x, annotation.x + annotation.width);
      const minY = Math.min(annotation.y, annotation.y + annotation.height);
      const maxY = Math.max(annotation.y, annotation.y + annotation.height);
      const tol = Math.max(tolerance, annotation.strokeWidth / 2 + 4);

      // Outside expanded box
      if (px < minX - tol || px > maxX + tol || py < minY - tol || py > maxY + tol) {
        return false;
      }

      // If close to any of the 4 borders
      const nearLeft = Math.abs(px - minX) <= tol;
      const nearRight = Math.abs(px - maxX) <= tol;
      const nearTop = Math.abs(py - minY) <= tol;
      const nearBottom = Math.abs(py - maxY) <= tol;

      if (nearLeft || nearRight || nearTop || nearBottom) {
        return true;
      }

      // Inside rectangle is also hit
      return px >= minX && px <= maxX && py >= minY && py <= maxY;
    }
    case "circle": {
      const minX = Math.min(annotation.x, annotation.x + annotation.width);
      const minY = Math.min(annotation.y, annotation.y + annotation.height);
      const w = Math.abs(annotation.width);
      const h = Math.abs(annotation.height);
      const cx = minX + w / 2;
      const cy = minY + h / 2;
      const rx = w / 2;
      const ry = h / 2;
      if (rx <= 0 || ry <= 0) return false;

      const normDist = Math.pow((px - cx) / rx, 2) + Math.pow((py - cy) / ry, 2);
      // Inside ellipse or slightly outside border
      const tolX = (tolerance + annotation.strokeWidth / 2) / rx;
      const tolY = (tolerance + annotation.strokeWidth / 2) / ry;
      const maxNorm = Math.pow(1 + Math.max(tolX, tolY), 2);

      return normDist <= maxNorm;
    }
    case "solid":
    case "highlight":
    case "blur":
    case "pixelate": {
      const minX = Math.min(annotation.x, annotation.x + annotation.width);
      const maxX = Math.max(annotation.x, annotation.x + annotation.width);
      const minY = Math.min(annotation.y, annotation.y + annotation.height);
      const maxY = Math.max(annotation.y, annotation.y + annotation.height);
      return px >= minX - tolerance && px <= maxX + tolerance && py >= minY - tolerance && py <= maxY + tolerance;
    }
    case "number": {
      const r = Math.max(12, annotation.radius);
      const dist = Math.hypot(px - annotation.x, py - annotation.y);
      return dist <= r + tolerance;
    }
    case "text": {
      const bounds = getAnnotationBounds(annotation);
      return (
        px >= bounds.x - tolerance &&
        px <= bounds.x + bounds.width + tolerance &&
        py >= bounds.y - tolerance &&
        py <= bounds.y + bounds.height + tolerance
      );
    }
    case "pencil": {
      const tol = Math.max(tolerance, annotation.strokeWidth / 2 + 4);
      const pts = annotation.points;
      if (pts.length === 0) return false;
      if (pts.length === 1) {
        return Math.hypot(px - pts[0].x, py - pts[0].y) <= tol;
      }
      for (let i = 0; i < pts.length - 1; i += 1) {
        if (pointToSegmentDistance(px, py, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) <= tol) {
          return true;
        }
      }
      return false;
    }
  }
}

/**
 * Finds the top-most annotation at given canvas coordinates.
 * Annotations later in the array are rendered on top, so we search in reverse order.
 */
export function findTopmostAnnotationAtPoint(
  annotations: Annotation[],
  px: number,
  py: number,
  tolerance = 8,
): Annotation | null {
  for (let i = annotations.length - 1; i >= 0; i -= 1) {
    if (hitTestAnnotation(annotations[i], px, py, tolerance)) {
      return annotations[i];
    }
  }
  return null;
}

/**
 * Translates an annotation by (dx, dy).
 */
export function translateAnnotation<T extends Annotation>(annotation: T, dx: number, dy: number): T {
  const roundDx = Math.round(dx);
  const roundDy = Math.round(dy);

  switch (annotation.kind) {
    case "rectangle":
    case "circle":
    case "highlight":
    case "solid":
    case "blur":
    case "pixelate":
      return {
        ...annotation,
        x: annotation.x + roundDx,
        y: annotation.y + roundDy,
      };
    case "line":
    case "arrow":
      return {
        ...annotation,
        fromX: annotation.fromX + roundDx,
        fromY: annotation.fromY + roundDy,
        toX: annotation.toX + roundDx,
        toY: annotation.toY + roundDy,
      };
    case "number":
    case "text":
      return {
        ...annotation,
        x: annotation.x + roundDx,
        y: annotation.y + roundDy,
      };
    case "pencil":
      return {
        ...annotation,
        points: annotation.points.map((p) => ({
          x: p.x + roundDx,
          y: p.y + roundDy,
        })),
      };
  }
}

/**
 * Resizes an annotation given an active handle and pointer offset.
 */
export function resizeAnnotation<T extends Annotation>(
  originAnnotation: T,
  handle: AnnotationResizeHandle,
  dx: number,
  dy: number,
): T {
  const roundDx = Math.round(dx);
  const roundDy = Math.round(dy);

  if (originAnnotation.kind === "line" || originAnnotation.kind === "arrow") {
    if (handle === "start") {
      return {
        ...originAnnotation,
        fromX: originAnnotation.fromX + roundDx,
        fromY: originAnnotation.fromY + roundDy,
      };
    }
    if (handle === "end") {
      return {
        ...originAnnotation,
        toX: originAnnotation.toX + roundDx,
        toY: originAnnotation.toY + roundDy,
      };
    }
    return originAnnotation;
  }

  if (
    originAnnotation.kind === "rectangle" ||
    originAnnotation.kind === "circle" ||
    originAnnotation.kind === "highlight" ||
    originAnnotation.kind === "solid" ||
    originAnnotation.kind === "blur" ||
    originAnnotation.kind === "pixelate"
  ) {
    let { x, y, width, height } = originAnnotation;

    // Normalize initial bounds to positive width/height
    if (width < 0) {
      x += width;
      width = -width;
    }
    if (height < 0) {
      y += height;
      height = -height;
    }

    switch (handle) {
      case "nw":
        x += roundDx;
        y += roundDy;
        width -= roundDx;
        height -= roundDy;
        break;
      case "n":
        y += roundDy;
        height -= roundDy;
        break;
      case "ne":
        y += roundDy;
        width += roundDx;
        height -= roundDy;
        break;
      case "e":
        width += roundDx;
        break;
      case "se":
        width += roundDx;
        height += roundDy;
        break;
      case "s":
        height += roundDy;
        break;
      case "sw":
        x += roundDx;
        width -= roundDx;
        height += roundDy;
        break;
      case "w":
        x += roundDx;
        width -= roundDx;
        break;
    }

    // Guard against negative dimensions
    if (width < 4) width = 4;
    if (height < 4) height = 4;

    return {
      ...originAnnotation,
      x,
      y,
      width,
      height,
    };
  }

  if (originAnnotation.kind === "pencil") {
    const bounds = getAnnotationBounds(originAnnotation);
    if (bounds.width <= 0 || bounds.height <= 0) return originAnnotation;

    let targetWidth = bounds.width;
    let targetHeight = bounds.height;
    let targetX = bounds.x;
    let targetY = bounds.y;

    switch (handle) {
      case "se":
        targetWidth += roundDx;
        targetHeight += roundDy;
        break;
      case "e":
        targetWidth += roundDx;
        break;
      case "s":
        targetHeight += roundDy;
        break;
      case "nw":
        targetX += roundDx;
        targetY += roundDy;
        targetWidth -= roundDx;
        targetHeight -= roundDy;
        break;
      default:
        targetWidth += roundDx;
        targetHeight += roundDy;
        break;
    }

    if (targetWidth < 8) targetWidth = 8;
    if (targetHeight < 8) targetHeight = 8;

    const scaleX = targetWidth / bounds.width;
    const scaleY = targetHeight / bounds.height;

    return {
      ...originAnnotation,
      points: originAnnotation.points.map((p) => ({
        x: Math.round(targetX + (p.x - bounds.x) * scaleX),
        y: Math.round(targetY + (p.y - bounds.y) * scaleY),
      })),
    };
  }

  return originAnnotation;
}
