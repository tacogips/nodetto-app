// Keyboard frames: how a layout's unit grid maps to page units, and the
// derived key and layout sizes the planner keeps in sync.
// See design-docs/specs/design-keyboard-layout.md, section 3.3.

import {
  KEYBOARD_PAGE_SCALE,
  KEYBOARD_SWITCH_PITCH,
  type Element,
  type ElementId,
  type KeyboardKeySemantic,
  type KeyboardLayoutSemantic,
  type KeyboardSwitch,
} from "@nodetto/ir";
import { compareFractional } from "../fractional.ts";
import { rotatePoint, type Vec } from "../geometry.ts";

export const DEFAULT_KEYBOARD_SWITCH: KeyboardSwitch = "choc-v1";
export const DEFAULT_KEYBOARD_GRID = 0.25;
export const DEFAULT_KEYBOARD_MIRROR_GAP = 40;

/** A layout's grid in page units. */
export interface KeyboardFrame {
  readonly id: ElementId;
  readonly origin: Vec;
  /** Page units per key unit along x and y. */
  readonly unitX: number;
  readonly unitY: number;
  readonly semantic: KeyboardLayoutSemantic;
}

export function defaultKeyboardLayoutSemantic(
  switchType: KeyboardSwitch = DEFAULT_KEYBOARD_SWITCH,
  overrides: Partial<KeyboardLayoutSemantic> = {},
): KeyboardLayoutSemantic {
  const pitch = KEYBOARD_SWITCH_PITCH[switchType];
  return {
    name: "",
    switch: switchType,
    pitchX: pitch.x,
    pitchY: pitch.y,
    grid: DEFAULT_KEYBOARD_GRID,
    mirror: "none",
    mirrorGap: DEFAULT_KEYBOARD_MIRROR_GAP,
    ...overrides,
  };
}

export function keyboardFrame(layout: Element): KeyboardFrame {
  const semantic = layout.semantic as KeyboardLayoutSemantic;
  return {
    id: layout.id,
    origin: { x: layout.visual.x ?? 0, y: layout.visual.y ?? 0 },
    unitX: semantic.pitchX * KEYBOARD_PAGE_SCALE,
    unitY: semantic.pitchY * KEYBOARD_PAGE_SCALE,
    semantic,
  };
}

export function keySemantic(key: Element): KeyboardKeySemantic {
  return key.semantic as KeyboardKeySemantic;
}

/** The page-unit size a key must have under `frame`. */
export function keyPageSize(
  key: Pick<KeyboardKeySemantic, "width" | "height">,
  frame: Pick<KeyboardFrame, "unitX" | "unitY">,
): { readonly width: number; readonly height: number } {
  return {
    width: roundPage(key.width * frame.unitX),
    height: roundPage(key.height * frame.unitY),
  };
}

/** Page coordinates are kept to 1e-6 so float noise never dirties a diff. */
export function roundPage(value: number): number {
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function keyCenter(key: Element): Vec {
  return {
    x: (key.visual.x ?? 0) + (key.visual.width ?? 0) / 2,
    y: (key.visual.y ?? 0) + (key.visual.height ?? 0) / 2,
  };
}

/** The four corners of a key in page units, clockwise from top left. */
export function keyCorners(
  center: Vec,
  width: number,
  height: number,
  rotation: number,
): readonly Vec[] {
  const corners = [
    { x: center.x - width / 2, y: center.y - height / 2 },
    { x: center.x + width / 2, y: center.y - height / 2 },
    { x: center.x + width / 2, y: center.y + height / 2 },
    { x: center.x - width / 2, y: center.y + height / 2 },
  ];
  return rotation === 0
    ? corners
    : corners.map((corner) => rotatePoint(corner, center, rotation));
}

/** Clockwise degrees normalized to (-180, 180]. */
export function normalizeDegrees(degrees: number): number {
  let value = degrees % 360;
  if (value > 180) value -= 360;
  if (value <= -180) value += 360;
  return Object.is(value, -0) ? 0 : value;
}

/** Elements ordered by z-index then id, the canonical stable order. */
export function byIndex(left: Element, right: Element): number {
  return (
    compareFractional(left.index, right.index) ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
}

/**
 * The extent of a layout box: from its origin to the farthest right and
 * bottom key edge (rotated keys use their axis-aligned envelope), at least
 * one unit each way. Keys left of or above the origin never move the origin.
 */
export function layoutExtent(
  frame: KeyboardFrame,
  keys: readonly Element[],
): { readonly width: number; readonly height: number } {
  let right = frame.unitX;
  let bottom = frame.unitY;
  for (const key of keys) {
    const size = keyPageSize(keySemantic(key), frame);
    const center = keyCenter({
      ...key,
      visual: { ...key.visual, ...size },
    });
    for (const corner of keyCorners(
      center,
      size.width,
      size.height,
      key.visual.rotation ?? 0,
    )) {
      right = Math.max(right, corner.x - frame.origin.x);
      bottom = Math.max(bottom, corner.y - frame.origin.y);
    }
  }
  return { width: roundPage(right), height: roundPage(bottom) };
}

/** Keys of each layout id on a list of elements, in canonical order. */
export function keysByLayout(
  elements: readonly Element[],
): ReadonlyMap<ElementId, readonly Element[]> {
  const out = new Map<ElementId, Element[]>();
  for (const element of elements) {
    if (element.type !== "keyboard.key") continue;
    const layout = keySemantic(element).layout;
    const list = out.get(layout);
    if (list) list.push(element);
    else out.set(layout, [element]);
  }
  for (const list of out.values()) list.sort(byIndex);
  return out;
}
