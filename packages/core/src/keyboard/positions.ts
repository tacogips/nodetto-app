// Switch positions in millimetres for KiCad footprint placement: one row per
// switch, centre coordinates in the KiCad frame (x right, y down) with the
// origin at the first layout's origin. Deterministic, 4-decimal output.
// See design-docs/specs/design-keyboard-layout.md, section 5.

import { KEYBOARD_PAGE_SCALE, type PageId } from "@nodetto/ir";
import {
  keyboardGeometry,
  type KeyboardKeyGeometry,
  type KeyboardSide,
  type KeyboardSource,
} from "./geometry.ts";
import { round4 } from "./kle.ts";

export interface KeyboardSwitchPosition {
  readonly side: KeyboardSide;
  readonly label: string;
  readonly row: number | null;
  readonly column: number | null;
  readonly x_mm: number;
  readonly y_mm: number;
  readonly rotation_deg: number;
  readonly width_u: number;
  readonly height_u: number;
}

export const KEYBOARD_POSITION_COLUMNS = [
  "side",
  "label",
  "row",
  "column",
  "x_mm",
  "y_mm",
  "rotation_deg",
  "width_u",
  "height_u",
] as const;

/** Per layout in z-order: its keys in key order, then its ghosts. */
export function keyboardSwitchPositions(
  document: KeyboardSource,
  pageId: PageId,
): readonly KeyboardSwitchPosition[] {
  const layouts = keyboardGeometry(document, pageId);
  const first = layouts[0];
  if (!first) return [];
  return layouts.flatMap((layout) => {
    const dx = (layout.origin.x - first.origin.x) / KEYBOARD_PAGE_SCALE;
    const dy = (layout.origin.y - first.origin.y) / KEYBOARD_PAGE_SCALE;
    const row = (key: KeyboardKeyGeometry): KeyboardSwitchPosition => ({
      side: key.side,
      label: key.label,
      row: key.row ?? null,
      column: key.column ?? null,
      x_mm: round4(key.centerMm[0] + dx),
      y_mm: round4(key.centerMm[1] + dy),
      rotation_deg: round4(key.rotation),
      width_u: round4(key.widthU),
      height_u: round4(key.heightU),
    });
    return [...layout.keys.map(row), ...layout.ghosts.map(row)];
  });
}

function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function exportKeyboardPositionsCsv(
  document: KeyboardSource,
  pageId: PageId,
): string {
  const lines = [KEYBOARD_POSITION_COLUMNS.join(",")];
  for (const item of keyboardSwitchPositions(document, pageId))
    lines.push(
      [
        item.side,
        csvField(item.label),
        item.row === null ? "" : String(item.row),
        item.column === null ? "" : String(item.column),
        item.x_mm.toFixed(4),
        item.y_mm.toFixed(4),
        String(item.rotation_deg),
        String(item.width_u),
        String(item.height_u),
      ].join(","),
    );
  return `${lines.join("\n")}\n`;
}

export function exportKeyboardPositionsJson(
  document: KeyboardSource,
  pageId: PageId,
): string {
  return `${JSON.stringify(
    {
      units: "mm",
      origin: "first-layout",
      switches: keyboardSwitchPositions(document, pageId),
    },
    null,
    2,
  )}\n`;
}
