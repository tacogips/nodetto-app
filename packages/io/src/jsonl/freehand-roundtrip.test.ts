import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hasErrors, type Document } from "@nodetto/ir";
import { exportD2 } from "../d2/export.ts";
import { parseDocument, parseDocumentResult } from "./parse.ts";
import { serializeDocument } from "./serialize.ts";

const fixture = readFileSync(
  join(import.meta.dir, "..", "__fixtures__", "freehand.jsonl"),
  "utf8",
);
const document = () => parseDocument(fixture);

function withSketch(semantic: Record<string, unknown>): Document {
  const source = document();
  return {
    ...source,
    elements: source.elements.map((element) =>
      element.type === "draw.sketch" ? { ...element, semantic } : element,
    ),
  };
}

describe("freehand JSONL", () => {
  test("roundtrips the canonical fixture deterministically", () => {
    const first = document();
    const serialized = serializeDocument(first);
    expect(serialized).toBe(fixture);
    expect(parseDocument(serialized)).toEqual(first);
  });

  test("rounds a valid minimum viewBox and rejects a value below it", () => {
    const valid = withSketch({
      viewBoxWidth: 1.004,
      viewBoxHeight: 1,
      strokes: [],
    });
    const serialized = serializeDocument(valid);
    expect(serialized).toContain('"viewBoxWidth":1,');
    const result = parseDocumentResult(serialized);
    expect(result.ok).toBe(true);
    expect(hasErrors(result.issues)).toBe(false);
    if (!result.ok) throw new Error("valid sketch failed to reload");
    expect(
      result.document.elements.find((element) => element.type === "draw.sketch")
        ?.semantic,
    ).toEqual({ viewBoxWidth: 1, viewBoxHeight: 1, strokes: [] });
    expect(() =>
      serializeDocument(withSketch({ viewBoxWidth: 0.004, strokes: [] })),
    ).toThrow();
  });

  test("preserves overflowed collaborative strokes with a warning", () => {
    const strokes = Array.from({ length: 513 }, (_, i) => ({
      id: `s${i}`,
      points: [{ x: 0, y: 0 }],
    }));
    const result = parseDocumentResult(
      serializeDocument(withSketch({ strokes })),
    );
    expect(result.ok).toBe(true);
    expect(hasErrors(result.issues)).toBe(false);
    expect(
      result.issues.some(
        (issue) =>
          issue.code === "sketch.capacityExceeded" &&
          issue.severity === "warning",
      ),
    ).toBe(true);
    if (!result.ok) throw new Error("overflowed sketch failed to reload");
    expect(
      result.document.elements.find((element) => element.type === "draw.sketch")
        ?.semantic,
    ).toEqual({ strokes });
  });

  test("roundtrips freehand mode on a PCB page", () => {
    const source = document();
    const pcb: Document = {
      ...source,
      pages: source.pages.map((page) => ({
        ...page,
        kind: "pcb",
        mode: "freehand",
      })),
    };
    const serialized = serializeDocument(pcb);
    expect(serialized).toContain('"mode":"freehand"');
    expect(parseDocument(serialized).pages[0]?.mode).toBe("freehand");
  });

  test("omits sketch boxes from D2 with a warning", () => {
    const report = exportD2(document(), "p-freehand");
    expect(report.warnings).toContainEqual({
      elementId: "sketch-1",
      message:
        "Freehand sketch boxes have no native D2 shape and were omitted.",
    });
    expect(report.code).not.toContain("Notes");
    expect(report.elementCount).toBe(0);
  });
});
