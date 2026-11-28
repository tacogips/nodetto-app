import { describe, expect, test } from "bun:test";
import { flattenStrokeWithPressure, splitRunByEraser } from "./eraser.ts";

describe("flattenStrokeWithPressure", () => {
  test("interpolates pressure along a subdivided cubic", () => {
    const samples = flattenStrokeWithPressure(
      [
        { x: 0, y: 0, pressure: 0, controlOut: { x: 0, y: 10 } },
        { x: 10, y: 0, pressure: 1, controlIn: { x: 10, y: 10 } },
      ],
      false,
      0.1,
    );
    expect(samples.length).toBeGreaterThan(2);
    expect(samples[0]).toEqual({ x: 0, y: 0, pressure: 0 });
    expect(samples.at(-1)).toEqual({ x: 10, y: 0, pressure: 1 });
    expect(
      samples.some((p) => p.x === 5 && p.y === 7.5 && p.pressure === 0.5),
    ).toBe(true);
  });
  test("preserves absent pressure and includes the closing segment", () => {
    expect(
      flattenStrokeWithPressure(
        [
          { x: 0, y: 0 },
          { x: 4, y: 0 },
        ],
        true,
      ),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 0, y: 0 },
    ]);
    expect(flattenStrokeWithPressure([], false)).toEqual([]);
  });
});

describe("splitRunByEraser uniform ink", () => {
  const line = [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
  ];
  const style = { strokeWidth: 4 };

  test("splits at the exact stationary eraser capsule boundaries", () => {
    const result = splitRunByEraser(
      line,
      false,
      { x: 10, y: 0 },
      { x: 10, y: 0 },
      2,
      style,
    );
    expect(result.hit).toBe(true);
    expect(result.runs).toHaveLength(2);
    expect(result.runs[0]?.points[0]).toEqual({ x: 0, y: 0 });
    expect(result.runs[0]?.points.at(-1)?.x).toBeCloseTo(6);
    expect(result.runs[1]?.points[0]?.x).toBeCloseTo(14);
    expect(result.runs[1]?.points.at(-1)).toEqual({ x: 20, y: 0 });
    expect(result.runs[1]?.sStart).toBeCloseTo(14);
  });

  test("includes the whole swept eraser segment", () => {
    const result = splitRunByEraser(
      line,
      false,
      { x: 8, y: -1 },
      { x: 12, y: -1 },
      1,
      style,
    );
    expect(result.hit).toBe(true);
    expect(result.runs).toHaveLength(2);
    expect(result.runs[0]?.points.at(-1)?.x).toBeCloseTo(8 - Math.sqrt(8));
    expect(result.runs[1]?.points[0]?.x).toBeCloseTo(12 + Math.sqrt(8));
  });

  test("leaves a distant curved stroke untouched", () => {
    const curve = [
      { x: 0, y: 0, controlOut: { x: 2, y: 5 } },
      { x: 10, y: 0, controlIn: { x: 8, y: 5 } },
    ];
    const result = splitRunByEraser(
      curve,
      false,
      { x: 5, y: 30 },
      { x: 5, y: 30 },
      1,
      style,
    );
    expect(result.hit).toBe(false);
    expect(result.runs[0]?.points).toEqual(curve);
  });

  test("removes a one-point stroke only when reached", () => {
    const point = [{ x: 0, y: 0 }];
    expect(
      splitRunByEraser(point, false, { x: 3, y: 0 }, { x: 3, y: 0 }, 1, style)
        .hit,
    ).toBe(true);
    const miss = splitRunByEraser(
      point,
      false,
      { x: 3.01, y: 0 },
      { x: 3.01, y: 0 },
      1,
      style,
    );
    expect(miss.hit).toBe(false);
    expect(miss.runs[0]?.points).toEqual(point);
  });
});

describe("splitRunByEraser survivor geometry", () => {
  test("wraps a closed solid stroke across the original seam after one cut", () => {
    const result = splitRunByEraser(
      [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 20 },
        { x: 0, y: 20 },
      ],
      true,
      { x: 10, y: 0 },
      { x: 10, y: 0 },
      1,
      { strokeWidth: 2 },
    );
    expect(result.hit).toBe(true);
    expect(result.runs).toHaveLength(1);
    const survivor = result.runs[0];
    expect(survivor?.sStart).toBeCloseTo(12);
    expect(survivor?.points[0]?.x).toBeCloseTo(12);
    expect(survivor?.points.at(-1)?.x).toBeCloseTo(8);
    expect(survivor?.points).toContainEqual({ x: 0, y: 0 });
  });

  test("interpolates pressure at both cut boundaries", () => {
    const result = splitRunByEraser(
      [
        { x: 0, y: 0, pressure: 0 },
        { x: 20, y: 0, pressure: 1 },
      ],
      false,
      { x: 10, y: 0 },
      { x: 10, y: 0 },
      2,
      { strokeWidth: 4 },
    );
    expect(result.hit).toBe(true);
    expect(result.runs).toHaveLength(2);
    expect(result.runs[0]?.points.at(-1)?.pressure).toBeCloseTo(0.3);
    expect(result.runs[1]?.points[0]?.pressure).toBeCloseTo(0.7);
  });
});
