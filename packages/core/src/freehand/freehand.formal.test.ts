import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  getElementTypeDefinition,
  isPageKind,
  isPageMode,
  pageAcceptsElementType,
  pageModeOf,
  type FreehandSemantic,
  type SketchPoint,
  type SketchSemantic,
} from "@nodetto/ir";
import { document, element, makeEditor } from "../test-helpers.ts";
import { strokePointRuns } from "../shapes/sketch.ts";
import {
  joinSketchPointRuns,
  phasePreservedDashOffset,
  planEraseSegment,
  splitRunByEraser,
} from "./eraser.ts";

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("Expected object");
  return value as Record<string, unknown>;
}
function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error("Expected finite number");
  return value;
}
function string(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected string");
  return value;
}
function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Expected array");
  return value;
}
const data = record(
  JSON.parse(
    readFileSync(
      resolve(import.meta.dir, "../../../../formal/vectors/freehand.json"),
      "utf8",
    ),
  ),
);
const cases = array(data.cases).map((value) => {
  const entry = record(value);
  const fn = string(entry.fn);
  if (
    ![
      "pageModeOf",
      "pageAccepts",
      "strokePointRuns",
      "joinRuns",
      "phasePreservedDashOffset",
      "decideSketchErase",
      "decideFreehandErase",
    ].includes(fn)
  )
    throw new Error(`Unknown vector: ${fn}`);
  const output = record(entry.out);
  if (!("ok" in output)) throw new Error("Missing output");
  return { fn, input: record(entry.in), out: output.ok };
});

describe("freehand formal vectors", () => {
  test("vector coverage", () => {
    expect(cases.length).toBeGreaterThanOrEqual(200);
    for (const fn of [
      "pageModeOf",
      "pageAccepts",
      "strokePointRuns",
      "joinRuns",
      "phasePreservedDashOffset",
      "decideSketchErase",
      "decideFreehandErase",
    ]) {
      expect(
        cases.filter((entry) => entry.fn === fn).length,
      ).toBeGreaterThanOrEqual(20);
    }
    expect(getElementTypeDefinition("draw.sketch")).toBeDefined();
    expect(getElementTypeDefinition("draw.freehand")).toBeDefined();
    expect(getElementTypeDefinition("design.token")?.category).toBe("resource");
    expect(getElementTypeDefinition("draw.sketch")?.category).not.toBe(
      "resource",
    );
    expect(getElementTypeDefinition("draw.freehand")?.category).not.toBe(
      "resource",
    );
  });
  test("sketch erase decision vectors", () => {
    for (const { fn, input, out } of cases) {
      if (fn !== "decideSketchErase") continue;
      const current = number(input.currentTotal);
      const next = number(input.nextTotal);
      const changed = input.changed;
      const split = input.splitMode;
      if (typeof changed !== "boolean" || typeof split !== "boolean")
        throw new Error("Expected booleans");
      const expected = record(out);
      const editor = makeEditor();
      const sketch = element({
        id: "sketch",
        type: "draw.sketch",
        visual: { x: 0, y: 0, width: 100, height: 100 },
        semantic: {
          viewBoxWidth: 100,
          viewBoxHeight: 100,
          strokes: [
            ...(current > 2
              ? [
                  {
                    id: "filler",
                    points: Array.from({ length: current - 2 }, () => ({
                      x: 0,
                      y: 10,
                    })),
                  },
                ]
              : []),
            {
              id: "target",
              points: [
                { x: 0, y: 80 },
                { x: 100, y: 80 },
              ],
            },
          ],
        },
      });
      editor.store.loadDocument(document([sketch]));
      const delta = next - current;
      const from = !changed
        ? { x: 50, y: 200 }
        : delta === -2 && split
          ? { x: -10, y: 80 }
          : delta === 0 && split
            ? { x: 100, y: 80 }
            : { x: 50, y: 80 };
      const to = changed && delta === -2 && split ? { x: 110, y: 80 } : from;
      const plan = planEraseSegment(
        editor,
        { from, to, radius: 5 },
        { mode: split ? "partial" : "stroke", targetSketchId: sketch.id },
      );
      expect(plan.commands.length).toBe(number(expected.commandCount));
      expect(plan.erasedCount).toBe(number(expected.erased));
      expect<unknown>(plan.rejected ?? null).toEqual(expected.rejected);
      if (plan.commands.length) {
        editor.apply(plan.commands);
        const updated = editor.store.get(sketch.id);
        if (!updated) throw new Error("Sketch missing");
        const semantic = updated.semantic as SketchSemantic;
        expect(
          semantic.strokes.reduce(
            (sum, stroke) => sum + stroke.points.length,
            0,
          ),
        ).toBe(next);
      }
    }
  });
  test("freehand erase decision vectors", () => {
    for (const { fn, input, out } of cases) {
      if (fn !== "decideFreehandErase") continue;
      const split = input.splitMode;
      const hit = input.hit;
      const connected = input.hasCascadingReferrers;
      if (
        typeof split !== "boolean" ||
        typeof hit !== "boolean" ||
        typeof connected !== "boolean"
      )
        throw new Error("Expected booleans");
      const count = number(input.survivingRuns);
      const max = number(input.maxRunPoints);
      const expected = record(out);
      const stop = count === 0 ? 100 : count === 1 ? 5 : 10 * (count - 1);
      const large = count > 0 && max > 20000;
      const width = large ? 99 : 100;
      const points = large
        ? [
            { x: 0, y: 0 },
            ...Array.from({ length: 20000 }, (_, i) => ({
              x: stop + 1 + ((99 - stop) * i) / 19999,
              y: 0,
            })),
          ]
        : [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ];
      const style = {
        strokeWidth: 0.1,
        strokeCap: "butt" as const,
        ...(count > 0 ? { strokeDashArray: [5, 5] } : {}),
      };
      const editor = makeEditor();
      const stroke = element({
        id: "stroke",
        type: "draw.freehand",
        visual: { x: 0, y: 0, width, height: 1, style },
        semantic: { points },
      });
      editor.store.loadDocument(document([stroke]));
      let edge: string | undefined;
      if (connected) {
        const node = editor.createElement("node.generic", {
          visual: { x: 200, y: 0, width: 20, height: 20 },
        });
        edge = editor.createElement("edge.generic", {
          semantic: { from: stroke.id, to: node },
        });
      }
      const from = { x: 0, y: hit ? 0 : 200 };
      const to = { x: stop, y: from.y };
      const runs = splitRunByEraser(points, false, from, to, 0.1, style);
      expect(runs.hit).toBe(hit);
      if (hit) {
        expect(runs.runs.length).toBe(count);
        if (count > 0)
          expect(Math.max(...runs.runs.map((run) => run.points.length))).toBe(
            max,
          );
      }
      const plan = planEraseSegment(
        editor,
        { from, to, radius: 0.1 },
        { mode: split ? "partial" : "stroke" },
      );
      expect(plan.commands.length).toBe(number(expected.commandCount));
      expect(plan.erasedCount).toBe(number(expected.erased));
      expect<unknown>(plan.rejected ?? null).toEqual(expected.rejected);
      const creates = plan.commands.filter(
        (command) => command.type === "createElement",
      );
      expect(creates.length).toBe(number(expected.createdCount));
      const slots = array(expected.runSlots).map(string);
      const kind = string(expected.kind);
      if (kind === "deleteOriginal") {
        expect(slots).toEqual([]);
        expect(plan.commands).toEqual([
          { type: "deleteElements", ids: [stroke.id] },
        ]);
      } else if (kind === "updateInPlace" || kind === "splitKeepOriginal") {
        const semanticCommand = plan.commands.find(
          (command) => command.type === "updateSemantic",
        );
        const visualCommand = plan.commands.find(
          (command) => command.type === "updateVisual",
        );
        if (
          !semanticCommand ||
          semanticCommand.type !== "updateSemantic" ||
          !visualCommand ||
          visualCommand.type !== "updateVisual"
        )
          throw new Error("Missing updates");
        expect(semanticCommand.id).toBe(stroke.id);
        expect(visualCommand.id).toBe(stroke.id);
        expect(slots).toEqual([
          "original",
          ...creates.map((_, i) => `fresh:${i}`),
        ]);
        const fragments = [
          {
            id: stroke.id,
            semantic: semanticCommand.semantic,
            visual: visualCommand.visual,
          },
          ...creates.map((command) => command.element),
        ];
        expect(new Set(fragments.map((fragment) => fragment.id)).size).toBe(
          fragments.length,
        );
        expect(fragments.length).toBe(runs.runs.length);
        for (const [i, fragment] of fragments.entries()) {
          const run = runs.runs[i];
          if (!run) throw new Error("Missing run");
          const fragmentPoints = (fragment.semantic as FreehandSemantic).points;
          expect(fragmentPoints.length).toBe(run.points.length);
          for (const [j, point] of fragmentPoints.entries()) {
            const target = run.points[j];
            if (!target) throw new Error("Missing point");
            expect(point.x + (fragment.visual.x ?? 0)).toBeCloseTo(target.x, 6);
            expect(point.y + (fragment.visual.y ?? 0)).toBeCloseTo(target.y, 6);
          }
          const xs = run.points.map((point) => point.x);
          const ys = run.points.map((point) => point.y);
          expect(number(fragment.visual.x)).toBeCloseTo(Math.min(...xs), 6);
          expect(number(fragment.visual.y)).toBeCloseTo(Math.min(...ys), 6);
          expect(number(fragment.visual.width)).toBeCloseTo(
            Math.max(1, Math.max(...xs) - Math.min(...xs)),
            6,
          );
          expect(number(fragment.visual.height)).toBeCloseTo(
            Math.max(1, Math.max(...ys) - Math.min(...ys)),
            6,
          );
        }
        editor.apply(plan.commands);
        expect(editor.store.get(stroke.id)).toBeDefined();
        if (edge) expect(editor.store.get(edge)).toBeDefined();
      } else {
        expect(slots).toEqual([]);
        expect(plan.commands.length).toBe(0);
        expect(plan.erasedCount).toBe(0);
      }
    }
  });
  test("page, point run and phase vectors", () => {
    for (const { fn, input, out } of cases) {
      if (fn === "pageModeOf") {
        const kind = input.kind;
        const mode = input.mode === null ? undefined : input.mode;
        if (!isPageKind(kind) || (mode !== undefined && !isPageMode(mode)))
          throw new Error("Invalid page kind or mode");
        expect<unknown>(pageModeOf({ kind, mode }) ?? null).toEqual(out);
      } else if (fn === "pageAccepts") {
        if (typeof input.isResource !== "boolean")
          throw new Error("Invalid resource flag");
        expect(
          getElementTypeDefinition(string(input.type))?.category === "resource",
        ).toBe(input.isResource);
        expect<unknown>(
          pageAcceptsElementType(string(input.kind), string(input.type)),
        ).toEqual(out);
      } else if (fn === "strokePointRuns") {
        const points = array(input.points).map((v) => {
          const p = record(v);
          if (typeof p.break !== "boolean") throw new Error("Expected break");
          return { x: number(p.payload), y: 0, break: p.break };
        });
        expect<unknown>(
          strokePointRuns(points).map((run) => run.map((p) => p.x)),
        ).toEqual(out);
      } else if (fn === "joinRuns") {
        const runs = array(input.runs).map((v) =>
          array(v).map((x) => number(x)),
        );
        for (const dirty of [false, true]) {
          const joined = joinSketchPointRuns(
            runs.map((run) =>
              run.map(
                (x): SketchPoint => ({
                  x,
                  y: 0,
                  ...(dirty ? { break: true } : {}),
                }),
              ),
            ),
          );
          expect<unknown>(
            joined.map((p) => ({ payload: p.x, break: p.break === true })),
          ).toEqual(out);
          expect(
            strokePointRuns(joined).map((run) => run.map((p) => p.x)),
          ).toEqual(runs.filter((run) => run.length > 0));
        }
      } else if (fn === "phasePreservedDashOffset") {
        const old = number(input.oldOffsetScaled);
        const start = number(input.sStartScaled);
        const cycle = number(input.cycleScaled);
        const scale = number(input.scale);
        expect(scale).toBe(1024);
        expect(Math.abs(old)).toBeLessThan(2 ** 53);
        expect(Math.abs(start)).toBeLessThan(2 ** 53);
        expect(Math.abs(old + start)).toBeLessThan(2 ** 53);
        expect(cycle > 0 && cycle <= 2 ** 52).toBe(true);
        expect(
          Object.is(
            phasePreservedDashOffset(
              old / scale,
              start / scale,
              cycle / scale,
            ) * scale,
            out,
          ),
        ).toBe(true);
      }
    }
  });
});
