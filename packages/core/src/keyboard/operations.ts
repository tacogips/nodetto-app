// Keyboard editing operations: pure functions from a document snapshot to
// editor commands, shared by the desktop and the CLI. Key sizes and layout
// boxes are left to the planner, so every result goes through Editor.apply.
// See design-docs/specs/design-keyboard-layout.md, section 4.4.

import {
  KEYBOARD_PAGE_SCALE,
  type Document,
  type Element,
  type ElementId,
  type KeyboardKeySemantic,
  type KeyboardLayoutSemantic,
  type KeyboardMirrorMode,
  type KeyboardSwitch,
  type PageId,
} from "@nodetto/ir";
import type { Command } from "../commands.ts";
import { keyAfter } from "../fractional.ts";
import { rotatePoint, type Vec } from "../geometry.ts";
import {
  byIndex,
  defaultKeyboardLayoutSemantic,
  keyCenter,
  keyPageSize,
  keySemantic,
  keyboardFrame,
  normalizeDegrees,
  roundPage,
  type KeyboardFrame,
} from "./frame.ts";
import { layoutGeometry } from "./geometry.ts";

export interface KeyboardSnapshot {
  readonly elements: readonly Element[];
}

/** Deterministic, collision-free ids and z-order keys for new elements. */
export class KeyboardElementFactory {
  private readonly taken: Set<string>;
  private last: string | null;

  constructor(
    document: KeyboardSnapshot,
    private readonly pageId: PageId,
  ) {
    this.taken = new Set(document.elements.map((element) => element.id));
    const indices = document.elements
      .filter((element) => element.page === pageId)
      .map((element) => element.index)
      .sort();
    this.last = indices.at(-1) ?? null;
  }

  id(base: string): string {
    let candidate = base;
    for (let suffix = 2; this.taken.has(candidate); suffix += 1)
      candidate = `${base}-${suffix}`;
    this.taken.add(candidate);
    return candidate;
  }

  index(): string {
    this.last = keyAfter(this.last, () => 0);
    return this.last;
  }

  element(
    id: string,
    type: string,
    semantic: unknown,
    visual: Element["visual"],
  ): Element {
    return {
      id: this.id(id),
      page: this.pageId,
      type,
      index: this.index(),
      semantic,
      visual,
    };
  }
}

export interface CreateKeyboardGridOptions {
  readonly pageId: PageId;
  readonly columns: number;
  readonly rows: number;
  readonly thumbKeys?: number;
  readonly switch?: KeyboardSwitch;
  readonly mirror?: KeyboardMirrorMode;
  readonly mirrorGap?: number;
  /** Pitch in millimetres; defaults to the switch's standard pitch. */
  readonly pitchX?: number;
  readonly pitchY?: number;
  readonly name?: string;
  /** Layout origin in page units; default (0, 0). */
  readonly origin?: Vec;
  /** Base for generated ids; default "layout". */
  readonly idBase?: string;
}

function keyElement(
  factory: KeyboardElementFactory,
  frame: KeyboardFrame,
  id: string,
  semantic: KeyboardKeySemantic,
  unitPosition: Vec,
  rotation = 0,
): Element {
  const size = keyPageSize(semantic, frame);
  return factory.element(id, "keyboard.key", semantic, {
    x: roundPage(frame.origin.x + unitPosition.x * frame.unitX),
    y: roundPage(frame.origin.y + unitPosition.y * frame.unitY),
    width: size.width,
    height: size.height,
    ...(rotation === 0 ? {} : { rotation }),
  });
}

/**
 * A new layout with a `columns x rows` matrix plus an optional thumb row.
 * Thumb keys sit under the inner (rightmost) columns, shifted half a unit
 * inward and a quarter unit down, with matrix row `rows`.
 */
export function createKeyboardGrid(
  document: KeyboardSnapshot,
  options: CreateKeyboardGridOptions,
): Command[] {
  const columns = Math.max(1, Math.floor(options.columns));
  const rows = Math.max(1, Math.floor(options.rows));
  const thumbs = Math.min(
    columns,
    Math.max(0, Math.floor(options.thumbKeys ?? 0)),
  );
  const factory = new KeyboardElementFactory(document, options.pageId);
  const semantic = defaultKeyboardLayoutSemantic(options.switch, {
    name: options.name ?? "",
    mirror: options.mirror ?? "none",
    ...(options.mirrorGap === undefined
      ? {}
      : { mirrorGap: options.mirrorGap }),
    ...(options.pitchX === undefined ? {} : { pitchX: options.pitchX }),
    ...(options.pitchY === undefined ? {} : { pitchY: options.pitchY }),
  });
  const origin = options.origin ?? { x: 0, y: 0 };
  const layout = factory.element(
    options.idBase ?? "layout",
    "keyboard.layout",
    semantic,
    {
      x: origin.x,
      y: origin.y,
      width: roundPage(columns * semantic.pitchX * KEYBOARD_PAGE_SCALE),
      height: roundPage(rows * semantic.pitchY * KEYBOARD_PAGE_SCALE),
    },
  );
  const frame = keyboardFrame(layout);
  const commands: Command[] = [{ type: "createElement", element: layout }];
  for (let row = 0; row < rows; row += 1)
    for (let column = 0; column < columns; column += 1)
      commands.push({
        type: "createElement",
        element: keyElement(
          factory,
          frame,
          `${layout.id}-r${row}c${column}`,
          { layout: layout.id, label: "", width: 1, height: 1, row, column },
          { x: column, y: row },
        ),
      });
  for (let index = 0; index < thumbs; index += 1) {
    const column = columns - thumbs + index;
    commands.push({
      type: "createElement",
      element: keyElement(
        factory,
        frame,
        `${layout.id}-t${index}`,
        {
          layout: layout.id,
          label: "",
          width: 1,
          height: 1,
          row: rows,
          column,
          role: "thumb",
        },
        { x: column + 0.5, y: rows + 0.25 },
      ),
    });
  }
  return commands;
}

function requireLayout(
  document: KeyboardSnapshot,
  layoutId: ElementId,
): Element {
  const layout = document.elements.find((element) => element.id === layoutId);
  if (!layout || layout.type !== "keyboard.layout")
    throw new Error(`No keyboard layout with id ${layoutId}.`);
  return layout;
}

function keysOf(document: KeyboardSnapshot, layoutId: ElementId): Element[] {
  return document.elements
    .filter(
      (element) =>
        element.type === "keyboard.key" &&
        keySemantic(element).layout === layoutId,
    )
    .sort(byIndex);
}

function requireKeys(
  document: KeyboardSnapshot,
  keyIds: readonly ElementId[],
): Element[] {
  return keyIds.map((id) => {
    const key = document.elements.find((element) => element.id === id);
    if (!key || key.type !== "keyboard.key")
      throw new Error(`No keyboard key with id ${id}.`);
    return key;
  });
}

/**
 * Move every key of matrix column `column` by `offsetU` units in y. Thumb
 * keys are excluded unless `includeThumbs` is set: a column stagger shapes the
 * finger cluster, not the thumb row under it.
 */
export function staggerColumn(
  document: KeyboardSnapshot,
  layoutId: ElementId,
  column: number,
  offsetU: number,
  options: { readonly includeThumbs?: boolean } = {},
): Command[] {
  const frame = keyboardFrame(requireLayout(document, layoutId));
  return keysOf(document, layoutId)
    .filter((key) => {
      const semantic = keySemantic(key);
      return (
        semantic.column === column &&
        (options.includeThumbs === true || semantic.role !== "thumb")
      );
    })
    .map((key) => ({
      type: "updateVisual" as const,
      id: key.id,
      visual: { y: roundPage((key.visual.y ?? 0) + offsetU * frame.unitY) },
    }));
}

/** Change key width and/or height in units; the planner resizes the boxes. */
export function setKeyUnits(
  document: KeyboardSnapshot,
  keyIds: readonly ElementId[],
  units: { readonly width?: number; readonly height?: number },
): Command[] {
  for (const value of [units.width, units.height])
    if (value !== undefined && !(Number.isFinite(value) && value > 0))
      throw new Error("Key width and height must be greater than 0.");
  return requireKeys(document, keyIds).map((key) => ({
    type: "updateSemantic" as const,
    id: key.id,
    semantic: {
      ...keySemantic(key),
      ...(units.width === undefined ? {} : { width: units.width }),
      ...(units.height === undefined ? {} : { height: units.height }),
    },
  }));
}

/** Change key labels. */
export function setKeyLabels(
  document: KeyboardSnapshot,
  keyIds: readonly ElementId[],
  label: string,
): Command[] {
  return requireKeys(document, keyIds).map((key) => ({
    type: "updateSemantic" as const,
    id: key.id,
    semantic: { ...keySemantic(key), label },
  }));
}

/** Rotate keys clockwise about `pivot` (page units; default: selection centre). */
export function rotateKeys(
  document: KeyboardSnapshot,
  keyIds: readonly ElementId[],
  degrees: number,
  pivot?: Vec,
): Command[] {
  const keys = requireKeys(document, keyIds);
  if (!keys.length || degrees % 360 === 0) return [];
  const centers = keys.map(keyCenter);
  const center = pivot ?? {
    x:
      (Math.min(...centers.map((point) => point.x)) +
        Math.max(...centers.map((point) => point.x))) /
      2,
    y:
      (Math.min(...centers.map((point) => point.y)) +
        Math.max(...centers.map((point) => point.y))) /
      2,
  };
  return keys.map((key, index) => {
    const moved = rotatePoint(centers[index] as Vec, center, degrees);
    return {
      type: "updateVisual" as const,
      id: key.id,
      visual: {
        x: roundPage(moved.x - (key.visual.width ?? 0) / 2),
        y: roundPage(moved.y - (key.visual.height ?? 0) / 2),
        rotation: normalizeDegrees((key.visual.rotation ?? 0) + degrees),
      },
    };
  });
}

/**
 * Assign `row`/`column` from geometry. Finger keys are clustered into
 * columns by centre x (a gap above half a unit starts a new column), so a
 * column stagger never splits a row; rows are the rank of centre y within
 * each column. Thumb keys form the row after the last one, numbered by
 * centre x so the rightmost thumb key takes the last column.
 */
export function assignMatrix(
  document: KeyboardSnapshot,
  layoutId: ElementId,
): Command[] {
  const layout = requireLayout(document, layoutId);
  const keys = keysOf(document, layoutId);
  const geometry = layoutGeometry(layout, keys);
  const byId = new Map(geometry.keys.map((key) => [key.id, key]));
  const center = (key: Element) => byId.get(key.id)?.centerMm ?? [0, 0];
  const pitchX = geometry.semantic.pitchX;
  const fingers = keys
    .filter((key) => keySemantic(key).role !== "thumb")
    .sort(
      (left, right) =>
        center(left)[0] - center(right)[0] || byIndex(left, right),
    );
  const thumbs = keys
    .filter((key) => keySemantic(key).role === "thumb")
    .sort(
      (left, right) =>
        center(left)[0] - center(right)[0] || byIndex(left, right),
    );
  const assigned = new Map<ElementId, { row: number; column: number }>();
  const clusters: Element[][] = [];
  let lastX: number | undefined;
  for (const key of fingers) {
    const x = center(key)[0];
    if (lastX === undefined || x - lastX > pitchX / 2) clusters.push([key]);
    else clusters.at(-1)?.push(key);
    lastX = x;
  }
  let maxRow = -1;
  clusters.forEach((cluster, column) => {
    cluster
      .sort(
        (left, right) =>
          center(left)[1] - center(right)[1] || byIndex(left, right),
      )
      .forEach((key, row) => {
        assigned.set(key.id, { row, column });
        maxRow = Math.max(maxRow, row);
      });
  });
  const lastColumn = Math.max(clusters.length - 1, thumbs.length - 1);
  thumbs.forEach((key, rank) =>
    assigned.set(key.id, {
      row: maxRow + 1,
      column: Math.max(0, lastColumn - (thumbs.length - 1) + rank),
    }),
  );
  return keys.flatMap((key): Command[] => {
    const next = assigned.get(key.id);
    const semantic = keySemantic(key);
    if (!next || (semantic.row === next.row && semantic.column === next.column))
      return [];
    return [
      {
        type: "updateSemantic",
        id: key.id,
        semantic: { ...semantic, row: next.row, column: next.column },
      },
    ];
  });
}

/**
 * Turn a linked mirror into real keys: a new layout to the right (its origin
 * at the left edge of the ghost half) holding the mirrored keys, and the
 * source layout's mirror set to `none`.
 */
export function detachMirror(
  document: KeyboardSnapshot,
  layoutId: ElementId,
): Command[] {
  const layout = requireLayout(document, layoutId);
  const semantic = layout.semantic as KeyboardLayoutSemantic;
  if (semantic.mirror !== "linked")
    throw new Error(`Layout ${layoutId} has no linked mirror to detach.`);
  const geometry = layoutGeometry(layout, keysOf(document, layoutId));
  const factory = new KeyboardElementFactory(document, layout.page);
  const offsetMm = geometry.widthMm + semantic.mirrorGap;
  const origin = {
    x: roundPage(geometry.origin.x + offsetMm * KEYBOARD_PAGE_SCALE),
    y: geometry.origin.y,
  };
  const mirrored = factory.element(
    `${layout.id}-mirror`,
    "keyboard.layout",
    {
      ...semantic,
      name: semantic.name ? `${semantic.name} (mirror)` : "",
      mirror: "none",
    } satisfies KeyboardLayoutSemantic,
    {
      x: origin.x,
      y: origin.y,
      width: layout.visual.width,
      height: layout.visual.height,
    },
  );
  const frame = keyboardFrame(mirrored);
  const commands: Command[] = [{ type: "createElement", element: mirrored }];
  for (const ghost of geometry.ghosts) {
    const keySemanticValue: KeyboardKeySemantic = {
      layout: mirrored.id,
      label: ghost.label,
      width: ghost.widthU,
      height: ghost.heightU,
      ...(ghost.row === undefined ? {} : { row: ghost.row }),
      ...(ghost.column === undefined ? {} : { column: ghost.column }),
      ...(ghost.role === undefined ? {} : { role: ghost.role }),
    };
    const size = keyPageSize(keySemanticValue, frame);
    const centerX = geometry.origin.x + ghost.centerMm[0] * KEYBOARD_PAGE_SCALE;
    const centerY = geometry.origin.y + ghost.centerMm[1] * KEYBOARD_PAGE_SCALE;
    commands.push({
      type: "createElement",
      element: factory.element(
        `${mirrored.id}-${ghost.sourceId ?? "key"}`,
        "keyboard.key",
        keySemanticValue,
        {
          x: roundPage(centerX - size.width / 2),
          y: roundPage(centerY - size.height / 2),
          width: size.width,
          height: size.height,
          ...(ghost.rotation === 0 ? {} : { rotation: ghost.rotation }),
        },
      ),
    });
  }
  commands.push({
    type: "updateSemantic",
    id: layout.id,
    semantic: { ...semantic, mirror: "none" },
  });
  return commands;
}

/** The only layout on a page, or an error message naming the choices. */
export function resolveKeyboardLayout(
  document: Pick<Document, "elements">,
  pageId: PageId | undefined,
  layoutId: ElementId | undefined,
): Element | string {
  const layouts = document.elements
    .filter(
      (element) =>
        element.type === "keyboard.layout" &&
        (pageId === undefined || element.page === pageId),
    )
    .sort(byIndex);
  if (layoutId !== undefined) {
    const found = layouts.find((layout) => layout.id === layoutId);
    return found ?? `No keyboard layout with id ${layoutId}.`;
  }
  const [only, ...others] = layouts;
  if (!only) return "The document contains no keyboard layouts.";
  if (others.length)
    return `There are ${layouts.length} keyboard layouts; choose one with --layout:\n${layouts
      .map((layout) => `  ${layout.id}`)
      .join("\n")}`;
  return only;
}
