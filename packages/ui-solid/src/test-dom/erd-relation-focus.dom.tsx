import assert from "node:assert/strict";
import { Editor } from "@nodetto/core";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { NodettoCanvas } from "../Canvas.tsx";
import { ZoomControls } from "../ZoomControls.tsx";

const editor = new Editor();
const pageId = editor.createPage({ name: "ERD", kind: "erd" });
editor.setCurrentPage(pageId);

const users = editor.createElement("erd.table", {
  semantic: { tableName: "users", columns: [] },
  visual: { x: 40, y: 40, width: 180, height: 100 },
});
const orders = editor.createElement("erd.table", {
  semantic: { tableName: "orders", columns: [] },
  visual: { x: 320, y: 40, width: 180, height: 100 },
});
const auditLogs = editor.createElement("erd.table", {
  semantic: { tableName: "audit_logs", columns: [] },
  visual: { x: 40, y: 240, width: 180, height: 100 },
});
const rel = editor.createElement("erd.relation", {
  semantic: {
    from: { table: users },
    to: { table: orders },
    cardinality: "1:*",
  },
});

const host = document.createElement("div");
document.body.append(host);
const [focusMode, setFocusMode] = createSignal(false);

const dispose = render(
  () => (
    <>
      <NodettoCanvas
        editor={editor}
        tool="select"
        snap={{ grid: true, objects: true }}
        showGrid={true}
        showRulers={false}
        erdRelationFocus={focusMode()}
      />
      <ZoomControls
        context={{
          editor,
          viewport: { width: 800, height: 600 },
          requestEdit: () => {},
          exportSvg: () => {},
        }}
        snap={{ grid: true, objects: true }}
        showGrid={true}
        onSnapChange={() => {}}
        onShowGridChange={() => {}}
        erdRelationFocus={focusMode()}
        onErdRelationFocusChange={setFocusMode}
      />
    </>
  ),
  host,
);

const canvas = host.querySelector<HTMLDivElement>(".nodetto-canvas");
assert.ok(canvas);
canvas.getBoundingClientRect = () =>
  ({
    left: 0,
    top: 0,
    right: 800,
    bottom: 600,
    width: 800,
    height: 600,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  }) as DOMRect;

const unitOf = (id: string): Element | null =>
  host.querySelector(`[data-unit-id="${id}"]`);

const toggleBtn = host.querySelector<HTMLButtonElement>(
  'button[aria-label="Relation focus"]',
);
assert.ok(toggleBtn, "Relation focus toggle button should render");
assert.equal(toggleBtn.getAttribute("aria-pressed"), "false");

// Mode OFF: hovering over `users` does not dim anything.
canvas.dispatchEvent(
  new PointerEvent("pointermove", { clientX: 100, clientY: 80, bubbles: true }),
);
await Promise.resolve();
assert.equal(
  unitOf(auditLogs)?.classList.contains("nodetto-relation-dimmed"),
  false,
);

// Enable relation focus mode via button click.
toggleBtn.click();
await Promise.resolve();
assert.equal(toggleBtn.getAttribute("aria-pressed"), "true");

// Mode ON: hovering over `users` emphasizes `users`, `orders`, and `rel`, and dims `auditLogs`.
canvas.dispatchEvent(
  new PointerEvent("pointermove", { clientX: 100, clientY: 80, bubbles: true }),
);
await Promise.resolve();
assert.equal(
  canvas.classList.contains("nodetto-erd-relation-focus-active"),
  true,
);
assert.equal(
  unitOf(users)?.classList.contains("nodetto-relation-anchor"),
  true,
);
assert.equal(
  unitOf(users)?.classList.contains("nodetto-relation-focused"),
  true,
);
assert.equal(
  unitOf(orders)?.classList.contains("nodetto-relation-focused"),
  true,
);
assert.equal(unitOf(rel)?.classList.contains("nodetto-relation-focused"), true);
assert.equal(
  unitOf(auditLogs)?.classList.contains("nodetto-relation-dimmed"),
  true,
);

// Moving pointer to empty canvas clears dimming.
canvas.dispatchEvent(
  new PointerEvent("pointermove", {
    clientX: 700,
    clientY: 500,
    bubbles: true,
  }),
);
await Promise.resolve();
assert.equal(
  canvas.classList.contains("nodetto-erd-relation-focus-active"),
  false,
);
assert.equal(
  unitOf(auditLogs)?.classList.contains("nodetto-relation-dimmed"),
  false,
);

// Re-hover `users`, then leave canvas -> clears dimming.
canvas.dispatchEvent(
  new PointerEvent("pointermove", { clientX: 100, clientY: 80, bubbles: true }),
);
await Promise.resolve();
assert.equal(
  unitOf(auditLogs)?.classList.contains("nodetto-relation-dimmed"),
  true,
);
canvas.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true }));
await Promise.resolve();
assert.equal(
  unitOf(auditLogs)?.classList.contains("nodetto-relation-dimmed"),
  false,
);

// Re-hover `users`, then toggle mode OFF -> clears dimming immediately.
canvas.dispatchEvent(
  new PointerEvent("pointermove", { clientX: 100, clientY: 80, bubbles: true }),
);
await Promise.resolve();
assert.equal(
  unitOf(auditLogs)?.classList.contains("nodetto-relation-dimmed"),
  true,
);
toggleBtn.click();
await Promise.resolve();
assert.equal(toggleBtn.getAttribute("aria-pressed"), "false");
assert.equal(
  unitOf(auditLogs)?.classList.contains("nodetto-relation-dimmed"),
  false,
);

dispose();
host.remove();
console.log("ok erd relation focus dom");
