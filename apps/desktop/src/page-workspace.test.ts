import { describe, expect, test } from "bun:test";
import { Editor } from "@nodetto/core";
import {
  cadCreationAllowed,
  dedicatedPageKindFor,
  dedicatedWorkspaceFor,
  workspaceForPage,
} from "./page-workspace.ts";
import { selectWorkspacePage } from "./shell/workspace.ts";

describe("dedicated page workspaces", () => {
  test("maps dedicated page kinds to their workspaces", () => {
    expect(dedicatedWorkspaceFor("breadboard")).toBe("breadboard");
    expect(dedicatedWorkspaceFor("bpmn")).toBe("bpmn");
    expect(dedicatedWorkspaceFor("pcb")).toBe("pcb");
    expect(dedicatedWorkspaceFor("cad3d")).toBe("cad3d");
    expect(dedicatedWorkspaceFor("freeform")).toBeUndefined();
  });

  test("maps dedicated workspaces back to page kinds", () => {
    expect(dedicatedPageKindFor("breadboard")).toBe("breadboard");
    expect(dedicatedPageKindFor("bpmn")).toBe("bpmn");
    expect(dedicatedPageKindFor("pcb")).toBe("pcb");
    expect(dedicatedPageKindFor("cad3d")).toBe("cad3d");
    expect(dedicatedPageKindFor("flow")).toBeUndefined();
  });

  test("opens, leaves and reopens the dedicated CAD page", () => {
    const editor = new Editor();
    const first = editor.currentPageId;
    selectWorkspacePage(editor, "cad3d");
    const cad = editor.currentPageId;
    expect(cad).not.toBe(first);
    expect(editor.store.getPage(cad)).toMatchObject({
      kind: "cad3d",
      name: "3D CAD",
    });
    expect(workspaceForPage(editor.store.getPage(cad), "flow")).toBe("cad3d");
    selectWorkspacePage(editor, "flow");
    expect(editor.currentPageId).toBe(first);
    expect(editor.store.getPage(cad)?.mode).toBeUndefined();
    selectWorkspacePage(editor, "cad3d");
    expect(editor.currentPageId).toBe(cad);
    expect(editor.store.listPages()).toHaveLength(2);
  });

  test("allows local CAD creation and keeps existing CAD pages visible in cloud documents", () => {
    expect(cadCreationAllowed(true)).toBe(false);
    expect(cadCreationAllowed(false)).toBe(true);
    expect(workspaceForPage({ kind: "cad3d" }, "flow")).toBe("cad3d");
    expect(workspaceForPage({ kind: "freeform" }, "cad3d")).toBe("flow");
    expect(workspaceForPage({ kind: "erd", mode: "cad3d" }, "flow")).toBe(
      "erd",
    );
  });
});

describe("per-page modes", () => {
  test("a page opens in its dedicated, chosen, notation or default mode", () => {
    expect(workspaceForPage({ kind: "bpmn", mode: "erd" }, "flow")).toBe(
      "bpmn",
    );
    expect(
      workspaceForPage({ kind: "freeform", mode: "usecase" }, "flow"),
    ).toBe("usecase");
    expect(workspaceForPage({ kind: "sequence" }, "flow")).toBe("sequence");
    expect(workspaceForPage({ kind: "freeform" }, "web")).toBe("web");
    expect(workspaceForPage(undefined, "app")).toBe("app");
  });

  test("choosing a mode stores it on the page, outside the undo history", () => {
    const editor = new Editor();
    const first = editor.currentPageId;
    selectWorkspacePage(editor, "erd");
    expect(editor.store.getPage(first)?.mode).toBe("erd");
    expect(editor.canUndo()).toBe(false);
    const second = editor.createPage({ name: "Actors" });
    selectWorkspacePage(editor, "usecase");
    editor.setCurrentPage(first);
    expect(workspaceForPage(editor.store.getPage(first), "flow")).toBe("erd");
    expect(workspaceForPage(editor.store.getPage(second), "flow")).toBe(
      "usecase",
    );
    selectWorkspacePage(editor, "pcb");
    const pcb = editor.store.getPage(editor.currentPageId);
    expect(pcb?.kind).toBe("pcb");
    expect(pcb?.mode).toBeUndefined();
    selectWorkspacePage(editor, "class");
    expect(editor.currentPageId).toBe(first);
    expect(editor.store.getPage(first)?.mode).toBe("class");
  });
});

test("freehand mode preserves non-CAD pages and restores dedicated workspaces", () => {
  for (const kind of ["pcb", "bpmn", "breadboard", "freeform"] as const) {
    const editor = new Editor();
    const id = editor.createPage({ kind, name: "Example" });
    selectWorkspacePage(editor, "freehand");
    expect(editor.currentPageId).toBe(id);
    expect(editor.store.getPage(id)?.mode).toBe("freehand");
    if (kind !== "freeform") {
      selectWorkspacePage(editor, kind);
      expect(editor.currentPageId).toBe(id);
      expect(editor.store.getPage(id)?.mode).toBeUndefined();
    }
  }
});

test("freehand mode leaves CAD for an existing freehand page", () => {
  const editor = new Editor();
  const freehand = editor.createPage({ kind: "freehand", name: "Ink" });
  selectWorkspacePage(editor, "cad3d");
  selectWorkspacePage(editor, "freehand");
  expect(editor.currentPageId).toBe(freehand);
  expect(editor.store.getPage(freehand)?.mode).toBe("freehand");
});

test("freehand mode leaves CAD for an existing general page when no freehand page exists", () => {
  const editor = new Editor();
  const general = editor.currentPageId;
  selectWorkspacePage(editor, "cad3d");
  selectWorkspacePage(editor, "freehand");
  expect(editor.currentPageId).toBe(general);
  expect(editor.store.getPage(general)?.mode).toBe("freehand");
});
