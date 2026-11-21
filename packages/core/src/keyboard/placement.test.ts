import { describe, expect, test } from "bun:test";
import type { Element, KeyboardKeySemantic, Page } from "@nodetto/ir";
import { Editor } from "../editor.ts";
import { counterIds, document, seededRng } from "../test-helpers.ts";
import { snapKeyboardDragDelta } from "./snap.ts";
import { creationFor, KEYBOARD_TOOLS, Tool } from "../tools.ts";

const page: Page = { id: "kb", name: "Keyboard", kind: "keyboard" };

function editor(): Editor {
  return new Editor({
    document: document([], [page]),
    idSource: counterIds("kb"),
    rng: seededRng(5),
  });
}

describe("keyboard tools", () => {
  test("every keyboard tool creates a keyboard element", () => {
    for (const tool of KEYBOARD_TOOLS)
      expect(creationFor(tool)?.type.startsWith("keyboard.")).toBe(true);
  });

  test("the layout tool drops a 6x3 + 3 grid with a linked mirror", () => {
    const target = editor();
    const id = target.createKeyboardElement(
      "keyboard.layout",
      { x: 100.4, y: 50 },
      {
        ...(creationFor(Tool.KeyboardLayout)?.semantic as object),
      },
    );
    expect(id).toBe("layout");
    const keys = target.store
      .listElements()
      .filter((element) => element.type === "keyboard.key");
    expect(keys).toHaveLength(21);
    expect(target.store.get("layout")?.visual).toMatchObject({ x: 100, y: 50 });
  });

  test("a key tool joins the nearest layout, snapped to its grid", () => {
    const target = editor();
    target.createKeyboardElement(
      "keyboard.layout",
      { x: 0, y: 0 },
      {
        columns: 2,
        rows: 1,
        thumbKeys: 0,
      },
    );
    const id = target.createKeyboardElement(
      "keyboard.key",
      { x: 500, y: 100 },
      {
        width: 1.5,
      },
    ) as string;
    const key = target.store.get(id) as Element;
    expect((key.semantic as KeyboardKeySemantic).layout).toBe("layout");
    // Centre (500, 100) minus half of 270 x 170, snapped to 45 x 42.5 steps.
    expect(key.visual).toMatchObject({ x: 360, y: 0, width: 270, height: 170 });
    const thumb = target.createKeyboardElement(
      "keyboard.key",
      { x: 90, y: 300 },
      {
        role: "thumb",
      },
    ) as string;
    expect(target.store.get(thumb)?.semantic).toMatchObject({ role: "thumb" });
  });

  test("a key tool on an empty page creates a layout for it", () => {
    const target = editor();
    const id = target.createKeyboardElement("keyboard.key", {
      x: 90,
      y: 85,
    }) as string;
    const layouts = target.store
      .listElements()
      .filter((element) => element.type === "keyboard.layout");
    expect(layouts).toHaveLength(1);
    expect(target.store.listElements()).toHaveLength(2);
    expect((target.store.get(id)?.semantic as KeyboardKeySemantic).layout).toBe(
      layouts[0]?.id,
    );
  });

  test("drag snapping works from gesture origins and skips layout drags", () => {
    const target = editor();
    target.createKeyboardElement(
      "keyboard.layout",
      { x: 0, y: 0 },
      {
        columns: 2,
        rows: 1,
        thumbKeys: 0,
      },
    );
    const origins = new Map([["layout-r0c1", { x: 180, y: 0 }]]);
    expect(
      snapKeyboardDragDelta(target.store, origins, { x: 30, y: 30 }),
    ).toEqual({ x: 45, y: 42.5 });
    expect(
      snapKeyboardDragDelta(
        target.store,
        new Map([...origins, ["layout", { x: 0, y: 0 }]]),
        { x: 30, y: 30 },
      ),
    ).toBeNull();
  });
});
