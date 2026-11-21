// Grid snapping and nudge steps on keyboard pages.
// See design-docs/specs/design-keyboard-layout.md, section 4.3.

import type { Element, ElementId } from "@nodetto/ir";
import type { Vec } from "../geometry.ts";
import {
  keyPageSize,
  keySemantic,
  keyboardFrame,
  roundPage,
  type KeyboardFrame,
} from "./frame.ts";

interface ElementLookup {
  get(id: ElementId): Element | undefined;
}

function snapValue(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/** The frame of the layout a key belongs to, if it still exists. */
export function keyFrameOf(
  store: ElementLookup,
  key: Element,
): KeyboardFrame | undefined {
  if (key.type !== "keyboard.key") return undefined;
  const layout = store.get(keySemantic(key).layout);
  return layout?.type === "keyboard.layout" ? keyboardFrame(layout) : undefined;
}

/**
 * Snap a key's proposed top-left page position to its layout grid, measured
 * from the layout origin. Rotated keys snap their centre instead.
 */
export function snapKeyboardKeyPosition(
  frame: KeyboardFrame,
  key: Element,
  proposed: Vec,
): Vec {
  const size = keyPageSize(keySemantic(key), frame);
  const stepX = frame.semantic.grid * frame.unitX;
  const stepY = frame.semantic.grid * frame.unitY;
  const rotated = (key.visual.rotation ?? 0) % 360 !== 0;
  const offsetX = rotated ? size.width / 2 : 0;
  const offsetY = rotated ? size.height / 2 : 0;
  const x =
    frame.origin.x +
    snapValue(proposed.x + offsetX - frame.origin.x, stepX) -
    offsetX;
  const y =
    frame.origin.y +
    snapValue(proposed.y + offsetY - frame.origin.y, stepY) -
    offsetY;
  return { x: roundPage(x), y: roundPage(y) };
}

/**
 * Snap the translation of a dragged selection so the first key in it lands
 * on its layout grid. Returns `null` when the selection holds no key.
 */
export function snapKeyboardTranslation(
  store: ElementLookup,
  ids: readonly ElementId[],
  delta: Vec,
): Vec | null {
  for (const id of ids) {
    const key = store.get(id);
    if (!key) continue;
    const frame = keyFrameOf(store, key);
    if (!frame) continue;
    const x = key.visual.x ?? 0;
    const y = key.visual.y ?? 0;
    const snapped = snapKeyboardKeyPosition(frame, key, {
      x: x + delta.x,
      y: y + delta.y,
    });
    return { x: snapped.x - x, y: snapped.y - y };
  }
  return null;
}

/**
 * Arrow-key nudge step in page units for a selection on a keyboard page: one
 * grid step, or one unit with Shift. `null` when no key is selected.
 */
export function keyboardNudgeStep(
  store: ElementLookup,
  ids: readonly ElementId[],
  large: boolean,
): { readonly x: number; readonly y: number } | null {
  for (const id of ids) {
    const element = store.get(id);
    if (!element) continue;
    const frame =
      element.type === "keyboard.layout"
        ? keyboardFrame(element)
        : keyFrameOf(store, element);
    if (!frame) continue;
    const factor = large ? 1 : frame.semantic.grid;
    return {
      x: roundPage(frame.unitX * factor),
      y: roundPage(frame.unitY * factor),
    };
  }
  return null;
}

/**
 * Snap a drag of elements that started at `origins` (top-left page
 * positions) by `delta`: the first key snaps to its layout grid and the same
 * correction moves everything. `null` when no key is dragged, or when a
 * layout is dragged too (the layout then carries its keys unchanged).
 */
export function snapKeyboardDragDelta(
  store: ElementLookup,
  origins: ReadonlyMap<ElementId, Vec>,
  delta: Vec,
): Vec | null {
  let target: { key: Element; frame: KeyboardFrame; origin: Vec } | undefined;
  for (const [id, origin] of origins) {
    const element = store.get(id);
    if (!element) continue;
    if (element.type === "keyboard.layout") return null;
    if (target) continue;
    const frame = keyFrameOf(store, element);
    if (frame) target = { key: element, frame, origin };
  }
  if (!target) return null;
  const snapped = snapKeyboardKeyPosition(target.frame, target.key, {
    x: target.origin.x + delta.x,
    y: target.origin.y + delta.y,
  });
  return {
    x: roundPage(snapped.x - target.origin.x),
    y: roundPage(snapped.y - target.origin.y),
  };
}
