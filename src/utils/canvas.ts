import { t, locale } from "../i18n";
import type {
    Annotation,
    BlurAnnotation,
    CaptureAsset,
    CaptureSource,
    HistoryEntry,
    NumberAnnotation,
    PixelateAnnotation,
    Region,
} from "../types/luminashot";
import { loadImageCached } from "./imageCache";

/**
 * Pixel source for blur/pixelate annotations when the canvas itself does not
 * hold the screenshot (annotations-only rendering over an <img> backdrop).
 * Offsets translate annotation coordinates into source image coordinates.
 */
export interface AnnotationBackdrop {
  image: CanvasImageSource;
  offsetX: number;
  offsetY: number;
}

interface RenderedCapture {
  blob: Blob;
  dataUrl: string;
  height: number;
  width: number;
}

interface EditorCanvasRenderState {
  image: HTMLImageElement | null;
  imageSource: string | null;
  imageLoadId: number;
  pendingFrameId: number | null;
  queuedAsset: CaptureAsset | null;
  queuedAnnotations: Annotation[];
  queuedDraft: Annotation | null;
}

const THUMBNAIL_EDGE = 200;
const editorCanvasRenderStateMap = new WeakMap<HTMLCanvasElement, EditorCanvasRenderState>();

function createId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `shot-${Date.now()}-${Math.round(Math.random() * 1_000_000)}`;
}

function clampSize(size: number) {
  return Math.max(1, Math.round(size));
}

export function createCaptureName(prefix: string) {
  const now = new Date();
  const normalizedPrefix = prefix.trim() || "luminashot";
  const timestamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");

  return `${normalizedPrefix}-${timestamp}`;
}

export function createTimestampLabel() {
  return new Intl.DateTimeFormat(locale(), {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date());
}

export function normalizeRegion(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): Region {
  const x = Math.min(startX, endX);
  const y = Math.min(startY, endY);
  const width = Math.abs(endX - startX);
  const height = Math.abs(endY - startY);

  return {
    x: clampSize(x),
    y: clampSize(y),
    width: clampSize(width),
    height: clampSize(height),
  };
}

/**
 * Shifts an annotation by (dx, dy). Annotations live in selection-local
 * coordinates, so when the selection origin moves the annotations must be
 * translated by the opposite delta to stay anchored to the image pixels.
 */
export function translateAnnotation(annotation: Annotation, dx: number, dy: number): Annotation {
  if (dx === 0 && dy === 0) {
    return annotation;
  }

  if (annotation.kind === "arrow" || annotation.kind === "line") {
    return {
      ...annotation,
      fromX: annotation.fromX + dx,
      fromY: annotation.fromY + dy,
      toX: annotation.toX + dx,
      toY: annotation.toY + dy,
    };
  }

  if (annotation.kind === "pencil") {
    return {
      ...annotation,
      points: annotation.points.map((point) => ({ x: point.x + dx, y: point.y + dy })),
    };
  }

  return {
    ...annotation,
    x: annotation.x + dx,
    y: annotation.y + dy,
  };
}

export function createFullRegion(asset: CaptureAsset): Region {
  return {
    x: 0,
    y: 0,
    width: asset.width,
    height: asset.height,
  };
}

export function isValidRegion(region: Region | null) {
  return Boolean(region && region.width > 4 && region.height > 4);
}

async function loadImage(sourceUrl: string) {
  return await loadImageCached(sourceUrl);
}

async function canvasToBlob(canvas: HTMLCanvasElement) {
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error(t("Nao foi possivel serializar a imagem.")));
        return;
      }

      resolve(blob);
    }, "image/png");
  });
}

function drawArrow(
  context: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  color: string,
  strokeWidth: number,
) {
  const deltaX = toX - fromX;
  const deltaY = toY - fromY;
  const arrowLength = Math.hypot(deltaX, deltaY);
  if (arrowLength < 1) {
    return;
  }

  const angle = Math.atan2(deltaY, deltaX);
  const headLength = Math.max(14, strokeWidth * 4.2);
  const headWidth = Math.max(10, strokeWidth * 3.1);
  const shaftEndX = toX - headLength * Math.cos(angle);
  const shaftEndY = toY - headLength * Math.sin(angle);
  const leftX = shaftEndX + (headWidth / 2) * Math.cos(angle + Math.PI / 2);
  const leftY = shaftEndY + (headWidth / 2) * Math.sin(angle + Math.PI / 2);
  const rightX = shaftEndX + (headWidth / 2) * Math.cos(angle - Math.PI / 2);
  const rightY = shaftEndY + (headWidth / 2) * Math.sin(angle - Math.PI / 2);

  context.strokeStyle = color;
  context.lineWidth = strokeWidth;
  context.lineCap = "round";
  context.lineJoin = "round";

  context.beginPath();
  context.moveTo(fromX, fromY);
  context.lineTo(shaftEndX, shaftEndY);
  context.stroke();

  context.beginPath();
  context.moveTo(toX, toY);
  context.lineTo(leftX, leftY);
  context.lineTo(rightX, rightY);
  context.closePath();
  context.fillStyle = color;
  context.fill();

  context.lineWidth = Math.max(1, strokeWidth * 0.55);
  context.stroke();
}

function parseHexColor(color: string) {
  const normalized = color.trim();
  const fullHexMatch = normalized.match(/^#([0-9a-fA-F]{6})$/);
  if (fullHexMatch) {
    const hex = fullHexMatch[1];
    return {
      r: Number.parseInt(hex.slice(0, 2), 16),
      g: Number.parseInt(hex.slice(2, 4), 16),
      b: Number.parseInt(hex.slice(4, 6), 16),
    };
  }

  const shortHexMatch = normalized.match(/^#([0-9a-fA-F]{3})$/);
  if (!shortHexMatch) {
    return null;
  }

  const [r, g, b] = shortHexMatch[1].split("").map((value) => Number.parseInt(`${value}${value}`, 16));
  return { r, g, b };
}

function pickContrastingTextColor(backgroundColor: string) {
  const parsedColor = parseHexColor(backgroundColor);
  if (!parsedColor) {
    return "#ffffff";
  }

  const toLinear = (channel: number) => {
    const normalized = channel / 255;
    return normalized <= 0.03928
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  };

  const luminance =
    0.2126 * toLinear(parsedColor.r) +
    0.7152 * toLinear(parsedColor.g) +
    0.0722 * toLinear(parsedColor.b);

  return luminance > 0.45 ? "#1b1b1b" : "#ffffff";
}

function clampRegionToCanvas(
  x: number,
  y: number,
  width: number,
  height: number,
  canvasWidth: number,
  canvasHeight: number,
) {
  const clampedX = Math.max(0, Math.min(canvasWidth, Math.round(x)));
  const clampedY = Math.max(0, Math.min(canvasHeight, Math.round(y)));
  const clampedWidth = Math.max(1, Math.min(canvasWidth - clampedX, Math.round(width)));
  const clampedHeight = Math.max(1, Math.min(canvasHeight - clampedY, Math.round(height)));

  return { height: clampedHeight, width: clampedWidth, x: clampedX, y: clampedY };
}

function boxBlurPass(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.max(1, radius);
  const windowSize = 2 * r + 1;

  for (let y = 0; y < height; y++) {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumA = 0;

    for (let x = -r; x <= r; x++) {
      const px = Math.min(width - 1, Math.max(0, x));
      const idx = (y * width + px) * 4;
      sumR += src[idx];
      sumG += src[idx + 1];
      sumB += src[idx + 2];
      sumA += src[idx + 3];
    }

    for (let x = 0; x < width; x++) {
      const di = (y * width + x) * 4;
      dst[di] = sumR / windowSize;
      dst[di + 1] = sumG / windowSize;
      dst[di + 2] = sumB / windowSize;
      dst[di + 3] = sumA / windowSize;

      const removeX = Math.min(width - 1, Math.max(0, x - r));
      const addX = Math.min(width - 1, Math.max(0, x + r + 1));
      const ri = (y * width + removeX) * 4;
      const ai = (y * width + addX) * 4;
      sumR += src[ai] - src[ri];
      sumG += src[ai + 1] - src[ri + 1];
      sumB += src[ai + 2] - src[ri + 2];
      sumA += src[ai + 3] - src[ri + 3];
    }
  }
}

function boxBlurVertical(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.max(1, radius);
  const windowSize = 2 * r + 1;

  for (let x = 0; x < width; x++) {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumA = 0;

    for (let y = -r; y <= r; y++) {
      const py = Math.min(height - 1, Math.max(0, y));
      const idx = (py * width + x) * 4;
      sumR += src[idx];
      sumG += src[idx + 1];
      sumB += src[idx + 2];
      sumA += src[idx + 3];
    }

    for (let y = 0; y < height; y++) {
      const di = (y * width + x) * 4;
      dst[di] = sumR / windowSize;
      dst[di + 1] = sumG / windowSize;
      dst[di + 2] = sumB / windowSize;
      dst[di + 3] = sumA / windowSize;

      const removeY = Math.min(height - 1, Math.max(0, y - r));
      const addY = Math.min(height - 1, Math.max(0, y + r + 1));
      const ri = (removeY * width + x) * 4;
      const ai = (addY * width + x) * 4;
      sumR += src[ai] - src[ri];
      sumG += src[ai + 1] - src[ri + 1];
      sumB += src[ai + 2] - src[ri + 2];
      sumA += src[ai + 3] - src[ri + 3];
    }
  }
}

function drawBlurRegion(
  context: CanvasRenderingContext2D,
  annotation: BlurAnnotation,
  backdrop?: AnnotationBackdrop,
) {
  const region = clampRegionToCanvas(
    annotation.x,
    annotation.y,
    annotation.width,
    annotation.height,
    context.canvas.width,
    context.canvas.height,
  );

  if (region.width <= 0 || region.height <= 0) {
    return;
  }

  const tempCanvas = document.createElement("canvas");
  tempCanvas.width = region.width;
  tempCanvas.height = region.height;
  const tempContext = tempCanvas.getContext("2d");

  if (!tempContext) {
    return;
  }

  tempContext.drawImage(
    backdrop ? backdrop.image : context.canvas,
    (backdrop ? backdrop.offsetX : 0) + region.x,
    (backdrop ? backdrop.offsetY : 0) + region.y,
    region.width,
    region.height,
    0,
    0,
    region.width,
    region.height,
  );

  const radius = Math.max(1, Math.round(annotation.radius));
  const passes = 3;
  const passRadius = Math.ceil(radius / passes);
  const size = region.width * region.height * 4;
  const bufA = new Uint8ClampedArray(size);
  const bufB = new Uint8ClampedArray(size);

  const imageData = tempContext.getImageData(0, 0, region.width, region.height);
  bufA.set(imageData.data);

  for (let i = 0; i < passes; i++) {
    boxBlurPass(bufA, bufB, region.width, region.height, passRadius);
    boxBlurVertical(bufB, bufA, region.width, region.height, passRadius);
  }

  const result = tempContext.createImageData(region.width, region.height);
  result.data.set(bufA);
  tempContext.putImageData(result, 0, 0);

  context.drawImage(tempCanvas, region.x, region.y, region.width, region.height);
}

function readBackdropImageData(
  backdrop: AnnotationBackdrop,
  region: { x: number; y: number; width: number; height: number },
) {
  const tempCanvas = document.createElement("canvas");
  tempCanvas.width = region.width;
  tempCanvas.height = region.height;
  const tempContext = tempCanvas.getContext("2d");

  if (!tempContext) {
    return null;
  }

  tempContext.drawImage(
    backdrop.image,
    backdrop.offsetX + region.x,
    backdrop.offsetY + region.y,
    region.width,
    region.height,
    0,
    0,
    region.width,
    region.height,
  );

  return tempContext.getImageData(0, 0, region.width, region.height);
}

function drawPixelateRegion(
  context: CanvasRenderingContext2D,
  annotation: PixelateAnnotation,
  backdrop?: AnnotationBackdrop,
) {
  const region = clampRegionToCanvas(
    annotation.x,
    annotation.y,
    annotation.width,
    annotation.height,
    context.canvas.width,
    context.canvas.height,
  );
  const imageData = backdrop
    ? readBackdropImageData(backdrop, region)
    : context.getImageData(region.x, region.y, region.width, region.height);

  if (!imageData) {
    return;
  }

  const { data } = imageData;
  const block = Math.max(2, Math.round(annotation.blockSize));

  for (let blockY = 0; blockY < region.height; blockY += block) {
    for (let blockX = 0; blockX < region.width; blockX += block) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;

      for (let y = 0; y < block; y += 1) {
        const py = blockY + y;
        if (py >= region.height) {
          break;
        }

        for (let x = 0; x < block; x += 1) {
          const px = blockX + x;
          if (px >= region.width) {
            break;
          }

          const index = (py * region.width + px) * 4;
          r += data[index];
          g += data[index + 1];
          b += data[index + 2];
          a += data[index + 3];
          count += 1;
        }
      }

      if (count === 0) {
        continue;
      }

      const avgR = Math.round(r / count);
      const avgG = Math.round(g / count);
      const avgB = Math.round(b / count);
      const avgA = Math.round(a / count);

      for (let y = 0; y < block; y += 1) {
        const py = blockY + y;
        if (py >= region.height) {
          break;
        }

        for (let x = 0; x < block; x += 1) {
          const px = blockX + x;
          if (px >= region.width) {
            break;
          }

          const index = (py * region.width + px) * 4;
          data[index] = avgR;
          data[index + 1] = avgG;
          data[index + 2] = avgB;
          data[index + 3] = avgA;
        }
      }
    }
  }

  context.putImageData(imageData, region.x, region.y);
}

function drawNumberAnnotation(
  context: CanvasRenderingContext2D,
  annotation: NumberAnnotation,
) {
  const radius = Math.max(12, Math.round(annotation.radius));
  const textColor = pickContrastingTextColor(annotation.color);
  context.fillStyle = annotation.color;
  context.beginPath();
  context.arc(annotation.x, annotation.y, radius, 0, Math.PI * 2);
  context.fill();

  context.strokeStyle = "rgba(0, 0, 0, 0.35)";
  context.lineWidth = 1.5;
  context.stroke();

  context.fillStyle = textColor;
  context.strokeStyle = textColor === "#ffffff" ? "rgba(0, 0, 0, 0.52)" : "rgba(255, 255, 255, 0.58)";
  context.lineWidth = Math.max(1.2, radius * 0.1);
  context.font = `700 ${Math.max(12, Math.round(radius * 0.95))}px "Segoe UI", sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.strokeText(String(annotation.value), annotation.x, annotation.y + 1);
  context.fillText(String(annotation.value), annotation.x, annotation.y + 1);
  context.textAlign = "start";
  context.textBaseline = "alphabetic";
}

function normalizeTextNewlines(value: string) {
  return value.replace(/\r\n?/g, "\n");
}

function splitLongToken(
  token: string,
  maxWidth: number,
  measureText: (value: string) => number,
) {
  const chunks: string[] = [];
  let currentChunk = "";

  for (const character of token) {
    const nextChunk = `${currentChunk}${character}`;
    if (measureText(nextChunk) > maxWidth && currentChunk.length > 0) {
      chunks.push(currentChunk);
      currentChunk = character;
      continue;
    }
    currentChunk = nextChunk;
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  return chunks;
}

function wrapParagraphByWidth(
  paragraph: string,
  maxWidth: number,
  measureText: (value: string) => number,
) {
  const lines: string[] = [];
  const tokens = paragraph.match(/\s+|\S+/g) ?? [""];
  let currentLine = "";

  function flushCurrentLine() {
    lines.push(currentLine);
    currentLine = "";
  }

  for (const token of tokens) {
    if (!token) {
      continue;
    }

    const candidate = `${currentLine}${token}`;
    if (measureText(candidate) <= maxWidth || currentLine.length === 0) {
      if (measureText(token) <= maxWidth || token.trim().length === 0) {
        currentLine = candidate;
        continue;
      }

      const chunks = splitLongToken(token, maxWidth, measureText);
      if (chunks.length === 0) {
        continue;
      }

      if (currentLine.length > 0) {
        currentLine = `${currentLine}${chunks[0]}`;
        flushCurrentLine();
      } else {
        currentLine = chunks[0];
        flushCurrentLine();
      }

      for (let index = 1; index < chunks.length; index += 1) {
        currentLine = chunks[index];
        if (index < chunks.length - 1) {
          flushCurrentLine();
        }
      }
      continue;
    }

    flushCurrentLine();

    const nextToken = token.trim().length === 0 ? "" : token.trimStart();
    if (!nextToken) {
      continue;
    }

    if (measureText(nextToken) <= maxWidth) {
      currentLine = nextToken;
      continue;
    }

    const chunks = splitLongToken(nextToken, maxWidth, measureText);
    if (chunks.length === 0) {
      continue;
    }

    for (let index = 0; index < chunks.length; index += 1) {
      currentLine = chunks[index];
      if (index < chunks.length - 1) {
        flushCurrentLine();
      }
    }
  }

  lines.push(currentLine);
  return lines;
}

function drawAnnotation(
  context: CanvasRenderingContext2D,
  annotation: Annotation,
  backdrop?: AnnotationBackdrop,
) {
  if (annotation.kind === "rectangle") {
    context.strokeStyle = annotation.color;
    context.lineWidth = annotation.strokeWidth;
    context.strokeRect(
      annotation.x,
      annotation.y,
      annotation.width,
      annotation.height,
    );
    return;
  }

  if (annotation.kind === "arrow") {
    drawArrow(
      context,
      annotation.fromX,
      annotation.fromY,
      annotation.toX,
      annotation.toY,
      annotation.color,
      annotation.strokeWidth,
    );
    return;
  }

  if (annotation.kind === "line") {
    context.strokeStyle = annotation.color;
    context.lineWidth = annotation.strokeWidth;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(annotation.fromX, annotation.fromY);
    context.lineTo(annotation.toX, annotation.toY);
    context.stroke();
    return;
  }

  if (annotation.kind === "circle") {
    context.strokeStyle = annotation.color;
    context.lineWidth = annotation.strokeWidth;
    context.beginPath();
    context.ellipse(
      annotation.x + annotation.width / 2,
      annotation.y + annotation.height / 2,
      annotation.width / 2,
      annotation.height / 2,
      0,
      0,
      Math.PI * 2,
    );
    context.stroke();
    return;
  }

  if (annotation.kind === "pencil") {
    if (annotation.points.length < 2) {
      return;
    }

    context.strokeStyle = annotation.color;
    context.lineWidth = annotation.strokeWidth;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(annotation.points[0].x, annotation.points[0].y);

    for (let index = 1; index < annotation.points.length; index += 1) {
      const point = annotation.points[index];
      context.lineTo(point.x, point.y);
    }

    context.stroke();
    return;
  }

  if (annotation.kind === "highlight") {
    context.save();
    context.globalAlpha = annotation.opacity;
    context.fillStyle = annotation.color;
    context.fillRect(
      annotation.x,
      annotation.y,
      annotation.width,
      annotation.height,
    );
    context.restore();
    return;
  }

  if (annotation.kind === "solid") {
    context.fillStyle = annotation.color;
    context.fillRect(
      annotation.x,
      annotation.y,
      annotation.width,
      annotation.height,
    );
    return;
  }

  if (annotation.kind === "blur") {
    drawBlurRegion(context, annotation, backdrop);
    return;
  }

  if (annotation.kind === "pixelate") {
    drawPixelateRegion(context, annotation, backdrop);
    return;
  }

  if (annotation.kind === "number") {
    drawNumberAnnotation(context, annotation);
    return;
  }

  context.fillStyle = annotation.color;
  context.font = `700 ${annotation.fontSize}px "Bahnschrift", "Trebuchet MS", sans-serif`;
  context.textBaseline = "top";

  const maxWidth = Math.max(1, context.canvas.width - annotation.x - 10);
  const lineHeight = Math.max(annotation.fontSize * 1.15, annotation.fontSize + 2);
  const paragraphs = normalizeTextNewlines(annotation.text).split("\n");
  let currentY = annotation.y;

  for (const paragraph of paragraphs) {
    const wrappedLines = wrapParagraphByWidth(
      paragraph,
      maxWidth,
      (value) => context.measureText(value).width,
    );

    for (const line of wrappedLines) {
      context.fillText(line, annotation.x, currentY);
      currentY += lineHeight;
    }
  }
}

/**
 * Renders only the annotation layer on a transparent canvas. The screenshot
 * itself stays in an <img> behind the canvas, so the selected area keeps the
 * exact colors of the original capture (canvas and <img> can disagree on
 * color management in WebKitGTK).
 */
export function renderAnnotationsCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  annotations: Annotation[],
  draftAnnotation?: Annotation | null,
  backdrop?: AnnotationBackdrop,
) {
  const context = canvas.getContext("2d");

  if (!context) {
    return;
  }

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  context.clearRect(0, 0, canvas.width, canvas.height);

  annotations.forEach((annotation) => {
    drawAnnotation(context, annotation, backdrop);
  });

  if (draftAnnotation) {
    drawAnnotation(context, draftAnnotation, backdrop);
  }
}

export function renderEditorCanvas(
  canvas: HTMLCanvasElement,
  asset: CaptureAsset,
  annotations: Annotation[],
  draftAnnotation?: Annotation | null,
) {
  if (!canvas || !canvas.isConnected) {
    return;
  }

  let renderState = editorCanvasRenderStateMap.get(canvas);
  if (!renderState) {
    renderState = {
      image: null,
      imageSource: null,
      imageLoadId: 0,
      pendingFrameId: null,
      queuedAsset: null,
      queuedAnnotations: [],
      queuedDraft: null,
    };
    editorCanvasRenderStateMap.set(canvas, renderState);
  }

  renderState.queuedAsset = asset;
  renderState.queuedAnnotations = annotations;
  renderState.queuedDraft = draftAnnotation ?? null;

  const performRender = () => {
    const currentAsset = renderState.queuedAsset;
    if (!currentAsset || !canvas.isConnected) {
      renderState.pendingFrameId = null;
      return;
    }

    const context = canvas.getContext("2d");
    if (!context) {
      renderState.pendingFrameId = null;
      return;
    }

    if (canvas.width !== currentAsset.width || canvas.height !== currentAsset.height) {
      canvas.width = currentAsset.width;
      canvas.height = currentAsset.height;
    }

    if (!renderState.image || renderState.imageSource !== currentAsset.dataUrl) {
      renderState.pendingFrameId = null;
      return;
    }

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(renderState.image, 0, 0, currentAsset.width, currentAsset.height);

    renderState.queuedAnnotations.forEach((annotation) => {
      drawAnnotation(context, annotation);
    });

    if (renderState.queuedDraft) {
      drawAnnotation(context, renderState.queuedDraft);
    }

    renderState.pendingFrameId = null;
  };

  const queueRender = () => {
    if (renderState.pendingFrameId !== null) {
      return;
    }
    renderState.pendingFrameId = window.requestAnimationFrame(performRender);
  };

  if (!renderState.image || renderState.imageSource !== asset.dataUrl) {
    const nextLoadId = renderState.imageLoadId + 1;
    renderState.imageLoadId = nextLoadId;
    renderState.imageSource = asset.dataUrl;
    renderState.image = null;

    void loadImage(asset.dataUrl).then((image) => {
      const currentState = editorCanvasRenderStateMap.get(canvas);
      if (!currentState || !canvas.isConnected || currentState.imageLoadId !== nextLoadId) {
        return;
      }

      currentState.image = image;
      queueRender();
    });
    return;
  }

  queueRender();
}

export async function createCaptureFromDataUrl(
  dataUrl: string,
  name: string,
  source: CaptureSource,
) {
  const image = await loadImage(dataUrl);

  return {
    id: createId(),
    dataUrl,
    width: image.width,
    height: image.height,
    createdAt: createTimestampLabel(),
    mode: "region",
    name,
    source,
    virtualX: 0,
    virtualY: 0,
    } satisfies CaptureAsset;
}

export async function cropCaptureAsset(
  asset: CaptureAsset,
  region: Region,
  name: string,
) {
  const image = await loadImage(asset.dataUrl);
  const canvas = document.createElement("canvas");
  const width = clampSize(region.width);
  const height = clampSize(region.height);
  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error(t("Nao foi possivel inicializar o recorte."));
  }

  canvas.width = width;
  canvas.height = height;

  context.drawImage(
    image,
    region.x,
    region.y,
    width,
    height,
    0,
    0,
    width,
    height,
  );

  return {
    id: createId(),
    dataUrl: canvas.toDataURL("image/png"),
    width,
    height,
    createdAt: createTimestampLabel(),
    mode: "region",
    name,
    source: asset.source,
    virtualX: 0,
    virtualY: 0,
  } satisfies CaptureAsset;
}

export async function renderComposition(
  asset: CaptureAsset,
  annotations: Annotation[],
): Promise<RenderedCapture> {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error(t("Nao foi possivel montar a composicao final."));
  }

  const image = await loadImage(asset.dataUrl);

  canvas.width = asset.width;
  canvas.height = asset.height;

  context.drawImage(image, 0, 0, asset.width, asset.height);
  annotations.forEach((annotation) => {
    drawAnnotation(context, annotation);
  });

  const blob = await canvasToBlob(canvas);

  return {
    blob,
    dataUrl: canvas.toDataURL("image/png"),
    width: canvas.width,
    height: canvas.height,
  };
}

export function downloadBlob(blob: Blob, filename: string) {
  const blobUrl = window.URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = blobUrl;
  anchor.download = filename;
  anchor.click();

  window.setTimeout(() => window.URL.revokeObjectURL(blobUrl), 1_500);
}

export async function createHistoryEntry(
  title: string,
  action: HistoryEntry["action"],
  source: CaptureSource,
  dataUrl: string,
  width: number,
  height: number,
  filePath?: string,
) {
  const image = await loadImage(dataUrl);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error(t("Nao foi possivel montar a miniatura."));
  }

  const scale = Math.min(1, THUMBNAIL_EDGE / Math.max(image.width, image.height));

  canvas.width = clampSize(image.width * scale);
  canvas.height = clampSize(image.height * scale);

  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let luminanceTotal = 0;
  const luminance = new Array<number>(canvas.width * canvas.height);
  for (let index = 0, pixelIndex = 0; index < pixels.length; index += 4, pixelIndex += 1) {
    const y =
      pixels[index] * 0.299 +
      pixels[index + 1] * 0.587 +
      pixels[index + 2] * 0.114;
    luminance[pixelIndex] = y;
    luminanceTotal += y;
  }
  const average = luminanceTotal / Math.max(1, luminance.length);
  let bits = "";
  for (let pixelIndex = 0; pixelIndex < luminance.length; pixelIndex += 1) {
    bits += luminance[pixelIndex] >= average ? "1" : "0";
  }
  const hash = bits
    .match(/.{1,4}/g)
    ?.map((chunk) => Number.parseInt(chunk, 2).toString(16))
    .join("") ?? "0";

  return {
    id: createId(),
    title,
    action,
    source,
    filePath,
    // NOTE: We intentionally omit dataUrl to avoid exhausting the 5-10MB localStorage quota.
    // Thumbnails (~15KB) and file paths are sufficient for history cards and recovery.
    width,
    height,
    createdAt: createTimestampLabel(),
    perceptualHash: hash,
    thumbnailDataUrl: canvas.toDataURL("image/png"),
  } satisfies HistoryEntry;
}
