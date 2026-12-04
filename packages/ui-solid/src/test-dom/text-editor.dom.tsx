import assert from "node:assert/strict";
import { Editor } from "@nodetto/core";
import { Show, createSignal } from "solid-js";
import { render } from "solid-js/web";
import { TextEditor } from "../TextEditor.tsx";

for (const scenario of ["replace", "reuse", "page", "commit"] as const) {
  const editor = new Editor();
  const id = editor.createElement("erd.table", {
    semantic: { tableName: "customers", columns: [] },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const [editing, setEditing] = createSignal(true);
  const dispose = render(
    () => (
      <Show when={editing()}>
        <TextEditor
          editor={editor}
          target={{ id, field: "label" }}
          onDone={() => setEditing(false)}
        />
      </Show>
    ),
    host,
  );
  const textarea = host.querySelector("textarea");
  assert.ok(textarea);
  assert.equal(textarea.value, "customers");
  if (scenario === "replace") editor.loadDocument(new Editor().getSnapshot());
  if (scenario === "reuse") editor.loadDocument(editor.getSnapshot());
  if (scenario === "page")
    editor.setCurrentPage(editor.createPage({ name: "Board" }));
  if (scenario === "commit") {
    textarea.value = "accounts";
    textarea.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    assert.equal(editor.getText(id), "accounts");
  }
  await Promise.resolve();
  assert.equal(
    host.querySelector("textarea"),
    null,
    `${scenario}: stale text editor`,
  );
  dispose();
  host.remove();
  console.log(`ok ${scenario}`);
}

for (const kind of ["actor", "service", "db"] as const) {
  const editor = new Editor();
  const id = editor.createSequenceParticipant(kind, { x: 100, y: 80 });
  const field = editor.editableField(id);
  assert.equal(field, "name");
  const box = editor.getBounds(id);
  assert.ok(box);
  const host = document.createElement("div");
  document.body.append(host);
  const [editing, setEditing] = createSignal(true);
  const dispose = render(
    () => (
      <Show when={editing()}>
        <TextEditor
          editor={editor}
          target={{ id, field: "name" }}
          onDone={() => setEditing(false)}
        />
      </Show>
    ),
    host,
  );
  const textarea = host.querySelector("textarea");
  assert.ok(textarea);
  assert.equal(textarea.value, editor.getText(id));
  // The editor sits on the participant head, not mid-lifeline.
  const top = Number.parseFloat(textarea.style.top);
  assert.ok(
    top >= box.y && top < box.y + 54,
    `${kind}: editor top ${top} outside head`,
  );
  textarea.value = "Checkout API";
  textarea.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  assert.equal(editor.getText(id), "Checkout API");
  await Promise.resolve();
  dispose();
  host.remove();
  console.log(`ok participant ${kind}`);
}

{
  const editor = new Editor();
  const id = editor.createElement("shape.geo", {
    semantic: { geo: "rect", label: "Line 1\nLine 2\nLine 3" },
    visual: { x: 40, y: 50, width: 180, height: 120 },
  });
  const box = editor.getBounds(id);
  assert.ok(box);
  const host = document.createElement("div");
  document.body.append(host);
  const [editing, setEditing] = createSignal(true);
  const dispose = render(
    () => (
      <Show when={editing()}>
        <TextEditor
          editor={editor}
          target={{ id, field: "label" }}
          onDone={() => setEditing(false)}
        />
      </Show>
    ),
    host,
  );
  const textarea = host.querySelector("textarea");
  assert.ok(textarea);
  assert.equal(textarea.value, "Line 1\nLine 2\nLine 3");
  assert.ok(
    textarea.classList.contains("nodetto-text-editor-multiline"),
    "shape.geo editor should be multiline",
  );
  assert.equal(textarea.getAttribute("wrap"), "soft");
  assert.equal(Number.parseFloat(textarea.style.height), box.height);
  // Shift+Enter keeps the editor open for inserting a newline.
  textarea.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      shiftKey: true,
      bubbles: true,
    }),
  );
  await Promise.resolve();
  assert.ok(host.querySelector("textarea"), "Shift+Enter must not close");
  // Enter commits and preserves newlines.
  textarea.value = "Line 1\nLine 2\nLine 3\nLine 4";
  textarea.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  assert.equal(editor.getText(id), "Line 1\nLine 2\nLine 3\nLine 4");
  await Promise.resolve();
  assert.equal(host.querySelector("textarea"), null);
  dispose();
  host.remove();
  console.log("ok shape.geo multiline");
}

{
  const editor = new Editor();
  const id = editor.createElement("frame", {
    semantic: { name: "Review\nApproval\nDispatch" },
    visual: { x: 40, y: 50, width: 180, height: 100 },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const [editing, setEditing] = createSignal(true);
  const dispose = render(
    () => (
      <Show when={editing()}>
        <TextEditor
          editor={editor}
          target={{ id, field: "name" }}
          onDone={() => setEditing(false)}
        />
      </Show>
    ),
    host,
  );
  const textarea = host.querySelector("textarea");
  assert.ok(textarea);
  assert.equal(textarea.value, "Review\nApproval\nDispatch");
  assert.ok(textarea.classList.contains("nodetto-text-editor-multiline"));
  assert.ok(
    Number.parseFloat(textarea.style.height) > 40,
    `expected multi-line height > 40, got ${textarea.style.height}`,
  );
  assert.equal(textarea.style.paddingTop, "6px");
  textarea.value = "Review\nFinal\nDispatch";
  textarea.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  assert.equal(editor.getText(id), "Review\nFinal\nDispatch");
  await Promise.resolve();
  dispose();
  host.remove();
  console.log("ok generic multiline label");
}
