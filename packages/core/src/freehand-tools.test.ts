import { describe, expect, test } from "bun:test";
import {
  findShape,
  searchShapes,
  SHAPE_CATEGORIES,
} from "./shape-catalogue.ts";
import {
  creationFor,
  FREEHAND_TOOLS,
  isFreehandTool,
  Tool,
  TOOLS,
} from "./tools.ts";

describe("freehand tools", () => {
  test("exposes the specified tool IDs and direct ink tools", () => {
    expect(Tool.Freehand).toBe("draw.freehand");
    expect(Tool.FreehandMarker).toBe("draw.freehand:marker");
    expect(Tool.FreehandHighlighter).toBe("draw.freehand:highlighter");
    expect(Tool.FreehandEraser).toBe("draw.eraser");
    expect(Tool.FreehandBox).toBe("draw.sketch");
    expect(FREEHAND_TOOLS).toEqual([
      Tool.Freehand,
      Tool.FreehandMarker,
      Tool.FreehandHighlighter,
      Tool.FreehandEraser,
    ]);
    for (const tool of [...FREEHAND_TOOLS, Tool.FreehandBox]) {
      expect(TOOLS).toContain(tool);
    }
    for (const tool of FREEHAND_TOOLS) expect(isFreehandTool(tool)).toBe(true);
    for (const tool of [Tool.FreehandBox, Tool.Select, Tool.Rectangle]) {
      expect(isFreehandTool(tool)).toBe(false);
    }
  });

  test("creates sketch boxes while direct ink tools do not create shapes", () => {
    expect(creationFor(Tool.FreehandBox)).toEqual({ type: "draw.sketch" });
    for (const tool of FREEHAND_TOOLS) expect(creationFor(tool)).toBeNull();
  });

  test("catalogues and finds Freehand write", () => {
    const entry = {
      id: Tool.FreehandBox,
      label: "Freehand write",
      category: "freehand" as const,
      connector: false,
      type: "draw.sketch",
    };
    expect(SHAPE_CATEGORIES).toContainEqual({
      id: "freehand",
      label: "Freehand",
    });
    expect(findShape("draw.sketch")).toEqual(entry);
    expect(searchShapes({ category: "freehand" })).toEqual([entry]);
    for (const query of ["freehand", "sketch", "draw.sketch"]) {
      expect(searchShapes({ query })).toContainEqual(entry);
    }
  });
});
