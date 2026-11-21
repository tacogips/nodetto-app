// Placing keyboard tools on a page: a layout tool drops a whole grid; a key
// tool adds a key to the layout under (or nearest to) the click, snapped to
// that layout's grid, creating a layout first when the page has none.

import type {
  Document,
  Element,
  KeyboardKeyRole,
  KeyboardKeySemantic,
  PageId,
} from "@nodetto/ir";
import type { Command } from "../commands.ts";
import type { Vec } from "../geometry.ts";
import { byIndex, keyPageSize, keyboardFrame } from "./frame.ts";
import {
  KeyboardElementFactory,
  createKeyboardGrid,
  type KeyboardSnapshot,
} from "./operations.ts";
import { snapKeyboardKeyPosition } from "./snap.ts";

export interface KeyboardPlacement {
  readonly commands: Command[];
  /** The element to select afterwards. */
  readonly selectId: string;
}

function distanceToBox(layout: Element, point: Vec): number {
  const x = layout.visual.x ?? 0;
  const y = layout.visual.y ?? 0;
  const dx = Math.max(
    x - point.x,
    0,
    point.x - (x + (layout.visual.width ?? 0)),
  );
  const dy = Math.max(
    y - point.y,
    0,
    point.y - (y + (layout.visual.height ?? 0)),
  );
  return Math.hypot(dx, dy);
}

/** The layout a click at `point` belongs to: inside, else the nearest. */
export function keyboardLayoutAt(
  document: KeyboardSnapshot,
  pageId: PageId,
  point: Vec,
): Element | undefined {
  return document.elements
    .filter(
      (element) =>
        element.page === pageId && element.type === "keyboard.layout",
    )
    .sort(
      (left, right) =>
        distanceToBox(left, point) - distanceToBox(right, point) ||
        byIndex(right, left),
    )[0];
}

export function placeKeyboardLayout(
  document: Pick<Document, "elements">,
  pageId: PageId,
  at: Vec,
  options: {
    readonly columns?: number;
    readonly rows?: number;
    readonly thumbKeys?: number;
  } = {},
): KeyboardPlacement {
  const commands = createKeyboardGrid(document, {
    pageId,
    columns: options.columns ?? 6,
    rows: options.rows ?? 3,
    thumbKeys: options.thumbKeys ?? 3,
    mirror: "linked",
    origin: { x: Math.round(at.x), y: Math.round(at.y) },
  });
  const first = commands[0];
  return {
    commands,
    selectId: first?.type === "createElement" ? first.element.id : "",
  };
}

export function placeKeyboardKey(
  document: Pick<Document, "elements">,
  pageId: PageId,
  at: Vec,
  options: { readonly width?: number; readonly role?: KeyboardKeyRole } = {},
): KeyboardPlacement {
  let layout = keyboardLayoutAt(document, pageId, at);
  const commands: Command[] = [];
  let snapshot: KeyboardSnapshot = document;
  if (!layout) {
    const grid = createKeyboardGrid(document, {
      pageId,
      columns: 1,
      rows: 1,
      origin: { x: Math.round(at.x), y: Math.round(at.y) },
    });
    const created = grid[0];
    if (created?.type !== "createElement")
      return { commands: [], selectId: "" };
    layout = created.element;
    // Keep the new layout, drop its generated 1x1 key: the tool adds its own.
    commands.push(created);
    snapshot = { elements: [...document.elements, created.element] };
  }
  const frame = keyboardFrame(layout);
  const factory = new KeyboardElementFactory(snapshot, pageId);
  const semantic: KeyboardKeySemantic = {
    layout: layout.id,
    label: "",
    width: options.width ?? 1,
    height: 1,
    ...(options.role === undefined ? {} : { role: options.role }),
  };
  const size = keyPageSize(semantic, frame);
  const draft: Element = {
    id: "",
    page: pageId,
    type: "keyboard.key",
    index: "",
    semantic,
    visual: { width: size.width, height: size.height },
  };
  const position = snapKeyboardKeyPosition(frame, draft, {
    x: at.x - size.width / 2,
    y: at.y - size.height / 2,
  });
  const key = factory.element(`${layout.id}-key`, "keyboard.key", semantic, {
    ...position,
    ...size,
  });
  commands.push({ type: "createElement", element: key });
  return { commands, selectId: key.id };
}
