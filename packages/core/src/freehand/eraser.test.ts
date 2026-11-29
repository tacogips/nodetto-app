import { describe, expect, test } from "bun:test";
import {
  MAX_SKETCH_POINTS,
  type FreehandSemantic,
  type SketchSemantic,
} from "@nodetto/ir";
import { makeEditor } from "../test-helpers.ts";
import { dashPolyline } from "../stroke-dash.ts";
import { freehandGeometry } from "../shapes/freehand.ts";
import { sketchViewBox } from "../shapes/sketch.ts";
import {
  flattenStrokeWithPressure,
  joinSketchPointRuns,
  phasePreservedDashOffset,
  planEraseSegment,
  splitRunByEraser,
} from "./eraser.ts";

describe("joinSketchPointRuns", () => {
  test("ignores empty runs and strips existing breaks", () => {
    const a = { x: 1, y: 2, break: true };
    const b = { x: 3, y: 4, break: true };
    expect(joinSketchPointRuns([[], [a, b]])).toEqual([
      { x: 1, y: 2 },
      { x: 3, y: 4 },
    ]);
    expect(joinSketchPointRuns([[], [a, b], [], [a, b], []])).toEqual([
      { x: 1, y: 2 },
      { x: 3, y: 4 },
      { x: 1, y: 2, break: true },
      { x: 3, y: 4 },
    ]);
  });
});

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

  test("respects flush butt ends on an open straight stroke", () => {
    const probe = { x: -2, y: 0 };
    const butt = splitRunByEraser(line, false, probe, probe, 1, {
      strokeWidth: 4,
      strokeCap: "butt",
    });
    expect(butt.hit).toBe(false);
    expect(butt.runs[0]?.points).toEqual(line);
    expect(
      splitRunByEraser(line, false, probe, probe, 1, {
        strokeWidth: 4,
        strokeCap: "round",
      }).hit,
    ).toBe(true);
    expect(
      splitRunByEraser(line, false, { x: 0, y: 0 }, { x: 0, y: 0 }, 1, {
        strokeWidth: 4,
        strokeCap: "butt",
      }).hit,
    ).toBe(true);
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

  test("treats an open unpressured butt-capped point as empty", () => {
    const point = [{ x: 0, y: 0 }];
    const probe = { x: 0, y: 0 };
    const result = splitRunByEraser(point, false, probe, probe, 1, {
      strokeWidth: 4,
      strokeCap: "butt",
    });
    expect(result.hit).toBe(false);
    expect(result.runs[0]?.points).toEqual(point);
    expect(
      splitRunByEraser(point, false, probe, probe, 1, {
        strokeWidth: 4,
        strokeCap: "round",
      }).hit,
    ).toBe(true);
  });

  test("tests a one-point square cap including its corners and swept erasers", () => {
    const point = [{ x: 0, y: 0 }];
    const square = { strokeWidth: 4, strokeCap: "square" as const };
    const probe = (from: { x: number; y: number }, to = from) =>
      splitRunByEraser(point, false, from, to, 0.1, square).hit;
    expect(probe({ x: 1.95, y: 1.95 })).toBe(true);
    expect(probe({ x: 2.2, y: 2.2 })).toBe(false);
    expect(probe({ x: -3, y: 1.95 }, { x: 3, y: 1.95 })).toBe(true);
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
      { strokeWidth: 4, brush: "highlighter" },
    );
    expect(result.hit).toBe(true);
    expect(result.runs).toHaveLength(2);
    expect(result.runs[0]?.points.at(-1)?.pressure).toBeCloseTo(0.3);
    expect(result.runs[1]?.points[0]?.pressure).toBeCloseTo(0.7);
  });
});

describe("cap-aware dashed splitting", () => {
  const line = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ];
  test("cuts only the painted portion and preserves phase", () => {
    const style = {
      strokeWidth: 4,
      strokeCap: "butt" as const,
      strokeDashArray: [10, 30],
    };
    expect(
      splitRunByEraser(line, false, { x: 25, y: 0 }, { x: 25, y: 0 }, 2, style)
        .hit,
    ).toBe(false);
    const result = splitRunByEraser(
      line,
      false,
      { x: 5, y: 0 },
      { x: 5, y: 0 },
      2,
      style,
    );
    expect(result.runs).toHaveLength(2);
    expect(result.runs[0]?.points.at(-1)?.x).toBeCloseTo(3);
    expect(result.runs[1]?.sStart).toBeCloseTo(7);
    const tail = result.runs[1];
    expect(
      dashPolyline(
        tail?.points ?? [],
        [10, 30],
        phasePreservedDashOffset(0, tail?.sStart ?? 0, 40),
      ).map((span) => span.map((point) => Math.round(point.x * 1e8) / 1e8)),
    ).toEqual([
      [7, 10],
      [40, 50],
      [80, 90],
    ]);
    expect(
      phasePreservedDashOffset(0, result.runs[1]?.sStart ?? 0, 40),
    ).toBeCloseTo(7);
  });
  test("removes zero length dots for round and square but not butt", () => {
    for (const cap of ["round", "square", "butt"] as const) {
      const style = {
        strokeWidth: 4,
        strokeCap: cap,
        strokeDashArray: [0, 20],
      };
      const result = splitRunByEraser(
        line,
        false,
        { x: 40, y: 0 },
        { x: 40, y: 0 },
        0.25,
        style,
      );
      expect(result.hit).toBe(cap !== "butt");
      if (cap !== "butt") {
        expect(result.runs).toHaveLength(2);
        expect(result.runs[0]?.sStart).toBe(0);
        expect(result.runs[0]?.points[0]?.x).toBe(0);
        expect(result.runs[0]?.points.at(-1)?.x).toBeGreaterThan(20);
        expect(result.runs[0]?.points.at(-1)?.x).toBeLessThan(40);
        const run1 = result.runs[1];
        expect(run1?.points[0]?.x).toBeGreaterThan(40);
        expect(run1?.points[0]?.x).toBeLessThan(60);
        expect(run1?.points.at(-1)?.x).toBe(100);
        expect(run1?.sStart).toBeCloseTo(run1?.points[0]?.x ?? 0, 8);
        const nextOffset = phasePreservedDashOffset(0, run1?.sStart ?? 0, 20);
        expect(nextOffset).toBeGreaterThan(0);
        expect((run1?.points[0]?.x ?? 0) + 20 - nextOffset).toBeCloseTo(60, 8);
      } else {
        expect(result.runs).toEqual([{ points: line, sStart: 0 }]);
      }
      const gap = splitRunByEraser(
        line,
        false,
        { x: 30, y: 0 },
        { x: 30, y: 0 },
        0.25,
        style,
      );
      expect(gap.hit).toBe(false);
      expect(gap.runs).toEqual([{ points: line, sStart: 0 }]);
    }
  });
  test("bounds dense tangency checks", () => {
    for (const cap of ["round", "square", "butt"] as const) {
      const stats = { dashChecks: 0 };
      splitRunByEraser(
        line,
        false,
        { x: 50, y: 3 },
        { x: 50, y: 3 },
        1,
        {
          strokeWidth: 4,
          strokeCap: cap,
          strokeDashArray: [0.000001, 0.000001],
        },
        stats,
      );
      expect(stats.dashChecks).toBeLessThanOrEqual(66);
    }
  });
  test("hits oblique square corner and rejects beyond butt endpoints", () => {
    const oblique = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ];
    const square = { strokeWidth: 4, strokeCap: "square" as const };
    const probe = { x: 0, y: -2.6 };
    const hit = splitRunByEraser(oblique, false, probe, probe, 0.1, square);
    expect(hit.hit).toBe(true);
    expect(hit.runs).toHaveLength(1);
    expect(hit.runs[0]?.points[0]?.x).toBeGreaterThan(0);
    expect(hit.runs[0]?.sStart).toBeGreaterThan(0);
    const outside = { x: 0, y: -3.1 };
    const miss = splitRunByEraser(
      oblique,
      false,
      outside,
      outside,
      0.1,
      square,
    );
    expect(miss.hit).toBe(false);
    expect(miss.runs).toEqual([{ points: oblique, sStart: 0 }]);
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
    ];
    const butt = { strokeWidth: 4, strokeCap: "butt" as const };
    for (const p of [
      { x: -2, y: 0 },
      { x: 22, y: 0 },
    ]) {
      const result = splitRunByEraser(points, false, p, p, 1, butt);
      expect(result.hit).toBe(false);
      expect(result.runs).toEqual([{ points, sStart: 0 }]);
    }
  });
  test("cuts a butt corner and interior joint on a polyline", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    const style = { strokeWidth: 4, strokeCap: "butt" as const };
    const corner = { x: -0.5, y: -2.5 };
    const cornerResult = splitRunByEraser(
      points,
      false,
      corner,
      corner,
      0.8,
      style,
    );
    expect(cornerResult.hit).toBe(true);
    expect(cornerResult.runs).toHaveLength(1);
    expect(cornerResult.runs[0]?.points[0]?.x).toBeCloseTo(
      Math.sqrt(0.39) - 0.5,
      8,
    );
    expect(cornerResult.runs[0]?.sStart).toBeCloseTo(Math.sqrt(0.39) - 0.5, 8);
    expect(cornerResult.runs[0]?.points.at(-1)).toEqual({ x: 10, y: 10 });
    const joint = { x: 11, y: -1 };
    const jointResult = splitRunByEraser(
      points,
      false,
      joint,
      joint,
      0.1,
      style,
    );
    expect(jointResult.hit).toBe(true);
    expect(jointResult.runs).toHaveLength(2);
    expect(jointResult.runs[0]?.points.at(-1)?.x).toBeCloseTo(
      11 - Math.sqrt(3.41),
      8,
    );
    expect(jointResult.runs[1]?.points[0]?.x).toBe(10);
    expect(jointResult.runs[1]?.points[0]?.y).toBeCloseTo(
      Math.sqrt(3.41) - 1,
      8,
    );
    expect(jointResult.runs[1]?.sStart).toBeCloseTo(9 + Math.sqrt(3.41), 8);
  });
  test("trims a square cap when only its extension is hit", () => {
    const probe = { x: -1.8, y: 0 };
    const result = splitRunByEraser(line, false, probe, probe, 0.1, {
      strokeWidth: 4,
      strokeCap: "square",
    });
    expect(result.hit).toBe(true);
    expect(result.runs[0]?.points[0]?.x).toBeGreaterThan(0);
  });
  test("does not wrap a closed dashed seam", () => {
    const result = splitRunByEraser(
      [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 20 },
        { x: 0, y: 20 },
      ],
      true,
      { x: 5, y: 0 },
      { x: 5, y: 0 },
      1,
      { strokeWidth: 2, strokeCap: "butt", strokeDashArray: [10, 17] },
    );
    expect(result.runs).toHaveLength(2);
    expect(result.runs[0]?.sStart).toBe(0);
    expect(result.runs[0]?.points.at(-1)?.x).toBeCloseTo(4, 8);
    expect(result.runs[1]?.points[0]?.x).toBeCloseTo(6, 8);
    expect(result.runs[1]?.sStart).toBeCloseTo(6, 8);
    expect(
      phasePreservedDashOffset(0, result.runs[1]?.sStart ?? 0, 27),
    ).toBeCloseTo(6, 8);
  });
});

describe("adversarial cap and seam regressions", () => {
  test("open butt joints retain flush ends and exact strip cuts", () => {
    const style = { strokeWidth: 4, strokeCap: "butt" as const };
    for (const [points, x] of [
      [
        [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 20, y: 0 },
        ],
        -1.5,
      ],
      [
        [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 20, y: 0 },
        ],
        -2,
      ],
    ] as const) {
      const probe = { x, y: 0 };
      const miss = splitRunByEraser(points, false, probe, probe, 1, style);
      expect(miss.hit).toBe(false);
      expect(miss.runs).toEqual([{ points, sStart: 0 }]);
    }
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
    ];
    const result = splitRunByEraser(
      points,
      false,
      { x: 10, y: 0 },
      { x: 10, y: 0 },
      1,
      style,
    );
    expect(result.runs).toHaveLength(2);
    expect(result.runs[0]?.points.at(-1)?.x).toBeCloseTo(9);
    expect(result.runs[1]?.points[0]?.x).toBeCloseTo(11);
    const bent = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    const thick = splitRunByEraser(
      bent,
      false,
      { x: 5, y: 0 },
      { x: 5, y: 0 },
      1,
      { ...style, strokeWidth: 10 },
    );
    expect(thick.runs[0]?.points.at(-1)?.x).toBeCloseTo(4);
    expect(thick.runs[1]?.points[0]?.x).toBeCloseTo(6);
  });
  test("trims square caps on dashed and solid boundary hits", () => {
    const line = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    const dashed = {
      strokeWidth: 4,
      strokeCap: "square" as const,
      strokeDashArray: [10, 30],
    };
    const left = { x: -1.8, y: 0 };
    expect(
      splitRunByEraser(line, false, left, left, 0.1, dashed).runs[0]?.points[0]
        ?.x,
    ).toBeGreaterThan(0);
    const oblique = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ];
    const corner = { x: 0, y: -2.6 };
    expect(
      splitRunByEraser(oblique, false, corner, corner, 0.1, dashed).runs[0]
        ?.points[0]?.x,
    ).toBeGreaterThan(0);
    const right = { x: 11, y: 0 };
    expect(
      splitRunByEraser(line, false, right, right, 1, dashed).runs[0]?.points.at(
        -1,
      )?.x,
    ).toBeCloseTo(8);
    const tangent = { x: -1, y: 0 };
    expect(
      splitRunByEraser(line, false, tangent, tangent, 1, {
        strokeWidth: 4,
        strokeCap: "square",
      }).runs[0]?.points[0]?.x,
    ).toBeCloseTo(2);
  });
  test("wraps a phase-aligned closed dashed seam", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 20 },
      { x: 0, y: 20 },
    ];
    const p = { x: 5, y: 0 };
    const result = splitRunByEraser(points, true, p, p, 1, {
      strokeWidth: 2,
      strokeCap: "butt",
      dash: "dashed",
    });
    expect(result.runs).toHaveLength(1);
    expect(result.runs[0]?.sStart).toBeCloseTo(6);
    expect(
      phasePreservedDashOffset(0, result.runs[0]?.sStart ?? 0, 10),
    ).toBeCloseTo(6);
  });
});

describe("pressure outline erasing", () => {
  const taper = [
    { x: 0, y: 0, pressure: 0 },
    { x: 10, y: 0, pressure: 1 },
  ];
  for (const brush of ["pen", undefined] as const) {
    test(`uses tapered outline for ${brush ?? "legacy"}`, () => {
      const style = { strokeWidth: 10, brush };
      const hit = splitRunByEraser(
        taper,
        false,
        { x: 5, y: 6.1 },
        { x: 5, y: 6.1 },
        1,
        style,
      );
      expect(hit.hit).toBe(true);
      expect(hit.runs[0]?.points.at(-1)?.x).toBeCloseTo(5.1367, 2);
      expect(hit.runs[1]?.points[0]?.x).toBeCloseTo(5.9364, 2);
      const miss = splitRunByEraser(
        taper,
        false,
        { x: 5, y: 6.4 },
        { x: 5, y: 6.4 },
        1,
        style,
      );
      expect(miss.hit).toBe(false);
      expect(miss.runs[0]?.points).toBe(taper);
    });
    test(`interpolates variable-width cut pressure for ${brush ?? "legacy"}`, () => {
      const result = splitRunByEraser(
        [
          { x: 0, y: 0, pressure: 0 },
          { x: 20, y: 0, pressure: 1 },
        ],
        false,
        { x: 10, y: 0 },
        { x: 10, y: 0 },
        2,
        { strokeWidth: 4, brush },
      );
      expect(result.runs[0]?.points.at(-1)?.pressure).toBeCloseTo(0.4);
      expect(result.runs[1]?.points[0]?.pressure).toBeCloseTo(0.6);
    });
  }
  test("uses smoothed joint and marker width", () => {
    const joint = [
      { x: 0, y: 0, pressure: 0 },
      { x: 20, y: 0, pressure: 1 },
      { x: 20, y: 20, pressure: 0 },
    ];
    const hit = (p: { x: number; y: number }) =>
      splitRunByEraser(joint, false, p, p, 1, { strokeWidth: 10, brush: "pen" })
        .hit;
    expect(hit({ x: 20, y: -7 })).toBe(false);
    expect(hit({ x: 23.5355, y: -3.5355 })).toBe(true);
    const p = { x: 9, y: 7 };
    expect(
      splitRunByEraser(taper, false, p, p, 0.1, {
        strokeWidth: 10,
        brush: "marker",
      }).hit,
    ).toBe(false);
    expect(
      splitRunByEraser(taper, false, p, p, 0.1, {
        strokeWidth: 10,
        brush: "pen",
      }).hit,
    ).toBe(true);
    const inside = { x: 9, y: 5.5 };
    expect(
      splitRunByEraser(taper, false, inside, inside, 0.1, {
        strokeWidth: 10,
        brush: "marker",
      }).hit,
    ).toBe(true);
  });
  test("respects the even-odd hole in a closed figure eight", () => {
    const points = [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 100, y: 100, pressure: 0.5 },
      { x: 0, y: 100, pressure: 0.5 },
      { x: 100, y: 0, pressure: 0.5 },
    ];
    const result = (p: { x: number; y: number }) =>
      splitRunByEraser(points, true, p, p, 1, {
        strokeWidth: 20,
        brush: "pen",
      });
    expect(result({ x: 50, y: 50 }).hit).toBe(false);
    expect(result({ x: 50, y: 50 }).runs[0]?.points).toBe(points);
    expect(
      splitRunByEraser(points, true, { x: 49, y: 50 }, { x: 51, y: 50 }, 0.1, {
        strokeWidth: 20,
        brush: "pen",
      }).hit,
    ).toBe(false);
    expect(result({ x: 25, y: 25 }).hit).toBe(true);
    expect(result({ x: 60, y: 50 }).hit).toBe(true);
  });
  test("uses the pressure radius for a single sample", () => {
    const p = { x: 9.5, y: 0 };
    expect(
      splitRunByEraser([{ x: 0, y: 0, pressure: 1 }], false, p, p, 1, {
        strokeWidth: 10,
      }).hit,
    ).toBe(true);
  });
  test("wraps a closed pressure survivor and detects swept crossings", () => {
    const points = [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 20, y: 0, pressure: 0.5 },
      { x: 20, y: 20, pressure: 0.5 },
      { x: 0, y: 20, pressure: 0.5 },
    ];
    const result = splitRunByEraser(
      points,
      true,
      { x: 10, y: -5 },
      { x: 10, y: 5 },
      0.5,
      { strokeWidth: 2, brush: "pen" },
    );
    expect(result.hit).toBe(true);
    expect(result.runs).toHaveLength(1);
    expect(result.runs[0]?.points).toContainEqual({
      x: 0,
      y: 0,
      pressure: 0.5,
    });
  });
  test("keeps dashed pressure strokes on the uniform path", () => {
    const p = { x: 5, y: 6.1 };
    expect(
      splitRunByEraser(taper, false, p, p, 1, {
        strokeWidth: 10,
        brush: "pen",
        strokeDashArray: [10, 30],
      }).hit,
    ).toBe(false);
  });
  test("erases through multi-segment pressure strokes without islands", () => {
    const points = [0, 10, 20, 30].map((x) => ({ x, y: 0, pressure: 0.5 }));
    const style = { strokeWidth: 20, brush: "pen" as const };
    const full = splitRunByEraser(
      points,
      false,
      { x: -15, y: 0 },
      { x: 45, y: 0 },
      1,
      style,
    );
    expect(full.hit).toBe(true);
    expect(full.runs).toHaveLength(0);
    const partial = splitRunByEraser(
      points,
      false,
      { x: 5, y: 0 },
      { x: 45, y: 0 },
      1,
      style,
    );
    expect(partial.runs).toHaveLength(1);
    expect(partial.runs[0]?.points[0]?.x).toBe(0);
    expect(partial.runs[0]?.points.at(-1)?.x).toBeCloseTo(4);
    const dense = Array.from({ length: 10 }, (_, i) => ({
      x: i * 5,
      y: 0,
      pressure: 0.5,
    }));
    const diagonal = splitRunByEraser(
      dense,
      false,
      { x: 0, y: -15 },
      { x: 45, y: 15 },
      1,
      style,
    );
    expect(diagonal.runs).toHaveLength(2);
    expect(diagonal.runs[0]?.points.at(-1)?.x).toBeLessThan(10);
    expect(diagonal.runs[1]?.points[0]?.x).toBeGreaterThan(35);
  });
  test("extends a stationary cut across a pressure joint", () => {
    const points = [0, 10, 20].map((x) => ({ x, y: 0, pressure: 0.5 }));
    const p = { x: 9.5, y: 0 };
    const result = splitRunByEraser(points, false, p, p, 2, {
      strokeWidth: 20,
      brush: "pen",
    });
    expect(result.runs).toHaveLength(2);
    expect(result.runs[0]?.points.at(-1)?.x).toBeCloseTo(7.5);
    expect(result.runs[1]?.points[0]?.x).toBeCloseTo(11.5);
  });
  test("hits open diameter seams in all orientations and tapered cap corners", () => {
    const p = { x: 0, y: 0 };
    const point = (x: number, y: number) => ({ x, y, pressure: 0.5 });
    for (const points of [
      [point(0, 0), point(40, 0)],
      [point(40, 0), point(0, 0)],
      [point(0, 0), point(0, 40)],
      [point(0, 0), point(40, 40)],
    ]) {
      expect(
        splitRunByEraser(points, false, p, p, 5, {
          strokeWidth: 20,
          brush: "pen",
        }).hit,
      ).toBe(true);
    }
    const start = splitRunByEraser(
      [point(0, 0), point(40, 0)],
      false,
      p,
      p,
      5,
      { strokeWidth: 20, brush: "pen" },
    );
    expect(start.runs[0]?.points[0]?.x).toBeCloseTo(5);
    expect(start.runs[0]?.sStart).toBeCloseTo(5);
    const corner = { x: 0, y: -9.5 };
    const leftward = [
      { x: 10, y: 0, pressure: 0 },
      { x: 0, y: 0, pressure: 1 },
    ];
    expect(
      splitRunByEraser(leftward, false, corner, corner, 1, {
        strokeWidth: 10,
        brush: "pen",
      }).hit,
    ).toBe(true);
    const miss = { x: 5, y: 6.4 };
    expect(
      splitRunByEraser(leftward, false, miss, miss, 1, {
        strokeWidth: 10,
        brush: "pen",
      }).hit,
    ).toBe(false);
  });
  test("keeps a leading stub after a preceding segment is fully erased", () => {
    const points = [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 5, y: 0, pressure: 0.5 },
      { x: 5, y: 40, pressure: 0.5 },
    ];
    const result = splitRunByEraser(
      points,
      false,
      { x: -2, y: 4 },
      { x: -7, y: 25 },
      2.2,
      { strokeWidth: 20, brush: "pen" },
    );
    expect(result.runs).toHaveLength(2);
    expect(result.runs[0]?.points[0]).toEqual({ x: 5, y: 0, pressure: 0.5 });
    expect(result.runs[0]?.sStart).toBe(5);
    expect(result.runs[0]?.points.at(-1)?.y).toBeGreaterThan(0);
  });
});

describe("planEraseSegment", () => {
  test("erases anisotropic stretched sketch with circular rendered metric and break markers", () => {
    const editor = makeEditor();
    const sketch = editor.createElement("draw.sketch", {
      visual: { x: 0, y: 0, width: 400, height: 25 },
      semantic: {
        viewBoxWidth: 100,
        viewBoxHeight: 100,
        strokes: [
          {
            id: "s1",
            brush: "pen",
            width: 4,
            points: [
              { x: 0, y: 50 },
              { x: 100, y: 50 },
            ],
          },
        ],
      },
    });
    const missY = planEraseSegment(
      editor,
      { from: { x: 200, y: 20 }, to: { x: 200, y: 20 }, radius: 2 },
      { mode: "partial" },
    );
    expect(missY.commands).toHaveLength(0);
    expect(missY.erasedCount).toBe(0);

    const hit = planEraseSegment(
      editor,
      { from: { x: 200, y: 12.5 }, to: { x: 200, y: 12.5 }, radius: 10 },
      { mode: "partial" },
    );
    expect(hit.erasedCount).toBe(1);
    expect(hit.commands).toHaveLength(1);
    editor.apply(hit.commands);
    const updated = editor.store.get(sketch);
    expect(updated).toBeDefined();
    if (!updated) return;
    expect(sketchViewBox(updated)).toEqual({ width: 100, height: 100 });
    const strokes = (updated.semantic as SketchSemantic).strokes;
    expect(strokes).toHaveLength(1);
    expect(strokes[0]?.id).toBe("s1");
    expect(strokes[0]?.points.some((p) => p.break === true)).toBe(true);
  });

  test("never early-rejects oblique square-cap corners in stroke or partial mode", () => {
    for (const mode of ["stroke", "partial"] as const) {
      const editor = makeEditor();
      editor.createElement("draw.freehand", {
        visual: {
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          style: { strokeWidth: 4, strokeCap: "square" },
        },
        semantic: {
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 100 },
          ],
        },
      });
      const plan = planEraseSegment(
        editor,
        { from: { x: 0, y: -2.6 }, to: { x: 0, y: -2.6 }, radius: 0.1 },
        { mode },
      );
      expect(plan.erasedCount).toBe(1);
      expect(plan.commands.length).toBeGreaterThan(0);
    }
  });

  test("respects butt vs round cap on open solid stroke without dirtying undo on miss", () => {
    for (const mode of ["stroke", "partial"] as const) {
      const buttEditor = makeEditor();
      buttEditor.createElement("draw.freehand", {
        visual: {
          x: 0,
          y: 0,
          width: 100,
          height: 1,
          style: { strokeWidth: 4, strokeCap: "butt" },
        },
        semantic: {
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
        },
      });
      const beforeHistory = buttEditor.canUndo;
      const buttPlan = planEraseSegment(
        buttEditor,
        { from: { x: -2, y: 0 }, to: { x: -2, y: 0 }, radius: 1 },
        { mode },
      );
      expect(buttPlan.commands).toHaveLength(0);
      expect(buttPlan.erasedCount).toBe(0);
      expect(buttEditor.canUndo).toBe(beforeHistory);

      const roundEditor = makeEditor();
      roundEditor.createElement("draw.freehand", {
        visual: {
          x: 0,
          y: 0,
          width: 100,
          height: 1,
          style: { strokeWidth: 4, strokeCap: "round" },
        },
        semantic: {
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
        },
      });
      const roundPlan = planEraseSegment(
        roundEditor,
        { from: { x: -2, y: 0 }, to: { x: -2, y: 0 }, radius: 1 },
        { mode },
      );
      expect(roundPlan.erasedCount).toBe(1);
      expect(roundPlan.commands.length).toBeGreaterThan(0);
    }
  });

  test("matches tapered pen and legacy brushless pressure bounds", () => {
    for (const brush of ["pen", undefined] as const) {
      for (const mode of ["stroke", "partial"] as const) {
        const editor = makeEditor();
        editor.createElement("draw.freehand", {
          visual: {
            x: 0,
            y: 0,
            width: 10,
            height: 1,
            style: { strokeWidth: 10 },
          },
          semantic: {
            ...(brush ? { brush } : {}),
            points: [
              { x: 0, y: 0, pressure: 0 },
              { x: 10, y: 0, pressure: 1 },
            ],
          },
        });
        const miss = planEraseSegment(
          editor,
          { from: { x: 5, y: 6.4 }, to: { x: 5, y: 6.4 }, radius: 1 },
          { mode },
        );
        expect(miss.commands).toHaveLength(0);
        const hit = planEraseSegment(
          editor,
          { from: { x: 5, y: 6.1 }, to: { x: 5, y: 6.1 }, radius: 1 },
          { mode },
        );
        expect(hit.erasedCount).toBe(1);
        expect(hit.commands.length).toBeGreaterThan(0);
      }
    }
  });

  test("preserves dashed phase on partial split and skips dash gaps", () => {
    const editor = makeEditor();
    const el = editor.createElement("draw.freehand", {
      visual: {
        x: 0,
        y: 0,
        width: 100,
        height: 1,
        style: {
          strokeWidth: 4,
          strokeCap: "butt",
          strokeDashArray: [10, 30],
        },
      },
      semantic: {
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
      },
    });
    const gapMiss = planEraseSegment(
      editor,
      { from: { x: 25, y: 0 }, to: { x: 25, y: 0 }, radius: 2 },
      { mode: "partial" },
    );
    expect(gapMiss.commands).toHaveLength(0);

    const wholeHit = planEraseSegment(
      editor,
      { from: { x: 5, y: 0 }, to: { x: 5, y: 0 }, radius: 2 },
      { mode: "stroke" },
    );
    expect(wholeHit.commands).toEqual([{ type: "deleteElements", ids: [el] }]);

    const partialHit = planEraseSegment(
      editor,
      { from: { x: 5, y: 0 }, to: { x: 5, y: 0 }, radius: 2 },
      { mode: "partial" },
    );
    expect(partialHit.erasedCount).toBe(1);
    editor.apply(partialHit.commands);
    const elements = editor.store
      .getPageElements(editor.currentPageId)
      .filter((e) => e.type === "draw.freehand");
    expect(elements).toHaveLength(2);
    const first = elements.find((e) => e.id === el);
    const second = elements.find((e) => e.id !== el);
    expect(first?.visual.style?.strokeDashOffset).toBeCloseTo(0);
    expect(second?.visual.style?.strokeDashOffset).toBeCloseTo(7);
    if (second) {
      const geom = freehandGeometry(second);
      expect(geom).not.toBeNull();
      const spans = dashPolyline(
        [
          { x: second.visual.x ?? 0, y: 0 },
          { x: (second.visual.x ?? 0) + (second.visual.width ?? 0), y: 0 },
        ],
        [10, 30],
        second.visual.style?.strokeDashOffset ?? 0,
      ).map((span) => [
        Math.round(span[0]?.x ?? 0),
        Math.round(span[1]?.x ?? 0),
      ]);
      expect(spans).toEqual([
        [7, 10],
        [40, 50],
        [80, 90],
      ]);
    }
    editor.undo();
    expect(
      editor.store
        .getPageElements(editor.currentPageId)
        .filter((e) => e.type === "draw.freehand"),
    ).toHaveLength(1);
  });

  test("handles zero-length dot patterns for round/square vs butt", () => {
    for (const cap of ["round", "square"] as const) {
      const editor = makeEditor();
      editor.createElement("draw.freehand", {
        visual: {
          x: 0,
          y: 0,
          width: 80,
          height: 1,
          style: {
            strokeWidth: 4,
            strokeCap: cap,
            strokeDashArray: [0, 20],
          },
        },
        semantic: {
          points: [
            { x: 0, y: 0 },
            { x: 80, y: 0 },
          ],
        },
      });
      const strokeHit = planEraseSegment(
        editor,
        { from: { x: 40, y: 0 }, to: { x: 40, y: 0 }, radius: 0.25 },
        { mode: "stroke" },
      );
      expect(strokeHit.erasedCount).toBe(1);
      const partialHit = planEraseSegment(
        editor,
        { from: { x: 40, y: 0 }, to: { x: 40, y: 0 }, radius: 0.25 },
        { mode: "partial" },
      );
      expect(partialHit.erasedCount).toBe(1);
      editor.apply(partialHit.commands);
      const pieces = editor.store
        .getPageElements(editor.currentPageId)
        .filter((e) => e.type === "draw.freehand");
      expect(pieces).toHaveLength(2);
    }
    const buttEditor = makeEditor();
    buttEditor.createElement("draw.freehand", {
      visual: {
        x: 0,
        y: 0,
        width: 80,
        height: 1,
        style: {
          strokeWidth: 4,
          strokeCap: "butt",
          strokeDashArray: [0, 20],
        },
      },
      semantic: {
        points: [
          { x: 0, y: 0 },
          { x: 80, y: 0 },
        ],
      },
    });
    const buttMiss = planEraseSegment(
      buttEditor,
      { from: { x: 40, y: 0 }, to: { x: 40, y: 0 }, radius: 0.25 },
      { mode: "partial" },
    );
    expect(buttMiss.commands).toHaveLength(0);
  });

  test("respects figure-8 even-odd hole in planEraseSegment", () => {
    for (const mode of ["stroke", "partial"] as const) {
      const editor = makeEditor();
      editor.createElement("draw.freehand", {
        visual: {
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          style: { strokeWidth: 20 },
        },
        semantic: {
          brush: "pen",
          closed: true,
          points: [
            { x: 0, y: 0, pressure: 0.5 },
            { x: 100, y: 100, pressure: 0.5 },
            { x: 0, y: 100, pressure: 0.5 },
            { x: 100, y: 0, pressure: 0.5 },
          ],
        },
      });
      expect(
        planEraseSegment(
          editor,
          { from: { x: 50, y: 50 }, to: { x: 50, y: 50 }, radius: 1 },
          { mode },
        ).commands,
      ).toHaveLength(0);
      expect(
        planEraseSegment(
          editor,
          { from: { x: 25, y: 25 }, to: { x: 25, y: 25 }, radius: 1 },
          { mode },
        ).erasedCount,
      ).toBe(1);
      expect(
        planEraseSegment(
          editor,
          { from: { x: 60, y: 50 }, to: { x: 60, y: 50 }, radius: 1 },
          { mode },
        ).erasedCount,
      ).toBe(1);
    }
  });

  test("enforces FH-D10 reference safety for connected standalone freehand", () => {
    const editor = makeEditor();
    const stroke = editor.createElement("draw.freehand", {
      visual: {
        x: 0,
        y: 0,
        width: 100,
        height: 1,
        style: { strokeWidth: 4 },
      },
      semantic: {
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
      },
    });
    const node = editor.createElement("node.generic", {
      visual: { x: 200, y: 0, width: 80, height: 40 },
    });
    const edge = editor.createElement("edge.generic", {
      semantic: { from: stroke, to: node },
    });

    const multiCut = planEraseSegment(
      editor,
      { from: { x: 50, y: 0 }, to: { x: 50, y: 0 }, radius: 5 },
      { mode: "partial" },
    );
    expect(multiCut.rejected).toBe("has-references");
    expect(multiCut.commands).toHaveLength(0);
    expect(editor.store.get(edge)).toBeDefined();

    const singleTrim = planEraseSegment(
      editor,
      { from: { x: 98, y: 0 }, to: { x: 102, y: 0 }, radius: 5 },
      { mode: "partial" },
    );
    expect(singleTrim.rejected).toBeUndefined();
    expect(singleTrim.erasedCount).toBe(1);
    editor.apply(singleTrim.commands);
    expect(editor.store.get(stroke)).toBeDefined();
    expect(editor.store.get(edge)).toBeDefined();
    editor.undo();
    expect(
      (editor.store.get(stroke)?.semantic as FreehandSemantic).points.at(-1)?.x,
    ).toBeCloseTo(100);
  });

  test("preserves rotated world position, enforces sketch capacity, skips locked/hidden, and respects targetSketchId", () => {
    const editor = makeEditor();
    const rotated = editor.createElement("draw.freehand", {
      visual: {
        x: 100,
        y: 100,
        width: 100,
        height: 1,
        rotation: Math.PI / 2,
        style: { strokeWidth: 4 },
      },
      semantic: {
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
      },
    });
    const rotCut = planEraseSegment(
      editor,
      { from: { x: 150, y: 100 }, to: { x: 150, y: 100 }, radius: 5 },
      { mode: "partial" },
    );
    expect(rotCut.erasedCount).toBe(1);
    editor.apply(rotCut.commands);
    const updatedRot = editor.store.get(rotated);
    expect(updatedRot?.visual.rotation).toBeCloseTo(Math.PI / 2);

    const locked = editor.createElement("draw.freehand", {
      visual: {
        x: 0,
        y: 300,
        width: 50,
        height: 1,
        locked: true,
        style: { strokeWidth: 4 },
      },
      semantic: {
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
        ],
      },
    });
    expect(
      planEraseSegment(
        editor,
        { from: { x: 25, y: 300 }, to: { x: 25, y: 300 }, radius: 5 },
        { mode: "stroke" },
      ).commands,
    ).toHaveLength(0);
    expect(editor.store.get(locked)).toBeDefined();

    const sA = editor.createElement("draw.sketch", {
      visual: { x: 0, y: 400, width: 100, height: 100 },
      semantic: {
        viewBoxWidth: 100,
        viewBoxHeight: 100,
        strokes: [
          {
            id: "a",
            points: [
              { x: 0, y: 50 },
              { x: 100, y: 50 },
            ],
          },
        ],
      },
    });
    const sB = editor.createElement("draw.sketch", {
      visual: { x: 0, y: 400, width: 100, height: 100 },
      semantic: {
        viewBoxWidth: 100,
        viewBoxHeight: 100,
        strokes: [
          {
            id: "b",
            points: [
              { x: 0, y: 50 },
              { x: 100, y: 50 },
            ],
          },
        ],
      },
    });
    const targeted = planEraseSegment(
      editor,
      { from: { x: 50, y: 450 }, to: { x: 50, y: 450 }, radius: 5 },
      { mode: "stroke", targetSketchId: sA },
    );
    expect(targeted.commands).toHaveLength(1);
    expect(targeted.commands[0]?.type).toBe("updateSemantic");
    expect((targeted.commands[0] as { id: string }).id).toBe(sA);
    expect(editor.store.get(sB)).toBeDefined();

    const fillerPoints = Array.from(
      { length: MAX_SKETCH_POINTS - 2 },
      (_, i) => ({
        x: (i / MAX_SKETCH_POINTS) * 100,
        y: 5,
      }),
    );
    const fullSketch = editor.createElement("draw.sketch", {
      visual: { x: 300, y: 400, width: 100, height: 100 },
      semantic: {
        viewBoxWidth: 100,
        viewBoxHeight: 100,
        strokes: [
          { id: "filler", points: fillerPoints },
          {
            id: "split-me",
            points: [
              { x: 0, y: 80 },
              { x: 100, y: 80 },
            ],
          },
        ],
      },
    });
    const capPlan = planEraseSegment(
      editor,
      { from: { x: 350, y: 480 }, to: { x: 350, y: 480 }, radius: 5 },
      { mode: "partial", targetSketchId: fullSketch },
    );
    expect(capPlan.rejected).toBe("capacity");
    expect(capPlan.commands).toHaveLength(0);
  });
});
