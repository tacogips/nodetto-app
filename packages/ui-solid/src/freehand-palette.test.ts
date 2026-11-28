import { expect, test } from "bun:test";
import {
  FREEHAND_SHAPES,
  shapePaletteGroups,
  workspaceShapes,
} from "./shape-palette.ts";
import { searchPaletteShapes } from "./shape-search.ts";
import { WORKSPACES } from "./workspaces.ts";
import { newPageOptionsFor } from "./page-kind-ui.ts";
import { Tool } from "./tools.ts";

test("freehand palette and search cover every non-CAD workspace without duplicates", () => {
  expect(WORKSPACES.filter(({ id }) => id !== "cad3d")).toHaveLength(15);
  for (const { id } of WORKSPACES) {
    const tools = shapePaletteGroups(id).flatMap(({ items }) =>
      items.map(({ tool }) => tool),
    );
    expect(new Set(tools).size).toBe(tools.length);
    for (const item of FREEHAND_SHAPES) {
      expect(tools.includes(item.tool)).toBe(id !== "cad3d");
      expect(
        searchPaletteShapes(item.label, id).some(
          ({ tool }) => tool === item.tool,
        ),
      ).toBe(id !== "cad3d");
    }
    expect(
      searchPaletteShapes("sketch", id).some(
        ({ tool }) => tool === Tool.FreehandBox,
      ),
    ).toBe(id !== "cad3d");
  }
  expect(shapePaletteGroups("freehand")[0]?.label).toBe("Freehand");
  expect(workspaceShapes("freehand").map(({ tool }) => tool)).toContain(
    Tool.FreehandBox,
  );
});

test("new pages retain the freehand kind and increment its count", () => {
  expect(
    newPageOptionsFor(
      { kind: "freehand" },
      [{ kind: "freehand" }, { kind: "freeform" }],
      true,
    ),
  ).toEqual({ kind: "freehand", name: "Freehand 2" });
});
