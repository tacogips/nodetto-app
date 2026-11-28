import assert from "node:assert/strict";
import { Editor } from "@nodetto/core";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { NodettoCanvas } from "../Canvas.tsx";
import { freehandUiState } from "../freehand-state.ts";
import { Tool, type ToolKind } from "../tools.ts";

for (const theme of ["light", "dark"] as const) {
  const editor = new Editor();
  const host = document.createElement("div");
  const external = document.createElement("button");
  document.body.append(host, external);
  const [tool, setTool] = createSignal<ToolKind>(Tool.Freehand);
  const edits: unknown[] = [];
  const dispose = render(
    () => (
      <NodettoCanvas
        editor={editor}
        tool={tool()}
        onToolChange={setTool}
        canvasBackground={{ diagram: theme, pcb: theme }}
        snap={{ grid: false, objects: false }}
        showGrid={false}
        showRulers={false}
        onEditRequest={(_id, region) => edits.push(region)}
      />
    ),
    host,
  );
  const canvas = host.querySelector(".nodetto-canvas") as HTMLElement;
  assert.ok(canvas);
  const overlay = () =>
    [...host.querySelectorAll("svg")].find(
      (node) =>
        node.querySelector("title")?.textContent === "Freehand drawing surface",
    ) as SVGSVGElement;
  const point = (target: SVGSVGElement, type: string, x: number, y: number) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        pointerId: 1,
        pointerType: "mouse",
        button: 0,
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
      }),
    );
  const key = (key: string) =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  external.focus();
  const surface = overlay();
  assert.ok(surface);
  point(surface, "pointerdown", 20, 20);
  assert.equal(document.activeElement, canvas);
  point(surface, "pointermove", 50, 40);
  assert.ok(
    surface
      .querySelector("path")
      ?.getAttribute("fill")
      ?.includes(
        theme === "dark" ? "--nodetto-canvas-crop-line" : "--nodetto-ink",
      ),
  );
  key("Escape");
  point(surface, "pointerup", 50, 40);
  assert.equal(editor.getSnapshot().elements.length, 0);
  point(surface, "pointerdown", 20, 20);
  point(surface, "pointermove", 50, 40);
  point(surface, "pointerup", 50, 40);
  assert.equal(editor.getSnapshot().elements.length, 1);
  const drawn = host.querySelector("[data-smart-pressure]");
  assert.ok(
    drawn
      ?.getAttribute("fill")
      ?.includes(
        theme === "dark" ? "--nodetto-canvas-crop-line" : "--nodetto-ink",
      ),
  );
  for (const [letter, expected] of [
    ["m", Tool.FreehandMarker],
    ["k", Tool.FreehandHighlighter],
    ["e", Tool.FreehandEraser],
    ["s", Tool.FreehandBox],
    ["p", Tool.Freehand],
  ] as const) {
    key(letter);
    assert.equal(tool(), expected);
  }
  // Erasing is staged until pointer-up and Escape discards the staged edits.
  setTool(Tool.FreehandEraser);
  const beforeErase = editor.getSnapshot();
  external.focus();
  const eraseSurface = overlay();
  point(eraseSurface, "pointerdown", 30, 10);
  assert.equal(document.activeElement, canvas);
  point(eraseSurface, "pointermove", 30, 50);
  assert.deepEqual(editor.getSnapshot(), beforeErase);
  assert.ok(eraseSurface.querySelector("circle"));
  key("Escape");
  point(eraseSurface, "pointerup", 30, 50);
  assert.deepEqual(editor.getSnapshot(), beforeErase);
  point(eraseSurface, "pointerdown", 30, 10);
  point(eraseSurface, "pointermove", 30, 50);
  point(eraseSurface, "pointerup", 30, 50);
  assert.notDeepEqual(editor.getSnapshot(), beforeErase);
  editor.undo();
  assert.deepEqual(editor.getSnapshot(), beforeErase);

  const sketch = editor.createElement("draw.sketch", {
    visual: { x: 100, y: 100, width: 100, height: 100 },
    semantic: {
      label: "Notes",
      viewBoxWidth: 100,
      viewBoxHeight: 100,
      strokes: [],
    },
  });
  editor.selection.set([sketch]);
  setTool(Tool.Select);
  freehandUiState(editor).setActiveSketchId(sketch);
  assert.ok(host.querySelector(".nodetto-sketch-editing"));
  const sketchSurface = overlay();
  external.focus();
  point(sketchSurface, "pointerdown", 120, 140);
  point(sketchSurface, "pointermove", 150, 160);
  assert.equal(document.activeElement, canvas);
  key("Escape");
  assert.equal(freehandUiState(editor).activeSketchId(), sketch);
  assert.ok(editor.selection.has(sketch));
  key("Escape");
  assert.equal(freehandUiState(editor).activeSketchId(), null);
  assert.ok(editor.selection.has(sketch));
  key("Escape");
  assert.equal(editor.selection.size, 0);

  editor.selection.set([sketch]);
  freehandUiState(editor).setActiveSketchId(sketch);
  const inkSurface = overlay();
  point(inkSurface, "pointerdown", 120, 140);
  point(inkSurface, "pointermove", 150, 160);
  point(inkSurface, "pointerup", 150, 160);
  assert.equal(
    (editor.store.get(sketch)?.semantic as { strokes: unknown[] }).strokes
      .length,
    1,
  );
  key("v");
  assert.equal(freehandUiState(editor).activeSketchId(), null);
  assert.equal(overlay(), undefined);
  const oldBox = editor.getBounds(sketch);
  assert.ok(oldBox);
  point(canvas as unknown as SVGSVGElement, "pointerdown", 130, 150);
  point(canvas as unknown as SVGSVGElement, "pointermove", 150, 170);
  point(canvas as unknown as SVGSVGElement, "pointerup", 150, 170);
  assert.notDeepEqual(editor.getBounds(sketch), oldBox);
  editor.undo();
  canvas.dispatchEvent(
    new MouseEvent("dblclick", { clientX: 130, clientY: 110, bubbles: true }),
  );
  assert.deepEqual(edits, ["title"]);
  canvas.dispatchEvent(
    new MouseEvent("dblclick", { clientX: 130, clientY: 150, bubbles: true }),
  );
  assert.equal(freehandUiState(editor).activeSketchId(), sketch);
  assert.equal(tool(), Tool.Freehand);
  key("v");
  freehandUiState(editor).setActiveSketchId(sketch);
  key(" ");
  assert.equal(tool(), Tool.Hand);
  window.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }));
  assert.equal(tool(), Tool.Select);
  assert.equal(freehandUiState(editor).activeSketchId(), sketch);
  key(" ");
  setTool(Tool.Rectangle);
  assert.equal(freehandUiState(editor).activeSketchId(), null);
  window.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }));
  assert.equal(tool(), Tool.Rectangle);
  assert.equal(overlay(), undefined);
  const countBeforeRectangle = editor.getSnapshot().elements.length;
  point(canvas as unknown as SVGSVGElement, "pointerdown", 120, 140);
  point(canvas as unknown as SVGSVGElement, "pointermove", 160, 170);
  point(canvas as unknown as SVGSVGElement, "pointerup", 160, 170);
  assert.equal(editor.getSnapshot().elements.length, countBeforeRectangle + 1);
  freehandUiState(editor).setActiveSketchId(sketch);
  key("v");
  assert.equal(tool(), Tool.Select);
  dispose();
  host.remove();
  external.remove();
  console.log(`ok ${theme}`);
}
