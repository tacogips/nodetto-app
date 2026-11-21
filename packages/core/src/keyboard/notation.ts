// Keyboard notation shared by the canvas and SVG export: keycaps, the switch
// body, the layout unit grid and the dashed ghost half of a linked mirror.
// See design-docs/specs/design-keyboard-layout.md, section 6.

import {
  KEYBOARD_PAGE_SCALE,
  type Element,
  type KeyboardKeySemantic,
  type KeyboardLayoutSemantic,
} from "@nodetto/ir";
import type { NotationPrimitive } from "../bpmn/notation.ts";
import type { Box } from "../geometry.ts";
import { keyCorners } from "./frame.ts";
import type {
  KeyboardKeyGeometry,
  KeyboardLayoutGeometry,
} from "./geometry.ts";

export type KeyboardPrimitive = NotationPrimitive & {
  readonly role: string;
  readonly opacity?: number;
};

export interface KeyboardNotation {
  readonly body: readonly KeyboardPrimitive[];
}

export const KEYBOARD_COLORS = {
  grid: "#c9d3dc",
  gridStrong: "#9fb0bf",
  name: "#4b5b68",
  keycap: "#f7f8fa",
  keycapThumb: "#dbe9f7",
  keycapStroke: "#3d4a55",
  switchBody: "#8a96a0",
  label: "#22303a",
  ghostStroke: "#7d8b96",
} as const;

/** Keycap inset from the unit cell, and switch body side, in millimetres. */
const KEYCAP_INSET_MM = 0.5;
const KEYCAP_RADIUS_MM = 1;
const SWITCH_BODY_MM = 14;

function fmt(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

function label(
  value: string,
  x: number,
  y: number,
  fontSize: number,
  role = "key-label",
  anchor: "start" | "middle" = "middle",
  fill: string = KEYBOARD_COLORS.label,
): KeyboardPrimitive {
  return {
    kind: "text",
    role,
    x,
    y: y + fontSize / 3,
    lines: [value],
    anchor,
    fontSize,
    lineHeight: fontSize + 2,
    fill,
    stroke: "none",
  };
}

function keyNotation(element: Element, box: Box): KeyboardPrimitive[] {
  const semantic = element.semantic as KeyboardKeySemantic;
  const inset = KEYCAP_INSET_MM * KEYBOARD_PAGE_SCALE;
  const body = Math.min(
    SWITCH_BODY_MM * KEYBOARD_PAGE_SCALE,
    box.width - inset * 2,
    box.height - inset * 2,
  );
  const out: KeyboardPrimitive[] = [
    {
      kind: "rect",
      role: "keycap",
      x: inset,
      y: inset,
      width: Math.max(0, box.width - inset * 2),
      height: Math.max(0, box.height - inset * 2),
      rx: KEYCAP_RADIUS_MM * KEYBOARD_PAGE_SCALE,
      fill:
        semantic.role === "thumb"
          ? KEYBOARD_COLORS.keycapThumb
          : KEYBOARD_COLORS.keycap,
      stroke: KEYBOARD_COLORS.keycapStroke,
      strokeWidth: 2,
    },
    {
      kind: "rect",
      role: "switch-body",
      x: (box.width - body) / 2,
      y: (box.height - body) / 2,
      width: Math.max(0, body),
      height: Math.max(0, body),
      fill: "none",
      stroke: KEYBOARD_COLORS.switchBody,
      strokeWidth: 1,
      dash: "4 3",
    },
  ];
  if (semantic.label)
    out.push(
      label(
        semantic.label,
        box.width / 2,
        box.height / 2,
        Math.min(40, Math.max(12, box.height / 4)),
      ),
    );
  return out;
}

function layoutNotation(element: Element, box: Box): KeyboardPrimitive[] {
  const semantic = element.semantic as KeyboardLayoutSemantic;
  const unitX = semantic.pitchX * KEYBOARD_PAGE_SCALE;
  const unitY = semantic.pitchY * KEYBOARD_PAGE_SCALE;
  const grid = semantic.grid > 0 && semantic.grid <= 1 ? semantic.grid : 1;
  const fine: string[] = [];
  const strong: string[] = [];
  const steps = (extent: number, unit: number) =>
    Math.min(2000, Math.floor(extent / (unit * grid) + 1e-6));
  for (let index = 0; index <= steps(box.width, unitX); index += 1) {
    const x = index * unitX * grid;
    const isUnit = Math.abs((index * grid) % 1) < 1e-6;
    (isUnit ? strong : fine).push(`M${fmt(x)} 0V${fmt(box.height)}`);
  }
  for (let index = 0; index <= steps(box.height, unitY); index += 1) {
    const y = index * unitY * grid;
    const isUnit = Math.abs((index * grid) % 1) < 1e-6;
    (isUnit ? strong : fine).push(`M0 ${fmt(y)}H${fmt(box.width)}`);
  }
  const out: KeyboardPrimitive[] = [];
  if (fine.length)
    out.push({
      kind: "path",
      role: "grid",
      d: fine.join(""),
      fill: "none",
      stroke: KEYBOARD_COLORS.grid,
      strokeWidth: 1,
    });
  if (strong.length)
    out.push({
      kind: "path",
      role: "grid-unit",
      d: strong.join(""),
      fill: "none",
      stroke: KEYBOARD_COLORS.gridStrong,
      strokeWidth: 1.5,
    });
  if (semantic.name)
    out.push(
      label(
        semantic.name,
        0,
        -24,
        28,
        "layout-name",
        "start",
        KEYBOARD_COLORS.name,
      ),
    );
  return out;
}

/** Notation of one keyboard element in its local (unrotated) box. */
export function keyboardNotation(element: Element, box: Box): KeyboardNotation {
  if (element.type === "keyboard.key")
    return { body: keyNotation(element, box) };
  if (element.type === "keyboard.layout")
    return { body: layoutNotation(element, box) };
  return { body: [] };
}

function ghostPrimitives(
  ghost: KeyboardKeyGeometry,
  semantic: KeyboardLayoutSemantic,
): KeyboardPrimitive[] {
  const center = {
    x: ghost.centerMm[0] * KEYBOARD_PAGE_SCALE,
    y: ghost.centerMm[1] * KEYBOARD_PAGE_SCALE,
  };
  const inset = KEYCAP_INSET_MM * KEYBOARD_PAGE_SCALE;
  const width = ghost.widthU * semantic.pitchX * KEYBOARD_PAGE_SCALE;
  const height = ghost.heightU * semantic.pitchY * KEYBOARD_PAGE_SCALE;
  const out: KeyboardPrimitive[] = [
    {
      kind: "polygon",
      role: "ghost-keycap",
      points: keyCorners(
        center,
        Math.max(0, width - inset * 2),
        Math.max(0, height - inset * 2),
        ghost.rotation,
      ),
      fill:
        ghost.role === "thumb"
          ? KEYBOARD_COLORS.keycapThumb
          : KEYBOARD_COLORS.keycap,
      stroke: KEYBOARD_COLORS.ghostStroke,
      strokeWidth: 2,
      dash: "8 6",
      opacity: 0.7,
    },
  ];
  if (ghost.label)
    out.push(
      label(
        ghost.label,
        center.x,
        center.y,
        Math.min(40, Math.max(12, height / 4)),
        "ghost-label",
      ),
    );
  return out;
}

/**
 * Dashed keycaps of a layout's ghost half, in the layout's local frame
 * (origin at the layout origin), so they draw inside the layout's group.
 */
export function keyboardGhostNotation(
  geometry: KeyboardLayoutGeometry,
): readonly KeyboardPrimitive[] {
  return geometry.ghosts.flatMap((ghost) =>
    ghostPrimitives(ghost, geometry.semantic),
  );
}

/** Page-space envelope of a layout's ghost half, or null without ghosts. */
export function keyboardGhostBounds(
  geometry: KeyboardLayoutGeometry,
): Box | null {
  if (!geometry.ghosts.length) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const ghost of geometry.ghosts) {
    const center = {
      x: geometry.origin.x + ghost.centerMm[0] * KEYBOARD_PAGE_SCALE,
      y: geometry.origin.y + ghost.centerMm[1] * KEYBOARD_PAGE_SCALE,
    };
    for (const corner of keyCorners(
      center,
      ghost.widthU * geometry.semantic.pitchX * KEYBOARD_PAGE_SCALE,
      ghost.heightU * geometry.semantic.pitchY * KEYBOARD_PAGE_SCALE,
      ghost.rotation,
    )) {
      minX = Math.min(minX, corner.x);
      minY = Math.min(minY, corner.y);
      maxX = Math.max(maxX, corner.x);
      maxY = Math.max(maxY, corner.y);
    }
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
