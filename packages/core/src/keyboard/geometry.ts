// Keyboard geometry: every layout's keys and mirrored ghosts in millimetres
// relative to the layout origin. Exports, lint and the renderer all read it.
// See design-docs/specs/design-keyboard-layout.md, section 4.1.

import {
  KEYBOARD_PAGE_SCALE,
  type Element,
  type ElementId,
  type KeyboardKeyRole,
  type KeyboardLayoutSemantic,
  type PageId,
} from "@nodetto/ir";
import {
  byIndex,
  keyCenter,
  keyPageSize,
  keySemantic,
  keyboardFrame,
  keysByLayout,
  layoutExtent,
  normalizeDegrees,
  type KeyboardFrame,
} from "./frame.ts";

export type KeyboardSide = "source" | "mirror";

export interface KeyboardKeyGeometry {
  /** Element id of a stored key; absent for a ghost. */
  readonly id?: ElementId;
  /** For a ghost: the id of the source key it mirrors. */
  readonly sourceId?: ElementId;
  readonly label: string;
  /** Key centre in millimetres from the layout origin (x right, y down). */
  readonly centerMm: readonly [number, number];
  /** Clockwise degrees about the key centre, in (-180, 180]. */
  readonly rotation: number;
  readonly widthU: number;
  readonly heightU: number;
  readonly row?: number;
  readonly column?: number;
  readonly role?: KeyboardKeyRole;
  readonly side: KeyboardSide;
}

export interface KeyboardLayoutGeometry {
  readonly layoutId: ElementId;
  readonly semantic: KeyboardLayoutSemantic;
  /** Layout origin in page units. */
  readonly origin: { readonly x: number; readonly y: number };
  /** Layout box size in millimetres (origin to the farthest key edge). */
  readonly widthMm: number;
  readonly heightMm: number;
  readonly keys: readonly KeyboardKeyGeometry[];
  readonly ghosts: readonly KeyboardKeyGeometry[];
}

/** Anything that lists elements: a Document or a filtered element list. */
export interface KeyboardSource {
  readonly elements: readonly Element[];
}

function compareOptional(left?: number, right?: number): number {
  if (left === right) return 0;
  if (left === undefined) return 1;
  if (right === undefined) return -1;
  return left - right;
}

/**
 * Fixed key order: matrix row, matrix column (keys without one last), then
 * centre y, centre x and id.
 */
export function compareKeyGeometry(
  left: KeyboardKeyGeometry,
  right: KeyboardKeyGeometry,
): number {
  return (
    compareOptional(left.row, right.row) ||
    compareOptional(left.column, right.column) ||
    left.centerMm[1] - right.centerMm[1] ||
    left.centerMm[0] - right.centerMm[0] ||
    ((left.id ?? "") < (right.id ?? "")
      ? -1
      : (left.id ?? "") > (right.id ?? "")
        ? 1
        : 0)
  );
}

export function keyGeometry(
  key: Element,
  frame: KeyboardFrame,
): KeyboardKeyGeometry {
  const semantic = keySemantic(key);
  const size = keyPageSize(semantic, frame);
  const center = keyCenter({ ...key, visual: { ...key.visual, ...size } });
  return {
    id: key.id,
    label: semantic.label,
    centerMm: [
      (center.x - frame.origin.x) / KEYBOARD_PAGE_SCALE,
      (center.y - frame.origin.y) / KEYBOARD_PAGE_SCALE,
    ],
    rotation: normalizeDegrees(key.visual.rotation ?? 0),
    widthU: semantic.width,
    heightU: semantic.height,
    ...(semantic.row === undefined ? {} : { row: semantic.row }),
    ...(semantic.column === undefined ? {} : { column: semantic.column }),
    ...(semantic.role === undefined ? {} : { role: semantic.role }),
    side: "source",
  };
}

/**
 * Ghosts of `keys` for a layout `widthMm` wide with mirror gap `gapMm`:
 * mirrored about `axis = W + g / 2`, rotation negated, row kept and column
 * reversed so the right half's matrix reads from its inner edge.
 */
export function mirrorKeys(
  keys: readonly KeyboardKeyGeometry[],
  widthMm: number,
  gapMm: number,
): KeyboardKeyGeometry[] {
  const axis = widthMm + gapMm / 2;
  let maxColumn: number | undefined;
  for (const key of keys)
    if (key.column !== undefined)
      maxColumn = Math.max(maxColumn ?? 0, key.column);
  return keys.map((key) => {
    const { id, ...rest } = key;
    const column =
      key.column === undefined || maxColumn === undefined
        ? undefined
        : maxColumn - key.column;
    const { column: _dropped, ...withoutColumn } = rest;
    return {
      ...withoutColumn,
      ...(id === undefined ? {} : { sourceId: id }),
      centerMm: [2 * axis - key.centerMm[0], key.centerMm[1]] as const,
      rotation: normalizeDegrees(-key.rotation),
      ...(column === undefined ? {} : { column }),
      side: "mirror" as const,
    };
  });
}

export function layoutGeometry(
  layout: Element,
  keys: readonly Element[],
): KeyboardLayoutGeometry {
  const frame = keyboardFrame(layout);
  const extent = layoutExtent(frame, keys);
  const widthMm = extent.width / KEYBOARD_PAGE_SCALE;
  const heightMm = extent.height / KEYBOARD_PAGE_SCALE;
  const keyGeometries = keys
    .map((key) => keyGeometry(key, frame))
    .sort(compareKeyGeometry);
  return {
    layoutId: layout.id,
    semantic: frame.semantic,
    origin: frame.origin,
    widthMm,
    heightMm,
    keys: keyGeometries,
    ghosts:
      frame.semantic.mirror === "linked"
        ? mirrorKeys(keyGeometries, widthMm, frame.semantic.mirrorGap)
        : [],
  };
}

/** Every layout on `pageId` in z-order with its keys and ghosts. */
export function keyboardGeometry(
  document: KeyboardSource,
  pageId: PageId,
): readonly KeyboardLayoutGeometry[] {
  const elements = document.elements.filter(
    (element) => element.page === pageId,
  );
  const keys = keysByLayout(elements);
  return elements
    .filter((element) => element.type === "keyboard.layout")
    .sort(byIndex)
    .map((layout) => layoutGeometry(layout, keys.get(layout.id) ?? []));
}

/** The pages of a document that carry at least one keyboard layout. */
export function keyboardPageIds(document: {
  readonly pages: readonly { readonly id: PageId; readonly kind: string }[];
  readonly elements: readonly Element[];
}): readonly PageId[] {
  const withLayouts = new Set(
    document.elements
      .filter((element) => element.type === "keyboard.layout")
      .map((element) => element.page),
  );
  return document.pages
    .filter((page) => page.kind === "keyboard" || withLayouts.has(page.id))
    .map((page) => page.id);
}
