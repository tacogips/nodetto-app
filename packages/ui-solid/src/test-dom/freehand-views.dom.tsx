import assert from "node:assert/strict";
import { Editor } from "@nodetto/core";
import { element } from "../../../core/src/test-helpers.ts";
import { render } from "solid-js/web";
import { createSignal } from "solid-js";
import { FreehandToolbar } from "../FreehandToolbar.tsx";
import { freehandUiState } from "../freehand-state.ts";
import { ShapeView } from "../shapes/ShapeView.tsx";
import { Tool, type ToolKind } from "../tools.ts";

const host = document.createElement("div");
host.className = "nodetto-canvas nodetto-canvas-dark";
host.innerHTML = '<div class="nodetto-shape-layer"></div>';
document.body.append(host);
const layer = host.firstElementChild as HTMLElement;
const box = { x: 0, y: 0, width: 320, height: 220 };
const stroke = (
  brush?: "pen" | "highlighter",
  color?: string,
  opacity?: number,
) =>
  element({
    id: `stroke-${brush ?? "legacy"}-${color ?? "default"}`,
    type: "draw.freehand",
    semantic: {
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 20 },
      ],
      brush,
    },
    visual: {
      x: 0,
      y: 0,
      width: 20,
      height: 20,
      style: { stroke: color, opacity },
    },
  });
const sketch = element({
  id: "sketch",
  type: "draw.sketch",
  semantic: {
    label: "Notes",
    padStyle: "dots",
    strokes: [
      {
        id: "s",
        points: [
          { x: 0, y: 0 },
          { x: 20, y: 20 },
        ],
        brush: "pen",
      },
    ],
  },
  visual: { x: 0, y: 0, width: 320, height: 220, style: { opacity: 0.5 } },
});
const editor = new Editor();
const [tool, setTool] = createSignal<ToolKind>(Tool.Freehand);
const dispose = render(
  () => (
    <>
      <ShapeView
        element={stroke("pen")}
        box={box}
        selected={false}
        canvasMode="dark"
      />
      <ShapeView
        element={stroke()}
        box={box}
        selected={false}
        canvasMode="dark"
      />
      <ShapeView
        element={stroke("highlighter", "#dc2626", 0.5)}
        box={box}
        selected={false}
        canvasMode="dark"
      />
      <ShapeView
        element={sketch}
        box={box}
        selected={false}
        canvasMode="dark"
        activeSketchId={() => "sketch"}
      />
      <ShapeView
        element={stroke("highlighter", "#fde047")}
        box={box}
        selected={false}
        canvasMode="dark"
      />
      <ShapeView
        element={{ ...sketch, id: "sketch (1)" }}
        box={box}
        selected={false}
        canvasMode="dark"
      />
      <FreehandToolbar editor={editor} tool={tool()} onToolChange={setTool} />
    </>
  ),
  layer,
);
const shapes = layer.querySelectorAll(".nodetto-shape");
assert.equal(
  shapes[0]?.querySelector("path")?.getAttribute("stroke"),
  "var(--nodetto-canvas-crop-line, #f8fafc)",
);
assert.equal(
  shapes[1]?.querySelector("path")?.getAttribute("stroke"),
  "#1d2a2e",
);
assert.equal(
  shapes[2]?.querySelector("path")?.getAttribute("stroke"),
  "#dc2626",
);
assert.equal(shapes[2]?.querySelector("svg")?.getAttribute("opacity"), null);
assert.equal(shapes[3]?.querySelectorAll("pattern").length, 1);
assert.ok(shapes[3]?.querySelector(".nodetto-sketch-editing"));
assert.equal(
  shapes[3]?.querySelector("rect[stroke]")?.getAttribute("fill"),
  "var(--nodetto-canvas-ruler-surface, #fffdf8)",
);
assert.equal(
  shapes[3]?.querySelector("text")?.getAttribute("fill"),
  "var(--nodetto-canvas-ruler-text, #596366)",
);
assert.equal((shapes[2] as HTMLElement).style.opacity, "0.5");
assert.equal(shapes[4]?.querySelector("svg")?.getAttribute("opacity"), "0.38");
assert.equal(
  shapes[3]?.querySelector("g[clip-path] path")?.getAttribute("stroke"),
  "var(--nodetto-canvas-crop-line, #f8fafc)",
);
assert.equal(
  shapes[3]?.querySelector("rect[stroke]")?.getAttribute("stroke"),
  "var(--nodetto-canvas-ruler-line, #d8d2c3)",
);
assert.equal(
  shapes[3]?.querySelector("pattern circle")?.getAttribute("fill"),
  "var(--nodetto-canvas-ruler-line, #d8d2c3)",
);
assert.equal((shapes[3] as HTMLElement).style.opacity, "0.5");
assert.equal(shapes[3]?.querySelector("svg")?.getAttribute("opacity"), null);
const special = shapes[5];
const clip = special?.querySelector("clipPath");
const pattern = special?.querySelector("pattern");
assert.ok(clip);
assert.ok(pattern);
assert.match(clip.id, /^nd-sketch-[0-9a-f-]+-clip$/);
assert.match(pattern.id, /^nd-sketch-[0-9a-f-]+-pad$/);
assert.equal(
  special?.querySelector("g[clip-path]")?.getAttribute("clip-path"),
  `url(#${clip.id})`,
);
assert.equal(
  special?.querySelector("g[clip-path] > rect")?.getAttribute("fill"),
  `url(#${pattern.id})`,
);
const red = layer.querySelector<HTMLButtonElement>('button[aria-label="Red"]');
red?.click();
assert.equal(freehandUiState(editor).presets().pen.color, "#dc2626");
freehandUiState(editor).setActiveSketchId("sketch");
[...layer.querySelectorAll("button")]
  .find((button) => button.textContent === "Done (Esc)")
  ?.click();
assert.equal(freehandUiState(editor).activeSketchId(), null);
const page1 = editor.currentPageId;
const sketchId = editor.createElement("draw.sketch", {
  semantic: { label: "Notes", padStyle: "dots", strokes: [] },
});
assert.ok(sketchId);
assert.ok(editor.store.get(sketchId));
const state = freehandUiState(editor);
state.setActiveSketchId(sketchId);
editor.createElement("node.generic");
assert.equal(state.activeSketchId(), sketchId);
editor.setReadOnly(true);
assert.equal(state.activeSketchId(), null);
assert.equal(
  layer.querySelector<HTMLButtonElement>('button[aria-label="Pen"]')?.disabled,
  true,
);
assert.equal(red?.disabled, true);
assert.equal(
  layer.querySelector<HTMLInputElement>('input[aria-label="Width"]')?.disabled,
  true,
);
assert.equal(
  layer.querySelector<HTMLButtonElement>('button[aria-label="Select"]')
    ?.disabled,
  false,
);
editor.setReadOnly(false);
assert.equal(
  layer.querySelector<HTMLButtonElement>('button[aria-label="Pen"]')?.disabled,
  false,
);
state.setActiveSketchId(sketchId);
const page2 = editor.createPage({ name: "Page 2" });
editor.setCurrentPage(page2);
assert.equal(state.activeSketchId(), null);
editor.setCurrentPage(page1);
state.setActiveSketchId(sketchId);
editor.apply([{ type: "deleteElements", ids: [sketchId] }]);
assert.equal(state.activeSketchId(), null);
setTool(Tool.FreehandHighlighter);
const opacity = layer.querySelector<HTMLInputElement>(
  'input[aria-label="Opacity"]',
);
assert.ok(opacity);
opacity.value = "0.5";
opacity.dispatchEvent(new Event("input", { bubbles: true }));
const blend = layer.querySelector<HTMLSelectElement>(
  'select[aria-label="Blend mode"]',
);
assert.ok(blend);
blend.value = "screen";
blend.dispatchEvent(new Event("change", { bubbles: true }));
assert.equal(state.presets().highlighter.opacity, 0.5);
assert.equal(state.presets().highlighter.blendMode, "screen");
setTool(Tool.FreehandEraser);
const mode = layer.querySelector<HTMLSelectElement>(
  'select[aria-label="Eraser mode"]',
);
assert.ok(mode);
mode.value = "partial";
mode.dispatchEvent(new Event("change", { bubbles: true }));
const radius = layer.querySelector<HTMLInputElement>(
  'input[aria-label="Radius"]',
);
assert.ok(radius);
radius.value = "25";
radius.dispatchEvent(new Event("input", { bubbles: true }));
assert.deepEqual(state.eraser(), { mode: "partial", radius: 25 });
dispose();
console.log("freehand views ok");
