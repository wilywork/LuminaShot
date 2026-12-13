import { describe, expect, it } from "bun:test";
import {
  getAnnotationBounds,
  hitTestAnnotation,
  findTopmostAnnotationAtPoint,
  translateAnnotation,
  resizeAnnotation,
  pointToSegmentDistance,
} from "../src/utils/annotationHitTest";
import type {
  RectangleAnnotation,
  ArrowAnnotation,
  LineAnnotation,
  CircleAnnotation,
  PencilAnnotation,
  TextAnnotation,
  NumberAnnotation,
} from "../src/types/luminashot";

describe("annotationHitTest", () => {
  it("pointToSegmentDistance calculates accurate distance to segment", () => {
    // Point on segment
    expect(pointToSegmentDistance(50, 0, 0, 0, 100, 0)).toBe(0);
    // Point perpendicular to segment
    expect(pointToSegmentDistance(50, 10, 0, 0, 100, 0)).toBe(10);
    // Point beyond end of segment
    expect(pointToSegmentDistance(110, 0, 0, 0, 100, 0)).toBe(10);
    // Point beyond start of segment
    expect(pointToSegmentDistance(-10, 0, 0, 0, 100, 0)).toBe(10);
  });

  it("hit-tests rectangle correctly", () => {
    const rect: RectangleAnnotation = {
      id: "rect-1",
      kind: "rectangle",
      x: 100,
      y: 100,
      width: 200,
      height: 100,
      strokeWidth: 4,
      color: "#ff0000",
    };

    // Inside
    expect(hitTestAnnotation(rect, 150, 150)).toBe(true);
    // On border
    expect(hitTestAnnotation(rect, 100, 150)).toBe(true);
    // Near border (within tolerance)
    expect(hitTestAnnotation(rect, 95, 150)).toBe(true);
    // Far away
    expect(hitTestAnnotation(rect, 50, 50)).toBe(false);
  });

  it("hit-tests line and arrow correctly", () => {
    const line: LineAnnotation = {
      id: "line-1",
      kind: "line",
      fromX: 10,
      fromY: 10,
      toX: 100,
      toY: 10,
      strokeWidth: 4,
      color: "#00ff00",
    };

    expect(hitTestAnnotation(line, 50, 12)).toBe(true);
    expect(hitTestAnnotation(line, 50, 30)).toBe(false);

    const arrow: ArrowAnnotation = {
      id: "arrow-1",
      kind: "arrow",
      fromX: 0,
      fromY: 0,
      toX: 100,
      toY: 100,
      strokeWidth: 4,
      color: "#0000ff",
    };

    expect(hitTestAnnotation(arrow, 50, 50)).toBe(true);
    expect(hitTestAnnotation(arrow, 100, 100)).toBe(true); // Arrow tip
    expect(hitTestAnnotation(arrow, 10, 80)).toBe(false);
  });

  it("hit-tests circle, pencil, text, and number", () => {
    const circle: CircleAnnotation = {
      id: "circle-1",
      kind: "circle",
      x: 100,
      y: 100,
      width: 100,
      height: 100,
      strokeWidth: 4,
      color: "#ffff00",
    };
    // Center of circle (150, 150)
    expect(hitTestAnnotation(circle, 150, 150)).toBe(true);
    // Far outside
    expect(hitTestAnnotation(circle, 10, 10)).toBe(false);

    const pencil: PencilAnnotation = {
      id: "pencil-1",
      kind: "pencil",
      points: [
        { x: 10, y: 10 },
        { x: 20, y: 20 },
        { x: 30, y: 30 },
      ],
      strokeWidth: 4,
      color: "#ff00ff",
    };
    expect(hitTestAnnotation(pencil, 20, 20)).toBe(true);
    expect(hitTestAnnotation(pencil, 100, 100)).toBe(false);

    const text: TextAnnotation = {
      id: "text-1",
      kind: "text",
      x: 50,
      y: 50,
      text: "Hello World",
      fontSize: 20,
      color: "#ffffff",
    };
    expect(hitTestAnnotation(text, 55, 55)).toBe(true);
    expect(hitTestAnnotation(text, 10, 10)).toBe(false);

    const num: NumberAnnotation = {
      id: "num-1",
      kind: "number",
      x: 80,
      y: 80,
      radius: 16,
      value: 1,
      color: "#ff0000",
    };
    expect(hitTestAnnotation(num, 80, 80)).toBe(true);
    expect(hitTestAnnotation(num, 150, 150)).toBe(false);
  });

  it("finds topmost annotation at point (reverse array order)", () => {
    const rect1: RectangleAnnotation = {
      id: "rect-bottom",
      kind: "rectangle",
      x: 50,
      y: 50,
      width: 100,
      height: 100,
      strokeWidth: 2,
      color: "#ff0000",
    };
    const rect2: RectangleAnnotation = {
      id: "rect-top",
      kind: "rectangle",
      x: 50,
      y: 50,
      width: 100,
      height: 100,
      strokeWidth: 2,
      color: "#00ff00",
    };

    const found = findTopmostAnnotationAtPoint([rect1, rect2], 80, 80);
    expect(found?.id).toBe("rect-top");
  });

  it("translates annotations correctly", () => {
    const rect: RectangleAnnotation = {
      id: "rect-1",
      kind: "rectangle",
      x: 10,
      y: 20,
      width: 50,
      height: 60,
      strokeWidth: 2,
      color: "#ff0000",
    };
    const movedRect = translateAnnotation(rect, 15, -5);
    expect(movedRect.x).toBe(25);
    expect(movedRect.y).toBe(15);
    expect(movedRect.width).toBe(50);
    expect(movedRect.height).toBe(60);

    const line: LineAnnotation = {
      id: "line-1",
      kind: "line",
      fromX: 0,
      fromY: 10,
      toX: 100,
      toY: 20,
      strokeWidth: 2,
      color: "#ff0000",
    };
    const movedLine = translateAnnotation(line, 5, 5);
    expect(movedLine.fromX).toBe(5);
    expect(movedLine.fromY).toBe(15);
    expect(movedLine.toX).toBe(105);
    expect(movedLine.toY).toBe(25);
  });

  it("resizes rectangle handles correctly", () => {
    const rect: RectangleAnnotation = {
      id: "rect-1",
      kind: "rectangle",
      x: 100,
      y: 100,
      width: 100,
      height: 100,
      strokeWidth: 2,
      color: "#ff0000",
    };

    // Drag SE handle by (+20, +30)
    const se = resizeAnnotation(rect, "se", 20, 30);
    expect(se.x).toBe(100);
    expect(se.y).toBe(100);
    expect(se.width).toBe(120);
    expect(se.height).toBe(130);

    // Drag NW handle by (+10, +10)
    const nw = resizeAnnotation(rect, "nw", 10, 10);
    expect(nw.x).toBe(110);
    expect(nw.y).toBe(110);
    expect(nw.width).toBe(90);
    expect(nw.height).toBe(90);
  });

  it("resizes arrow endpoints correctly", () => {
    const arrow: ArrowAnnotation = {
      id: "arrow-1",
      kind: "arrow",
      fromX: 10,
      fromY: 10,
      toX: 50,
      toY: 50,
      strokeWidth: 2,
      color: "#ff0000",
    };

    const newStart = resizeAnnotation(arrow, "start", -5, -5);
    expect(newStart.fromX).toBe(5);
    expect(newStart.fromY).toBe(5);
    expect(newStart.toX).toBe(50);
    expect(newStart.toY).toBe(50);

    const newEnd = resizeAnnotation(arrow, "end", 10, 15);
    expect(newEnd.fromX).toBe(10);
    expect(newEnd.fromY).toBe(10);
    expect(newEnd.toX).toBe(60);
    expect(newEnd.toY).toBe(65);
  });
});
