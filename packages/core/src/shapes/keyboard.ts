// ShapeUtils for keyboard layouts and keys. Both are fixed-size boxes whose
// size the keyboard planner derives from units and pitch, so they never
// resize by handle.

import {
  KEYBOARD_ELEMENT_TYPES,
  KEYBOARD_PAGE_SCALE,
  KEYBOARD_SWITCH_PITCH,
  type Element,
} from "@nodetto/ir";
import { boxContains, rotatePoint, type Box } from "../geometry.ts";
import type { ShapeUtil } from "../shape-util.ts";
import { defaultKeyboardLayoutSemantic } from "../keyboard/frame.ts";

function boxOf(element: Element): Box {
  return {
    x: element.visual.x ?? 0,
    y: element.visual.y ?? 0,
    width: element.visual.width ?? 0,
    height: element.visual.height ?? 0,
  };
}

const pitch = KEYBOARD_SWITCH_PITCH["choc-v1"];

export const keyboardShapeUtils: readonly ShapeUtil[] =
  KEYBOARD_ELEMENT_TYPES.map(
    (type): ShapeUtil => ({
      type,
      canResize: false,
      getBounds(element) {
        return boxOf(element);
      },
      hitTest(element, point) {
        const box = boxOf(element);
        const rotation = element.visual.rotation ?? 0;
        const local =
          rotation === 0
            ? point
            : rotatePoint(
                point,
                { x: box.x + box.width / 2, y: box.y + box.height / 2 },
                -rotation,
              );
        return boxContains(box, local);
      },
      defaultSemantic() {
        return type === "keyboard.layout"
          ? defaultKeyboardLayoutSemantic()
          : { layout: "", label: "", width: 1, height: 1 };
      },
      defaultVisual() {
        return {
          x: 0,
          y: 0,
          width: pitch.x * KEYBOARD_PAGE_SCALE,
          height: pitch.y * KEYBOARD_PAGE_SCALE,
        };
      },
    }),
  );
