import { expect, test } from "bun:test";
import { Editor, createKeyboardGrid } from "@nodetto/core";
import { EXPORT_FORMAT_GROUPS } from "./ExportDialog.tsx";
import { KEYBOARD_EXPORTS, keyboardExportFile } from "./keyboard-export.ts";
import { KEYBOARD_SHAPES, workspaceShapes } from "./shape-palette.ts";
import { workspaceById } from "./workspaces.ts";

function keyboardEditor(): Editor {
  const editor = new Editor({
    document: {
      schemaVersion: 1,
      id: "doc",
      title: "Doc",
      pages: [{ id: "kb", name: "Split / v1", kind: "keyboard" }],
      elements: [],
    },
  });
  editor.apply(
    createKeyboardGrid(editor.getSnapshot(), {
      pageId: "kb",
      columns: 2,
      rows: 1,
      mirror: "linked",
    }),
  );
  return editor;
}

test("the Keyboard export tab offers KLE and positions files", () => {
  expect(
    EXPORT_FORMAT_GROUPS.some((group) => group.ids.includes("keyboard")),
  ).toBe(true);
  expect(KEYBOARD_EXPORTS.map((item) => item.kind)).toEqual([
    "kle",
    "csv",
    "json",
  ]);
  const editor = keyboardEditor();
  const page = { id: "kb", name: "Split / v1" };
  const kle = keyboardExportFile(editor.getSnapshot(), page, "kle");
  expect(kle.name).toBe("Split - v1.kle.json");
  expect(JSON.parse(kle.text)).toHaveLength(1);
  const csv = keyboardExportFile(editor.getSnapshot(), page, "csv");
  expect(csv.name).toBe("Split - v1-positions.csv");
  expect(csv.text.trim().split("\n")).toHaveLength(5);
  const json = keyboardExportFile(editor.getSnapshot(), page, "json");
  expect(JSON.parse(json.text).switches).toHaveLength(4);
});

test("the Keyboard workspace lists the keyboard tools", () => {
  const workspace = workspaceById("keyboard");
  expect(workspace.label).toBe("Keyboard");
  expect(workspace.tools.map((tool) => tool.label)).toEqual([
    "Layout (6x3 + 3)",
    "Key 1u",
    "Key 1.5u",
    "Thumb key",
  ]);
  expect(workspaceShapes("keyboard").map((item) => item.tool)).toEqual(
    KEYBOARD_SHAPES.map((item) => item.tool),
  );
});
