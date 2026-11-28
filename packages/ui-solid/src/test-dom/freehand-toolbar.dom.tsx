import assert from "node:assert/strict";
import { Editor } from "@nodetto/core";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { Toolbar } from "../Toolbar.tsx";
import { PageList } from "../PageList.tsx";
import { Tool, type ToolKind } from "../tools.ts";
import { WORKSPACES } from "../workspaces.ts";

const editor = new Editor();
const context = {
  editor,
  viewport: { width: 800, height: 600 },
  requestEdit: () => {},
  exportSvg: () => {},
};
const [tool, setTool] = createSignal<ToolKind>(Tool.Select);
const host = document.createElement("div");
document.body.append(host);
const button = (label: string) => {
  const element = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  );
  assert.ok(element, label);
  return element;
};
const item = (label: string) => {
  const element = Array.from(
    host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ).find((entry) => entry.textContent?.trim() === label);
  assert.ok(element, label);
  return element;
};
for (const workspace of WORKSPACES.filter((entry) => entry.id !== "cad3d")) {
  setTool(Tool.Select);
  const dispose = render(
    () => (
      <Toolbar
        editor={editor}
        context={context}
        workspace={workspace.id}
        tool={tool()}
        onToolChange={setTool}
      />
    ),
    host,
  );
  const trigger = button("Freehand tools");
  trigger.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    }),
  );
  item("Pen").click();
  assert.equal(tool(), Tool.Freehand);
  assert.ok(host.querySelector(".nodetto-freehand-toolbar"));
  trigger.click();
  item("Freehand write").click();
  assert.equal(tool(), Tool.FreehandBox);
  dispose();
}
setTool(Tool.Select);
let dispose = render(
  () => (
    <Toolbar
      editor={editor}
      context={context}
      workspace="cad3d"
      tool={tool()}
      onToolChange={setTool}
    />
  ),
  host,
);
assert.equal(host.querySelector('button[aria-label="Freehand tools"]'), null);
dispose();
dispose = render(
  () => (
    <Toolbar
      editor={editor}
      context={context}
      workspace="freehand"
      tool={tool()}
      onToolChange={setTool}
    />
  ),
  host,
);
assert.ok(host.querySelector(".nodetto-freehand-toolbar"));
editor.setReadOnly(true);
button("Freehand tools").click();
assert.equal(item("Pen").disabled, true);
button("Freehand tools").click();
button("Actions").click();
assert.equal(item("New freehand page").disabled, true);
editor.setReadOnly(false);
item("New freehand page").click();
assert.equal(
  editor.store.listPages().filter((page) => page.kind === "freehand").length,
  1,
);
dispose();
dispose = render(
  () => <PageList editor={editor} open={true} onOpenChange={() => {}} />,
  host,
);
host
  .querySelector<HTMLButtonElement>(".nodetto-page-list-add-freehand")
  ?.click();
assert.equal(
  editor.store.listPages().filter((page) => page.kind === "freehand").length,
  2,
);
editor.setReadOnly(true);
assert.equal(host.querySelector(".nodetto-page-list-add"), null);
assert.equal(host.querySelector(".nodetto-page-list-add-freehand"), null);
dispose();
host.remove();
console.log("ok freehand-toolbar");
