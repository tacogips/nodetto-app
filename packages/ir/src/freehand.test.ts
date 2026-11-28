import { describe, expect, test } from "bun:test";
import { getElementTypeDefinition } from "./registry.ts";
import { hasErrors } from "./issues.ts";
import { pageModeOf } from "./types.ts";
import { SCHEMA_VERSION } from "./migrations.ts";

const validate = (type: string, semantic: unknown) => {
  const definition = getElementTypeDefinition(type);
  if (!definition) throw new Error(`Missing ${type}`);
  return definition.validateSemantic(semantic, "semantic");
};
const sketch = (strokes: unknown[], extra: Record<string, unknown> = {}) =>
  validate("draw.sketch", { strokes, ...extra });
const point = { x: 1, y: 2, break: true };
const stroke = { id: "a", points: [point] };

describe("freehand IR", () => {
  test("resolves page modes while isolating CAD", () => {
    expect(SCHEMA_VERSION).toBe(1);
    expect(pageModeOf({ kind: "freehand" })).toBe("freehand");
    for (const kind of ["bpmn", "breadboard", "pcb"] as const)
      expect(pageModeOf({ kind, mode: "freehand" })).toBe("freehand");
    expect(pageModeOf({ kind: "cad3d", mode: "freehand" })).toBe("cad3d");
  });
  test("validates legacy and upgraded freehand", () => {
    expect(
      hasErrors(validate("draw.freehand", { points: [{ x: 0, y: 0 }] })),
    ).toBe(false);
    expect(
      hasErrors(
        validate("draw.freehand", {
          points: [],
          brush: "marker",
          smoothing: 0,
          streamline: 1,
        }),
      ),
    ).toBe(false);
    for (const field of [
      { brush: "bad" },
      { smoothing: -1 },
      { streamline: 1.1 },
    ])
      expect(
        hasErrors(validate("draw.freehand", { points: [], ...field })),
      ).toBe(true);
  });
  test("validates sketch fields, identity and minimums", () => {
    expect(hasErrors(sketch([]))).toBe(false);
    expect(hasErrors(sketch([stroke]))).toBe(false);
    expect(
      sketch([stroke, stroke]).some(
        (issue) =>
          issue.code === "sketch.strokeDuplicate" && issue.severity === "error",
      ),
    ).toBe(true);
    expect(
      sketch([{ id: "a", points: [] }]).some(
        (issue) => issue.code === "sketch.points",
      ),
    ).toBe(true);
    for (const value of [0, 0.004, 0.5])
      expect(hasErrors(sketch([], { viewBoxWidth: value }))).toBe(true);
    for (const value of [1, 1.004])
      expect(
        hasErrors(sketch([], { viewBoxWidth: value, viewBoxHeight: value })),
      ).toBe(false);
    expect(hasErrors(sketch([{ ...stroke, width: 0.05 }]))).toBe(true);
    expect(hasErrors(sketch([{ ...stroke, width: 0.1 }]))).toBe(false);
    expect(
      hasErrors(sketch([{ ...stroke, points: [{ ...point, break: "yes" }] }])),
    ).toBe(true);
    for (const field of [
      { opacity: 2 },
      { blendMode: "invalid" },
      { color: "" },
      { brush: "invalid" },
      { smoothing: -1 },
      { streamline: 2 },
    ])
      expect(hasErrors(sketch([{ ...stroke, ...field }]))).toBe(true);
  });
  test("warns without rejecting collaborative capacity overflow", () => {
    for (const strokes of [
      Array.from({ length: 513 }, (_, i) => ({
        id: String(i),
        points: [point],
      })),
      [{ id: "a", points: Array.from({ length: 20001 }, () => point) }],
    ]) {
      const issues = sketch(strokes);
      expect(hasErrors(issues)).toBe(false);
      expect(
        issues.some(
          (issue) =>
            issue.code === "sketch.capacityExceeded" &&
            issue.severity === "warning",
        ),
      ).toBe(true);
    }
  });
});
