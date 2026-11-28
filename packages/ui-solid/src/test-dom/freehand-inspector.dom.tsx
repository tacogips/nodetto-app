import assert from "node:assert/strict";
import type {
  SketchStroke,
  SketchSemantic,
  FreehandSemantic,
} from "@nodetto/ir";
import { element, makeEditor } from "../../../core/src/test-helpers.ts";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { freehandUiState } from "../freehand-state.ts";
import { SketchSection } from "../inspector/SketchSection.tsx";
import { StrokeSection } from "../inspector/StrokeSection.tsx";

const points = [
  { x: 0, y: 0 },
  { x: 20, y: 20 },
];
const stroke = { id: "s", points, brush: "pen" as const, width: 2 };
const sketch = (strokes: SketchStroke[] = [stroke]) =>
  element({
    id: "item",
    type: "draw.sketch",
    semantic: { strokes },
    visual: { x: 0, y: 0, width: 100, height: 100 },
  });
const freehand = (dashed = false) =>
  element({
    id: "item",
    type: "draw.freehand",
    semantic: { points },
    visual: {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      style: dashed ? { strokeDashArray: [6, 4] } : {},
    },
  });
function mount(source: ReturnType<typeof element>) {
  const editor = makeEditor();
  editor.apply([{ type: "createElement", element: source }]);
  const [current, setCurrent] = createSignal(source);
  editor.subscribe(() => {
    const next = editor.store.get("item");
    if (next) setCurrent(next);
  });
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = render(
    () =>
      current().type === "draw.sketch" ? (
        <SketchSection editor={editor} element={current()} />
      ) : (
        <StrokeSection editor={editor} element={current()} />
      ),
    host,
  );
  const button = (label: string) =>
    [...host.querySelectorAll("button")].find(
      (b) => b.textContent === label,
    ) as HTMLButtonElement;
  const change = (label: string, value: string) => {
    const input = host.querySelector<HTMLInputElement | HTMLSelectElement>(
      `[aria-label="${label}"]`,
    );
    assert.ok(input);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  return {
    editor,
    host,
    button,
    change,
    close: () => {
      dispose();
      host.remove();
    },
  };
}
{
  const m = mount(sketch());
  m.change("Label", "Notes");
  m.change("Pad style", "grid");
  assert.equal(
    (m.editor.store.get("item")?.semantic as SketchSemantic).label,
    "Notes",
  );
  assert.equal(
    (m.editor.store.get("item")?.semantic as SketchSemantic).padStyle,
    "grid",
  );
  m.button("Draw inside").click();
  assert.equal(freehandUiState(m.editor).activeSketchId(), "item");
  m.button("Finish drawing").click();
  assert.equal(freehandUiState(m.editor).activeSketchId(), null);
  assert.equal(m.button("Flatten to vector path").disabled, false);
  m.button("Flatten to vector path").click();
  assert.equal(m.editor.store.get("item")?.type, "draw.path");
  m.close();
}
{
  const m = mount(
    sketch([stroke, { ...stroke, id: "other", color: "#ff0000" }]),
  );
  assert.equal(m.button("Flatten to vector path").disabled, true);
  assert.match(m.button("Flatten to vector path").title, /incompatible-paint/);
  m.button("Clear strokes").click();
  assert.equal(
    (m.editor.store.get("item")?.semantic as SketchSemantic).strokes.length,
    0,
  );
  m.close();
}
{
  const m = mount(
    sketch(Array.from({ length: 513 }, (_, i) => ({ ...stroke, id: `s${i}` }))),
  );
  assert.match(m.host.textContent ?? "", /Exceeds recommended limit/);
  m.close();
}
{
  const m = mount(sketch());
  m.button("Explode to strokes").click();
  assert.equal(m.editor.store.get("item")?.type, "draw.freehand");
  m.close();
}
{
  const m = mount(freehand(true));
  assert.equal(m.button("Pack into Freehand write box").disabled, true);
  assert.match(
    m.button("Pack into Freehand write box").title,
    /incompatible-paint/,
  );
  m.change("Brush preset", "marker");
  assert.equal(
    (m.editor.store.get("item")?.semantic as FreehandSemantic).brush,
    "marker",
  );
  m.close();
}
{
  const m = mount(freehand());
  m.button("Pack into Freehand write box").click();
  assert.equal(m.editor.store.get("item")?.type, "draw.sketch");
  m.close();
}
{
  const m = mount(
    sketch([
      {
        ...stroke,
        points: Array.from({ length: 20001 }, () => ({ x: 0, y: 0 })),
      },
    ]),
  );
  assert.match(m.host.textContent ?? "", /Exceeds recommended limit/);
  m.close();
}
{
  const m = mount(sketch([]));
  assert.equal(m.button("Explode to strokes").disabled, true);
  assert.match(m.button("Explode to strokes").title, /empty/);
  m.close();
}
{
  const m = mount(sketch([stroke, { ...stroke, id: "second" }]));
  const target = m.editor.buildElement("node.generic", {
    id: "target",
    visual: { x: 200, y: 0 },
  });
  const edge = m.editor.buildElement("edge.generic", {
    id: "edge",
    semantic: { from: "item", to: "target" },
  });
  m.editor.apply([
    { type: "createElement", element: target },
    { type: "createElement", element: edge },
  ]);
  assert.equal(m.button("Explode to strokes").disabled, true);
  assert.match(m.button("Explode to strokes").title, /has-references/);
  m.close();
}
for (const source of [sketch(), freehand()]) {
  for (const mode of ["readonly", "locked"] as const) {
    const m = mount(source);
    if (mode === "readonly") m.editor.setReadOnly(true);
    else
      m.editor.apply([
        { type: "updateVisual", id: "item", visual: { locked: true } },
      ]);
    const before = JSON.stringify(m.editor.getSnapshot());
    for (const control of m.host.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLButtonElement
    >("input, select, button")) {
      if (control.classList.contains("nodetto-help-hint")) continue;
      assert.equal(
        control.disabled || !!control.closest("fieldset:disabled"),
        true,
        `${source.type} ${mode}: ${control.outerHTML}`,
      );
      if (control.disabled) control.click();
    }
    assert.equal(JSON.stringify(m.editor.getSnapshot()), before);
    if (source.type === "draw.sketch") {
      assert.match(m.button("Clear strokes").title, /locked/);
      assert.match(m.button("Explode to strokes").title, /locked/);
      assert.equal(freehandUiState(m.editor).activeSketchId(), null);
    }
    m.close();
  }
}
console.log("freehand inspector ok");
