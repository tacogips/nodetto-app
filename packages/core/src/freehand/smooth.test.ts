import { expect, test } from "bun:test";
import {
  decimatePoints,
  fitSmoothBeziers,
  processFreehandInput,
  simplifyPoints,
  streamlinePoints,
} from "./smooth.ts";
import {
  defaultOpacityOf,
  effectiveInkRadius,
  FREEHAND_BRUSH_PRESETS,
  FREEHAND_CANVAS_THEMES,
  FREEHAND_SWATCHES,
} from "./presets.ts";

test("corridor simplification checks each adversarial candidate at most once", () => {
  for (const n of [128, 256, 512]) {
    const points = Array.from({ length: n }, (_, i) => ({
      x: 10 * i,
      y: (-1) ** i * (n - i),
      pressure: i / n,
    }));
    const stats = { candidateChecks: 0 };
    const result = simplifyPoints(points, 1.8, stats);
    expect(stats.candidateChecks).toBeLessThanOrEqual(n);
    expect(result[0]).toEqual(points[0]);
    expect(result.at(-1)).toEqual(points.at(-1));
  }
});
test("linear helpers preserve endpoints, reversals and bounded handles", () => {
  const points = [
    { x: 0, y: 0, pressure: 0 },
    { x: 3, y: 0, pressure: 0.5 },
    { x: 6, y: 0, pressure: 1 },
  ];
  expect(simplifyPoints(points, 0.1)).toEqual([points[0]!, points[2]!]);
  expect(
    simplifyPoints(
      [
        { x: 0, y: 0 },
        { x: 3, y: 0 },
        { x: 2, y: 0 },
      ],
      1,
    ),
  ).toHaveLength(3);
  expect(decimatePoints(points, 4)).toEqual([points[0]!, points[2]!]);
  expect(streamlinePoints(points, 1)[2]).toEqual(points[2]);
  const fitted = fitSmoothBeziers(points, 1);
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const f = fitted[i]!;
    if (f.controlIn)
      expect(
        Math.hypot(f.controlIn.x - p.x, f.controlIn.y - p.y),
      ).toBeLessThanOrEqual(1);
    if (f.controlOut)
      expect(
        Math.hypot(f.controlOut.x - p.x, f.controlOut.y - p.y),
      ).toBeLessThanOrEqual(1);
  }
  expect(
    processFreehandInput(points, {
      smoothing: 0,
      streamline: 0,
      minDistance: 0,
    }),
  ).toEqual(points);
});
test("brush defaults and radius agree with rendering rules", () => {
  expect(defaultOpacityOf("highlighter")).toBe(0.38);
  expect(FREEHAND_BRUSH_PRESETS.marker.width).toBe(6);
  expect(FREEHAND_CANVAS_THEMES.dark.ink).toBe("#f8fafc");
  expect(FREEHAND_SWATCHES[0]?.value).toBeUndefined();
  expect(effectiveInkRadius("pen", 10, 0, true, false)).toBe(1);
  expect(effectiveInkRadius("marker", 10, 0, true, false)).toBeCloseTo(4.1);
  expect(effectiveInkRadius("highlighter", 10, 0, true, false)).toBe(5);
  expect(effectiveInkRadius("pen", 10, 0, true, true)).toBe(5);
});
