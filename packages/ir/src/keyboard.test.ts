import { describe, expect, test } from "bun:test";
import { getElementTypeDefinition } from "./registry.ts";
import { PAGE_KINDS, PAGE_MODES, pageModeOf } from "./types.ts";
import { KEYBOARD_PAGE_SCALE, KEYBOARD_SWITCH_PITCH } from "./index.ts";

const layout = {
  name: "Left",
  switch: "choc-v1",
  pitchX: 18,
  pitchY: 17,
  grid: 0.25,
  mirror: "linked",
  mirrorGap: 40,
};
const key = {
  layout: "layout",
  label: "Q",
  width: 1,
  height: 1,
  row: 0,
  column: 2,
  role: "thumb",
};

function issues(type: string, semantic: unknown): readonly string[] {
  return (
    getElementTypeDefinition(type)?.validateSemantic(semantic, "semantic") ?? []
  ).map((issue) => `${issue.path}:${issue.code}`);
}

describe("keyboard IR", () => {
  test("registers the page kind and dedicated mode", () => {
    expect(PAGE_KINDS).toContain("keyboard");
    expect(PAGE_MODES).toContain("keyboard");
    expect(pageModeOf({ kind: "keyboard", mode: "flow" })).toBe("keyboard");
    expect(KEYBOARD_PAGE_SCALE).toBe(10);
    expect(KEYBOARD_SWITCH_PITCH["choc-v1"]).toEqual({ x: 18, y: 17 });
    expect(KEYBOARD_SWITCH_PITCH.mx).toEqual({ x: 19.05, y: 19.05 });
  });

  test("accepts valid layouts and keys", () => {
    expect(issues("keyboard.layout", layout)).toEqual([]);
    expect(issues("keyboard.key", key)).toEqual([]);
    expect(
      issues("keyboard.key", { layout: "l", label: "", width: 1.5, height: 1 }),
    ).toEqual([]);
  });

  test("rejects structural errors", () => {
    expect(
      issues("keyboard.layout", {
        ...layout,
        switch: "alps",
        pitchX: 0,
        pitchY: -1,
        grid: 1.5,
        mirror: "auto",
        mirrorGap: -1,
      }),
    ).toEqual([
      "semantic.switch:value.enum",
      "semantic.pitchX:value.positive",
      "semantic.pitchY:value.positive",
      "semantic.grid:value.range",
      "semantic.mirror:value.enum",
      "semantic.mirrorGap:value.min",
    ]);
    expect(issues("keyboard.layout", { ...layout, grid: 0 })).toEqual([
      "semantic.grid:value.range",
    ]);
    expect(
      issues("keyboard.key", {
        ...key,
        layout: "",
        width: 0,
        height: Number.NaN,
        row: 1.5,
        column: -1,
        role: "home",
      }),
    ).toEqual([
      "semantic.layout:value.empty",
      "semantic.width:value.positive",
      "semantic.height:type.number",
      "semantic.row:value.integer",
      "semantic.column:value.min",
      "semantic.role:value.enum",
    ]);
  });

  test("declares key order and a cascading layout reference", () => {
    const layoutDefinition = getElementTypeDefinition("keyboard.layout");
    const keyDefinition = getElementTypeDefinition("keyboard.key");
    expect(layoutDefinition?.keyOrder.keys).toEqual([
      "name",
      "switch",
      "pitchX",
      "pitchY",
      "grid",
      "mirror",
      "mirrorGap",
    ]);
    expect(keyDefinition?.keyOrder.keys).toEqual([
      "layout",
      "label",
      "width",
      "height",
      "row",
      "column",
      "role",
    ]);
    expect(keyDefinition?.onReferenceDeleted).toBe("cascade");
    expect(keyDefinition?.references(key)).toEqual([
      { field: "layout", id: "layout" },
    ]);
    expect(layoutDefinition?.category).toBe("node");
    expect(keyDefinition?.category).toBe("node");
  });
});
