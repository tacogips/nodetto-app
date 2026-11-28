import { expect, test } from "bun:test";
import { lintTextLayoutPage } from "../text-layout-lint/engine.ts";
import { resolveConnector, readDirectEndpoints } from "./connector.ts";
import { element, makeEditor } from "../test-helpers.ts";
import {
  sketchGeometry,
  sketchLocalToPage,
  sketchPageToLocal,
  sketchPadPatternSpec,
  sketchShapeUtil,
  sketchViewBox,
  strokePointRuns,
} from "./sketch.ts";

test("immutable viewBox scales strokes on resize and undo", () => {
  const editor = makeEditor();
  const shape = element({
    id: "sketch",
    type: "draw.sketch",
    semantic: { strokes: [{ id: "s", points: [{ x: 160, y: 110 }] }] },
    visual: { x: 0, y: 0, width: 320, height: 220 },
  });
  editor.apply([{ type: "createElement", element: shape }]);
  const point = () => {
    const current = editor.store.get("sketch")!;
    const box = sketchShapeUtil.getBounds(
      current,
      editor.createShapeContext(),
    )!;
    return sketchGeometry(current, box)[0]!.points[0];
  };
  expect(point()).toEqual({ x: 160, y: 110 });
  editor.resizeElement("sketch", { x: 0, y: 0, width: 640, height: 440 });
  expect(point()).toEqual({ x: 320, y: 220 });
  editor.undo();
  expect(point()).toEqual({ x: 160, y: 110 });
  expect(sketchViewBox(shape)).toEqual({ width: 320, height: 220 });
});

test("rotated anisotropic coordinate transforms round trip", () => {
  const shape = element({
    id: "s",
    type: "draw.sketch",
    semantic: { strokes: [] },
    visual: { rotation: 37 },
  });
  const box = { x: 12, y: 30, width: 640, height: 55 };
  const point = { x: 123, y: 87 };
  const actual = sketchPageToLocal(
    shape,
    box,
    sketchLocalToPage(shape, box, point),
  );
  expect(actual.x).toBeCloseTo(point.x, 6);
  expect(actual.y).toBeCloseTo(point.y, 6);
});

test("breaks produce open subpaths and pad descriptors are constant size", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 1, y: 1, break: true },
    { x: 2, y: 2 },
  ];
  expect(strokePointRuns(points).map((r) => r.length)).toEqual([1, 2]);
  const shape = element({
    id: "s",
    type: "draw.sketch",
    semantic: { strokes: [{ id: "ink", points, closed: true }] },
  });
  const runs = sketchGeometry(shape, {
    x: 0,
    y: 0,
    width: 1e9,
    height: 1e9,
  })[0]!.runs;
  expect(runs.map((run) => run.closed)).toEqual([false, false]);
  expect(sketchPadPatternSpec("plain")).toBeNull();
  expect(sketchPadPatternSpec("ruled")).toMatchObject({
    kind: "line",
    y1: 23.5,
  });
  expect(sketchPadPatternSpec("grid")).toMatchObject({
    kind: "path",
    d: "M24 0 H0 V24",
  });
  expect(sketchPadPatternSpec("dots")).toMatchObject({
    kind: "circle",
    cx: 12,
    cy: 12,
    r: 1.2,
  });
});

test("sketch label can be cleared and empty box is selectable", () => {
  const editor = makeEditor();
  const shape = element({
    id: "s",
    type: "draw.sketch",
    semantic: { strokes: [], label: "Title" },
    visual: { x: 0, y: 0, width: 320, height: 220 },
  });
  editor.apply([{ type: "createElement", element: shape }]);
  expect(
    sketchShapeUtil.hitTest(
      shape,
      { x: 160, y: 110 },
      editor.createShapeContext(),
    ),
  ).toBe(true);
  expect(editor.setText("s", "")).toBe(true);
  expect(editor.store.get("s")!.semantic).not.toHaveProperty("label");
});

test("rotated sketch is picked and receives a connector at its boundary", () => {
  for (const strokes of [[], [{ id: "ink", points: [{ x: 10, y: 10 }] }]]) {
    const editor = makeEditor();
    const sketch = editor.buildElement("draw.sketch", {
      visual: { x: 0, y: 0, width: 200, height: 40, rotation: 90 },
      semantic: { strokes },
    });
    const target = editor.buildElement("node.generic", {
      visual: { x: 400, y: 0, width: 200, height: 40 },
    });
    const edge = editor.buildElement("edge.generic", {
      semantic: { from: sketch.id, to: target.id },
    });
    editor.apply(
      [sketch, target, edge].map((element) => ({
        type: "createElement" as const,
        element,
      })),
    );
    expect(editor.hitTest({ x: 100, y: 5 })).toBe(sketch.id);
    expect(
      resolveConnector(edge, editor.createShapeContext(), readDirectEndpoints)
        ?.start.x,
    ).toBeCloseTo(120);
  }
});

test("label-less sketch is excluded from text collision bodies", () => {
  const editor = makeEditor();
  const sketch = editor.buildElement("draw.sketch", {
    id: "sketch",
    visual: { x: 170, y: 70, width: 60, height: 60 },
    semantic: { strokes: [] },
  });
  const edge = editor.buildElement("edge.generic", {
    id: "edge",
    semantic: {
      fromPoint: { x: 0, y: 100 },
      toPoint: { x: 400, y: 100 },
      label: "HTTPS",
    },
  });
  editor.apply(
    [sketch, edge].map((element) => ({
      type: "createElement" as const,
      element,
    })),
  );
  expect(
    lintTextLayoutPage(editor.getSnapshot(), editor.currentPageId).filter(
      (f) => f.ruleId === "label-collision",
    ),
  ).toEqual([]);
  expect(editor.setText("sketch", "Title")).toBe(true);
  expect(
    lintTextLayoutPage(editor.getSnapshot(), editor.currentPageId).some(
      (f) => f.ruleId === "label-collision",
    ),
  ).toBe(true);
});
