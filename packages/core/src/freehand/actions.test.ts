import { expect, test } from "bun:test";
import type { Visual } from "@nodetto/ir";
import { element, makeEditor } from "../test-helpers.ts";
import {
  appendSketchStroke,
  convertFreehandToSketch,
  convertSketchToFreehand,
  flattenSketchToPath,
} from "./actions.ts";

const points = [
  { x: 10, y: 10 },
  { x: 40, y: 30 },
];
const stroke = {
  id: "stroke",
  points,
  brush: "pen" as const,
  color: "#123456",
  width: 2,
};

function sketch(strokes: readonly unknown[]) {
  return element({
    id: "sketch",
    type: "draw.sketch",
    semantic: { strokes },
    visual: { x: 0, y: 0, width: 320, height: 220 },
  });
}

function freehand(id: string, style: Visual["style"] = {}, closed = false) {
  return element({
    id,
    type: "draw.freehand",
    semantic: { points, closed },
    visual: { x: 0, y: 0, width: 100, height: 100, style },
  });
}

function setup(source: ReturnType<typeof element>, connected = false) {
  const editor = makeEditor();
  const target = editor.buildElement("node.generic", {
    id: "target",
    visual: { x: 500, y: 0 },
  });
  const edge = editor.buildElement("edge.generic", {
    id: "edge",
    semantic: { from: source.id, to: target.id },
  });
  editor.apply(
    (connected ? [source, target, edge] : [source]).map((item) => ({
      type: "createElement" as const,
      element: item,
    })),
  );
  return editor;
}

test("flatten rejects mixed paint and pressure without changing connected elements", () => {
  for (const strokes of [
    [stroke, { ...stroke, id: "other", color: "#ff0000" }],
    [
      {
        ...stroke,
        points: [
          { x: 10, y: 10, pressure: 0.5 },
          { x: 40, y: 30, pressure: 1 },
        ],
      },
    ],
  ]) {
    const editor = setup(sketch(strokes), true);
    const before = editor.getSnapshot();
    expect(flattenSketchToPath(editor, "sketch")).toMatchObject({
      ok: false,
      code: "incompatible-paint",
    });
    expect(editor.getSnapshot()).toEqual(before);
  }
});

test("flatten preserves identity and edge and undo restores sketch", () => {
  const editor = setup(sketch([stroke]), true);
  expect(flattenSketchToPath(editor, "sketch")).toMatchObject({
    ok: true,
    result: "sketch",
  });
  expect(editor.store.get("sketch")?.type).toBe("draw.path");
  expect(editor.store.get("edge")?.semantic).toMatchObject({ from: "sketch" });
  editor.undo();
  expect(editor.store.get("sketch")?.type).toBe("draw.sketch");
  expect(editor.store.get("edge")).toBeDefined();
});

test("pack rejects unsupported paint atomically for one or multiple sources", () => {
  const incompatible: Array<{
    style: NonNullable<Visual["style"]>;
    closed?: boolean;
  }> = [
    {
      style: {
        strokeGradient: {
          type: "linear",
          angle: 0,
          stops: [
            { offset: 0, color: "#000000" },
            { offset: 1, color: "#ffffff" },
          ],
        },
      },
    },
    { style: { strokeDashArray: [6, 4] } },
    { style: { fill: "#ff0000" }, closed: true },
    { style: { strokeCap: "butt" } },
    { style: { strokeJoin: "bevel" } },
    { style: { effects: [{ type: "layer-blur", blur: 4 }] } },
  ];
  for (const { style, closed } of incompatible) {
    for (const multi of [false, true]) {
      const editor = setup(freehand("first", style, closed), true);
      if (multi)
        editor.apply([{ type: "createElement", element: freehand("second") }]);
      const before = editor.getSnapshot();
      expect(
        convertFreehandToSketch(
          editor,
          multi ? ["first", "second"] : ["first"],
        ),
      ).toMatchObject({ ok: false, code: "incompatible-paint" });
      expect(editor.getSnapshot()).toEqual(before);
    }
  }
});

test("single pack preserves identity and edge and undo restores stroke", () => {
  const editor = setup(freehand("first"), true);
  expect(convertFreehandToSketch(editor, ["first"])).toMatchObject({
    ok: true,
    result: "first",
  });
  expect(editor.store.get("first")?.type).toBe("draw.sketch");
  expect(editor.store.get("edge")?.semantic).toMatchObject({ from: "first" });
  editor.undo();
  expect(editor.store.get("first")?.type).toBe("draw.freehand");
  expect(editor.store.get("edge")).toBeDefined();
});

test("connected multi-stroke explode and multi-source pack reject references", () => {
  const editor = setup(sketch([stroke, { ...stroke, id: "other" }]), true);
  const before = editor.getSnapshot();
  expect(convertSketchToFreehand(editor, "sketch")).toMatchObject({
    ok: false,
    code: "has-references",
  });
  expect(editor.getSnapshot()).toEqual(before);
  const packEditor = setup(freehand("first"), true);
  packEditor.apply([{ type: "createElement", element: freehand("second") }]);
  const packBefore = packEditor.getSnapshot();
  expect(
    convertFreehandToSketch(packEditor, ["first", "second"]),
  ).toMatchObject({ ok: false, code: "has-references" });
  expect(packEditor.getSnapshot()).toEqual(packBefore);
});

test("disconnected multi-stroke explode creates unique IDs and undoes in one step", () => {
  const editor = setup(sketch([stroke, { ...stroke, id: "other" }]));
  const result = convertSketchToFreehand(editor, "sketch");
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.result).toHaveLength(2);
  expect(new Set(result.result).size).toBe(2);
  for (const id of result.result)
    expect(editor.store.get(id)?.type).toBe("draw.freehand");
  editor.undo();
  expect(editor.store.get("sketch")?.type).toBe("draw.sketch");
  for (const id of result.result) expect(editor.store.get(id)).toBeUndefined();
});

test("append rejects stroke and point capacity overflow without mutation", () => {
  for (const strokes of [
    Array.from({ length: 512 }, (_, i) => ({ ...stroke, id: `s${i}` })),
    [
      {
        ...stroke,
        points: Array.from({ length: 20000 }, () => ({ x: 1, y: 1 })),
      },
    ],
  ]) {
    const editor = setup(sketch(strokes));
    const before = editor.getSnapshot();
    expect(appendSketchStroke(editor, "sketch", stroke)).toMatchObject({
      ok: false,
      code: "capacity-exceeded",
    });
    expect(editor.getSnapshot()).toEqual(before);
  }
});

test("single-stroke explode preserves the connected ID and undoes", () => {
  const editor = setup(sketch([stroke]), true);
  expect(convertSketchToFreehand(editor, "sketch")).toMatchObject({
    ok: true,
    result: ["sketch"],
  });
  expect(editor.store.get("sketch")?.type).toBe("draw.freehand");
  expect(editor.store.get("edge")?.semantic).toMatchObject({ from: "sketch" });
  editor.undo();
  expect(editor.store.get("sketch")?.type).toBe("draw.sketch");
  expect(editor.store.get("edge")).toBeDefined();
});
