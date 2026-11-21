import { describe, expect, test } from "bun:test";
import type {
  Element,
  KeyboardKeySemantic,
  KeyboardLayoutSemantic,
  Page,
} from "@nodetto/ir";
import { Editor } from "../editor.ts";
import { counterIds, document, seededRng } from "../test-helpers.ts";
import { keyboardGeometry, mirrorKeys } from "./geometry.ts";
import { keyboardFindings } from "./lint.ts";
import {
  assignMatrix,
  createKeyboardGrid,
  detachMirror,
  rotateKeys,
  setKeyUnits,
  staggerColumn,
} from "./operations.ts";
import {
  keyboardNudgeStep,
  snapKeyboardKeyPosition,
  snapKeyboardTranslation,
} from "./snap.ts";
import { keyboardFrame } from "./frame.ts";
import { exportKeyboardKle, importKleCommands, parseKle } from "./kle.ts";
import { keyboardNotation, keyboardGhostNotation } from "./notation.ts";

const page: Page = { id: "kb", name: "Keyboard", kind: "keyboard" };

function editorWithGrid(
  options: Partial<Parameters<typeof createKeyboardGrid>[1]> = {},
): Editor {
  const editor = new Editor({
    document: document([], [page]),
    idSource: counterIds("kb"),
    rng: seededRng(3),
  });
  editor.apply(
    createKeyboardGrid(editor.getSnapshot(), {
      pageId: "kb",
      columns: 2,
      rows: 2,
      ...options,
    }),
  );
  return editor;
}

const get = (editor: Editor, id: string): Element =>
  editor.store.get(id) as Element;

describe("keyboard grid creation", () => {
  test("creates a layout and keys with matrix positions and sizes", () => {
    const editor = editorWithGrid({ thumbKeys: 1 });
    const layout = get(editor, "layout");
    expect(layout.semantic).toEqual({
      name: "",
      switch: "choc-v1",
      pitchX: 18,
      pitchY: 17,
      grid: 0.25,
      mirror: "none",
      mirrorGap: 40,
    } satisfies KeyboardLayoutSemantic);
    const key = get(editor, "layout-r1c1");
    expect(key.visual).toMatchObject({
      x: 180,
      y: 170,
      width: 180,
      height: 170,
    });
    expect(key.semantic).toMatchObject({ row: 1, column: 1 });
    const thumb = get(editor, "layout-t0");
    expect(thumb.semantic).toMatchObject({ row: 2, column: 1, role: "thumb" });
    expect(thumb.visual).toMatchObject({ x: 270, y: 382.5 });
    // Layout box spans origin to the thumb key's right/bottom edge.
    expect(layout.visual).toMatchObject({
      x: 0,
      y: 0,
      width: 450,
      height: 552.5,
    });
  });
});

describe("keyboard planner", () => {
  test("key size follows width/height and the layout box tracks keys", () => {
    const editor = editorWithGrid();
    editor.apply(
      setKeyUnits(editor.getSnapshot(), ["layout-r0c1"], { width: 1.5 }),
    );
    expect(get(editor, "layout-r0c1").visual.width).toBe(270);
    expect(get(editor, "layout").visual.width).toBe(450);
  });

  test("pitch change keeps unit positions", () => {
    const editor = editorWithGrid();
    const layout = get(editor, "layout");
    editor.apply([
      {
        type: "updateSemantic",
        id: "layout",
        semantic: {
          ...(layout.semantic as object),
          pitchX: 19.05,
          pitchY: 19.05,
        },
      },
    ]);
    expect(get(editor, "layout-r1c1").visual).toMatchObject({
      x: 190.5,
      y: 190.5,
      width: 190.5,
      height: 190.5,
    });
  });

  test("moving a layout carries its keys; moving a key never moves the origin", () => {
    const editor = editorWithGrid();
    editor.apply([
      { type: "updateVisual", id: "layout", visual: { x: 100, y: 50 } },
    ]);
    expect(get(editor, "layout-r0c0").visual).toMatchObject({ x: 100, y: 50 });
    expect(get(editor, "layout-r1c1").visual).toMatchObject({ x: 280, y: 220 });
    editor.apply([
      { type: "updateVisual", id: "layout-r1c1", visual: { x: 640, y: 220 } },
    ]);
    const layout = get(editor, "layout");
    expect(layout.visual).toMatchObject({ x: 100, y: 50, width: 720 });
  });

  test("deleting a layout cascades to its keys", () => {
    const editor = editorWithGrid();
    editor.apply([{ type: "deleteElements", ids: ["layout"] }]);
    expect(editor.store.listElements()).toEqual([]);
  });
});

describe("keyboard geometry", () => {
  test("mirror formula: axis = W + g/2, rotation negated, column reversed", () => {
    const ghosts = mirrorKeys(
      [
        {
          id: "a",
          label: "A",
          centerMm: [9, 8.5],
          rotation: 15,
          widthU: 1,
          heightU: 1,
          row: 0,
          column: 0,
          side: "source",
        },
        {
          id: "b",
          label: "B",
          centerMm: [27, 8.5],
          rotation: 0,
          widthU: 1,
          heightU: 1,
          row: 0,
          column: 1,
          side: "source",
        },
      ],
      36,
      40,
    );
    expect(ghosts[0]).toMatchObject({
      sourceId: "a",
      label: "A",
      centerMm: [103, 8.5],
      rotation: -15,
      row: 0,
      column: 1,
      side: "mirror",
    });
    expect(ghosts[0]?.id).toBeUndefined();
    expect(ghosts[1]).toMatchObject({ centerMm: [85, 8.5], column: 0 });
  });

  test("rotated keys report their centre and rotation", () => {
    const editor = editorWithGrid({ mirror: "linked" });
    editor.apply(rotateKeys(editor.getSnapshot(), ["layout-r0c0"], 30));
    const [layout] = keyboardGeometry(editor.getSnapshot(), "kb");
    const key = layout?.keys.find((item) => item.id === "layout-r0c0");
    expect(key?.centerMm).toEqual([9, 8.5]);
    expect(key?.rotation).toBe(30);
    expect(layout?.ghosts).toHaveLength(4);
    const ghost = layout?.ghosts.find(
      (item) => item.sourceId === "layout-r0c0",
    );
    expect(ghost?.rotation).toBe(-30);
  });
});

describe("keyboard operations", () => {
  test("staggerColumn moves one matrix column but not thumb keys", () => {
    const editor = editorWithGrid({ thumbKeys: 2 });
    editor.apply(staggerColumn(editor.getSnapshot(), "layout", 1, -0.5));
    expect(get(editor, "layout-r0c1").visual.y).toBe(-85);
    expect(get(editor, "layout-r1c1").visual.y).toBe(85);
    expect(get(editor, "layout-r0c0").visual.y).toBe(0);
    expect(get(editor, "layout-t1").visual.y).toBe(382.5);
  });

  test("rotateKeys about an explicit pivot", () => {
    const editor = editorWithGrid();
    editor.apply(
      rotateKeys(editor.getSnapshot(), ["layout-r0c1"], 90, { x: 180, y: 0 }),
    );
    const key = get(editor, "layout-r0c1");
    // Centre (270, 85) rotated 90 degrees clockwise about (180, 0).
    expect(key.visual.rotation).toBe(90);
    expect((key.visual.x ?? 0) + 90).toBeCloseTo(95, 6);
    expect((key.visual.y ?? 0) + 85).toBeCloseTo(90, 6);
  });

  test("assignMatrix rebuilds row/column from staggered geometry", () => {
    const editor = editorWithGrid({ columns: 3, rows: 2, thumbKeys: 2 });
    editor.apply(staggerColumn(editor.getSnapshot(), "layout", 2, -0.5));
    // Scramble matrix positions, then reassign.
    const snapshot = editor.getSnapshot();
    editor.apply(
      snapshot.elements
        .filter((element) => element.type === "keyboard.key")
        .map((element) => ({
          type: "updateSemantic" as const,
          id: element.id,
          semantic: {
            ...(element.semantic as KeyboardKeySemantic),
            row: 9,
            column: 9,
          },
        })),
    );
    editor.apply(assignMatrix(editor.getSnapshot(), "layout"));
    expect(get(editor, "layout-r0c2").semantic).toMatchObject({
      row: 0,
      column: 2,
    });
    expect(get(editor, "layout-r1c0").semantic).toMatchObject({
      row: 1,
      column: 0,
    });
    expect(get(editor, "layout-t0").semantic).toMatchObject({
      row: 2,
      column: 1,
    });
    expect(get(editor, "layout-t1").semantic).toMatchObject({
      row: 2,
      column: 2,
    });
    expect(keyboardFindings(editor.getSnapshot(), "kb")).toEqual([]);
  });

  test("detachMirror creates real mirrored keys and unlinks the source", () => {
    const editor = editorWithGrid({ mirror: "linked", mirrorGap: 40 });
    const before = keyboardGeometry(editor.getSnapshot(), "kb")[0];
    editor.apply(detachMirror(editor.getSnapshot(), "layout"));
    expect(
      (get(editor, "layout").semantic as KeyboardLayoutSemantic).mirror,
    ).toBe("none");
    const mirror = get(editor, "layout-mirror");
    expect(mirror.visual).toMatchObject({
      x: 760,
      y: 0,
      width: 360,
      height: 340,
    });
    const layouts = keyboardGeometry(editor.getSnapshot(), "kb");
    expect(layouts).toHaveLength(2);
    expect(layouts[0]?.ghosts).toEqual([]);
    const detached = layouts[1]?.keys.map((key) => [
      key.centerMm[0] + 76,
      key.centerMm[1],
      key.row,
      key.column,
    ]);
    const ghosts = before?.ghosts
      .map((key) => [key.centerMm[0], key.centerMm[1], key.row, key.column])
      .sort(
        (a, b) =>
          (a[2] as number) - (b[2] as number) ||
          (a[3] as number) - (b[3] as number),
      );
    expect(detached).toEqual(ghosts ?? []);
  });

  test("detachMirror rejects a layout without a linked mirror", () => {
    const editor = editorWithGrid();
    expect(() => detachMirror(editor.getSnapshot(), "layout")).toThrow(
      "no linked mirror",
    );
  });
});

describe("keyboard lint", () => {
  test("reports overlap, off-grid, duplicate and missing matrix positions", () => {
    const editor = editorWithGrid();
    const snapshot = editor.getSnapshot();
    const key = get(editor, "layout-r0c1");
    editor.apply([
      { type: "updateVisual", id: "layout-r0c1", visual: { x: 100, y: 3 } },
      {
        type: "updateSemantic",
        id: "layout-r1c1",
        semantic: {
          ...(key.semantic as KeyboardKeySemantic),
          row: 0,
          column: 0,
        },
      },
      {
        type: "updateSemantic",
        id: "layout-r1c0",
        semantic: { layout: "layout", label: "", width: 1, height: 1 },
      },
    ]);
    expect(snapshot.elements.length).toBe(5);
    const rules = keyboardFindings(editor.getSnapshot(), "kb").map(
      (finding) => `${finding.elementId}:${finding.ruleId}`,
    );
    expect(rules).toContain("layout-r0c1:keyboard-key-overlap");
    expect(rules).toContain("layout-r0c1:keyboard-key-off-grid");
    expect(rules).toContain("layout-r1c0:keyboard-matrix-missing");
    expect(rules).toContain("layout-r1c1:keyboard-matrix-duplicate");
  });

  test("adjacent keys touching edges do not overlap", () => {
    const editor = editorWithGrid({ columns: 3, rows: 3 });
    expect(keyboardFindings(editor.getSnapshot(), "kb")).toEqual([]);
  });
});

describe("keyboard snapping", () => {
  test("snaps to the grid fraction from the layout origin and centres for rotated keys", () => {
    const editor = editorWithGrid();
    editor.apply([
      { type: "updateVisual", id: "layout", visual: { x: 7, y: 3 } },
    ]);
    const frame = keyboardFrame(get(editor, "layout"));
    const key = get(editor, "layout-r0c0");
    expect(snapKeyboardKeyPosition(frame, key, { x: 60, y: 50 })).toEqual({
      x: 52,
      y: 45.5,
    });
    const rotated = { ...key, visual: { ...key.visual, rotation: 20 } };
    // Centre (60 + 90, 50 + 85) snaps to (7 + 135, 3 + 127.5).
    expect(snapKeyboardKeyPosition(frame, rotated, { x: 60, y: 50 })).toEqual({
      x: 52,
      y: 45.5,
    });
    expect(
      snapKeyboardTranslation(editor.store, ["layout-r0c0"], { x: 50, y: 0 }),
    ).toEqual({ x: 45, y: 0 });
  });

  test("nudge step is one grid step, or one unit with Shift", () => {
    const editor = editorWithGrid();
    expect(keyboardNudgeStep(editor.store, ["layout-r0c0"], false)).toEqual({
      x: 45,
      y: 42.5,
    });
    expect(keyboardNudgeStep(editor.store, ["layout-r0c0"], true)).toEqual({
      x: 180,
      y: 170,
    });
    expect(keyboardNudgeStep(editor.store, [], true)).toBeNull();
  });
});

describe("KLE exchange", () => {
  test("export then import keeps unit positions, sizes and rotations", () => {
    const editor = editorWithGrid({ columns: 3, rows: 2, thumbKeys: 2 });
    editor.apply(staggerColumn(editor.getSnapshot(), "layout", 1, -0.25));
    editor.apply(
      setKeyUnits(editor.getSnapshot(), ["layout-t1"], { width: 1.5 }),
    );
    editor.apply(rotateKeys(editor.getSnapshot(), ["layout-t1"], 15));
    editor.apply(
      editor
        .getSnapshot()
        .elements.filter((element) => element.type === "keyboard.key")
        .map((element, index) => ({
          type: "updateSemantic" as const,
          id: element.id,
          semantic: {
            ...(element.semantic as KeyboardKeySemantic),
            label: `K${index}`,
          },
        })),
    );
    const kle = exportKeyboardKle(editor.getSnapshot(), "kb");
    const parsed = parseKle(kle);
    expect(parsed.warnings).toEqual([]);
    const target = new Editor({
      document: document([], [page]),
      idSource: counterIds("t"),
      rng: seededRng(1),
    });
    target.apply(importKleCommands(target.getSnapshot(), "kb", parsed));
    const summary = (doc: ReturnType<Editor["getSnapshot"]>) =>
      (keyboardGeometry(doc, "kb")[0]?.keys ?? [])
        .map((key) =>
          [
            key.label,
            (key.centerMm[0] / 18).toFixed(4),
            (key.centerMm[1] / 17).toFixed(4),
            key.widthU,
            key.heightU,
            key.rotation.toFixed(4),
          ].join(" "),
        )
        .sort();
    expect(summary(target.getSnapshot())).toEqual(
      summary(editor.getSnapshot()),
    );
  });

  test("import warns about unsupported properties and metadata", () => {
    const parsed = parseKle(
      JSON.stringify([{ name: "x" }, [{ c: "#fff", x: 1 }, "A\nB", "C"]]),
    );
    expect(parsed.warnings).toEqual([
      "Keyboard metadata object ignored.",
      'Unsupported KLE property "c" ignored.',
    ]);
    expect(parsed.keys.map((key) => [key.label, key.cx, key.cy])).toEqual([
      ["A", 1.5, 0.5],
      ["C", 2.5, 0.5],
    ]);
  });

  test("import rejects malformed input", () => {
    expect(() => parseKle("{")).toThrow("Not valid JSON");
    expect(() => parseKle("{}")).toThrow("must be an array");
  });
});

describe("keyboard notation", () => {
  test("keys draw a keycap, switch body and label; layouts draw a grid and ghosts", () => {
    const editor = editorWithGrid({ mirror: "linked", thumbKeys: 1 });
    const key = get(editor, "layout-t0");
    const keyRoles = keyboardNotation(
      { ...key, semantic: { ...(key.semantic as object), label: "Sp" } },
      { x: 0, y: 0, width: 180, height: 170 },
    ).body.map((primitive) => primitive.role);
    expect(keyRoles).toEqual(["keycap", "switch-body", "key-label"]);
    const layout = get(editor, "layout");
    const roles = keyboardNotation(layout, {
      x: 0,
      y: 0,
      width: 360,
      height: 340,
    }).body.map((primitive) => primitive.role);
    expect(roles).toEqual(["grid", "grid-unit"]);
    const geometry = keyboardGeometry(editor.getSnapshot(), "kb")[0];
    expect(
      keyboardGhostNotation(geometry as NonNullable<typeof geometry>).filter(
        (primitive) => primitive.role === "ghost-keycap",
      ),
    ).toHaveLength(5);
  });
});
