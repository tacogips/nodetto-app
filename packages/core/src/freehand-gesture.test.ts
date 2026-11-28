import { expect, test } from "bun:test";
import {
  FreehandEraserGesture,
  type FreehandEraserPreview,
  FreehandGesture,
} from "./freehand-gesture.ts";
import { document, element, makeEditor } from "./test-helpers.ts";

test("stroke accepts only its pointer and commits one undoable edit", () => {
  const editor = makeEditor();
  const gesture = new FreehandGesture(editor, () => {});
  expect(gesture.start(1, { x: 10, y: 20 })).toBe(true);
  expect(gesture.start(2, { x: 100, y: 100 })).toBe(false);
  gesture.cancel(2);
  gesture.finish(2, { x: 100, y: 100 });
  expect(editor.getSnapshot().elements).toHaveLength(0);
  gesture.finish(1, { x: 30, y: 40 });
  expect(editor.getSnapshot().elements).toHaveLength(1);
  editor.undo();
  expect(editor.getSnapshot().elements).toHaveLength(0);
  gesture.dispose();
});

for (const reason of ["cancel", "reload", "camera", "dispose"] as const) {
  test(`${reason} discards the pending stroke without history`, () => {
    const editor = makeEditor();
    let preview = 0;
    const gesture = new FreehandGesture(editor, (points) => {
      preview = points.length;
    });
    gesture.start(1, { x: 10, y: 20 });
    expect(preview).toBe(1);
    if (reason === "cancel") gesture.cancel();
    if (reason === "reload") editor.loadDocument(editor.getSnapshot());
    if (reason === "camera") editor.camera.set({ x: 10, y: 0, z: 1 });
    if (reason === "dispose") gesture.dispose();
    gesture.finish(1, { x: 30, y: 40 });
    expect(preview).toBe(0);
    expect(editor.getSnapshot().elements).toHaveLength(0);
    gesture.dispose();
  });
}

test.each([0, 0.38, 1])(
  "highlighter opacity %s persists relative to its default",
  (opacity) => {
    const editor = makeEditor();
    const gesture = new FreehandGesture(
      editor,
      () => {},
      () => ({
        brush: "highlighter",
        width: 18,
        opacity,
        smoothing: 0,
        streamline: 0,
      }),
    );
    expect(gesture.active).toBe(false);
    expect(gesture.cancel()).toBe(false);
    gesture.start(1, { x: 0, y: 0 });
    expect(gesture.active).toBe(true);
    gesture.finish(1, { x: 100, y: 0 });
    const element = editor.getSnapshot().elements[0];
    expect(element?.visual.style?.opacity ?? 0.38).toBe(opacity);
    editor.loadDocument(editor.getSnapshot());
    expect(
      editor.getSnapshot().elements[0]?.visual.style?.opacity ?? 0.38,
    ).toBe(opacity);
    gesture.dispose();
  },
);

test("eraser stages a multi-segment swipe and commits one undo step", () => {
  const source = element({
    id: "ink",
    type: "draw.freehand",
    semantic: {
      points: [
        { x: 0, y: 50 },
        { x: 100, y: 50 },
      ],
    },
    visual: { x: 0, y: 50, width: 100, height: 1 },
  });
  const editor = makeEditor({ document: document([source]) });
  const before = editor.getSnapshot();
  let preview: FreehandEraserPreview | null = null;
  const gesture = new FreehandEraserGesture(
    editor,
    (p) => {
      preview = p;
    },
    () => ({ mode: "partial", radius: 3 }),
  );
  expect(gesture.start(1, { x: 30, y: 40 })).toBe(true);
  gesture.move(1, { x: 30, y: 60 });
  expect(
    (preview as FreehandEraserPreview | null)?.stagedElements.size,
  ).toBeGreaterThan(0);
  expect(editor.getSnapshot()).toEqual(before);
  expect(editor.canUndo()).toBe(false);
  gesture.move(1, { x: 70, y: 40 });
  gesture.finish(1, { x: 70, y: 60 });
  expect(editor.getSnapshot()).not.toEqual(before);
  editor.undo();
  expect(editor.getSnapshot()).toEqual(before);
  expect(editor.canUndo()).toBe(false);
  gesture.dispose();
});

for (const opacity of [0, 0.38, 1]) {
  test(`sketch highlighter opacity ${opacity} survives reload`, () => {
    const sketch = element({
      id: "sketch",
      type: "draw.sketch",
      semantic: { viewBoxWidth: 100, viewBoxHeight: 100, strokes: [] },
      visual: { x: 0, y: 0, width: 100, height: 100 },
    });
    const editor = makeEditor({ document: document([sketch]) });
    const gesture = new FreehandGesture(
      editor,
      () => {},
      () => ({
        brush: "highlighter",
        width: 18,
        opacity,
        smoothing: 0,
        streamline: 0,
        targetSketchId: "sketch",
      }),
    );
    gesture.start(1, { x: 10, y: 20 });
    gesture.finish(1, { x: 80, y: 20 });
    editor.loadDocument(editor.getSnapshot());
    const semantic = editor.store.get("sketch")?.semantic as {
      strokes: { opacity?: number }[];
    };
    expect(semantic.strokes[0]?.opacity ?? 0.38).toBe(opacity);
    gesture.dispose();
  });
}

test("eraser cancellation discards staged target edits", () => {
  const sketch = element({
    id: "sketch",
    type: "draw.sketch",
    semantic: {
      viewBoxWidth: 100,
      viewBoxHeight: 100,
      strokes: [
        {
          id: "stroke",
          points: [
            { x: 0, y: 50 },
            { x: 100, y: 50 },
          ],
        },
      ],
    },
    visual: { x: 0, y: 0, width: 100, height: 100 },
  });
  const editor = makeEditor({ document: document([sketch]) });
  const before = editor.getSnapshot();
  let preview: FreehandEraserPreview | null = null;
  const gesture = new FreehandEraserGesture(
    editor,
    (p) => {
      preview = p;
    },
    () => ({ targetSketchId: "sketch", mode: "partial", radius: 3 }),
  );
  expect(gesture.start(1, { x: 50, y: 40 })).toBe(true);
  gesture.move(1, { x: 50, y: 60 });
  expect(
    (preview as FreehandEraserPreview | null)?.stagedElements.has("sketch"),
  ).toBe(true);
  expect(gesture.cancel(2)).toBe(false);
  expect(gesture.cancel()).toBe(true);
  expect(gesture.cancel()).toBe(false);
  expect(editor.getSnapshot()).toEqual(before);
  expect(editor.canUndo()).toBe(false);
  gesture.dispose();
});

test("eraser forwards reference and capacity rejections without publishing", () => {
  const editor = makeEditor();
  const stroke = editor.createElement("draw.freehand", {
    visual: { x: 0, y: 0, width: 100, height: 1, style: { strokeWidth: 4 } },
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
  editor.createElement("edge.generic", {
    semantic: { from: stroke, to: node },
  });
  const reasons: string[] = [];
  const eraser = new FreehandEraserGesture(
    editor,
    () => {},
    () => ({
      mode: "partial",
      radius: 5,
      onRejection: (r) => reasons.push(r.reason),
    }),
  );
  const before = editor.getSnapshot();
  eraser.start(1, { x: 50, y: 0 });
  eraser.finish(1, { x: 50, y: 0 });
  expect(reasons).toContain("has-references");
  expect(editor.getSnapshot()).toEqual(before);
  eraser.dispose();

  const full = element({
    id: "full",
    type: "draw.sketch",
    visual: { x: 0, y: 0, width: 100, height: 100 },
    semantic: {
      viewBoxWidth: 100,
      viewBoxHeight: 100,
      strokes: [
        {
          id: "filler",
          points: Array.from({ length: 19998 }, (_, i) => ({
            x: i / 200,
            y: 5,
          })),
        },
        {
          id: "split",
          points: [
            { x: 0, y: 80 },
            { x: 100, y: 80 },
          ],
        },
      ],
    },
  });
  const fullEditor = makeEditor({ document: document([full]) });
  const capacity = new FreehandEraserGesture(
    fullEditor,
    () => {},
    () => ({
      mode: "partial",
      radius: 5,
      targetSketchId: "full",
      onRejection: (r) => reasons.push(r.reason),
    }),
  );
  capacity.start(1, { x: 50, y: 80 });
  capacity.finish(1, { x: 50, y: 80 });
  expect(reasons).toContain("capacity");
  expect(fullEditor.canUndo()).toBe(false);
  capacity.dispose();
});

test("eraser rejects missing and locked sketch targets", () => {
  const locked = element({
    id: "locked",
    type: "draw.sketch",
    visual: { x: 0, y: 0, width: 100, height: 100, locked: true },
    semantic: { strokes: [] },
  });
  const editor = makeEditor({
    document: document([
      locked,
      {
        ...locked,
        id: "hidden",
        visual: { ...locked.visual, locked: false, hidden: true },
      },
    ]),
  });
  for (const targetSketchId of ["missing", "locked", "hidden"]) {
    const gesture = new FreehandEraserGesture(
      editor,
      () => {},
      () => ({ targetSketchId }),
    );
    expect(gesture.start(1, { x: 0, y: 0 })).toBe(false);
    gesture.dispose();
  }
});
