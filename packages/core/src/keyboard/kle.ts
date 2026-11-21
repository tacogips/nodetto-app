// KLE (keyboard-layout-editor.com) raw JSON import and export, limited to
// the x, y, w, h, r, rx, ry properties and the first legend.
// See design-docs/specs/design-keyboard-layout.md, section 5.

import {
  KEYBOARD_PAGE_SCALE,
  type Document,
  type KeyboardKeySemantic,
  type KeyboardSwitch,
  type PageId,
} from "@nodetto/ir";
import type { Command } from "../commands.ts";
import { rotatePoint } from "../geometry.ts";
import {
  defaultKeyboardLayoutSemantic,
  keyPageSize,
  keyboardFrame,
  normalizeDegrees,
  roundPage,
} from "./frame.ts";
import {
  keyboardGeometry,
  type KeyboardKeyGeometry,
  type KeyboardSource,
} from "./geometry.ts";
import { KeyboardElementFactory } from "./operations.ts";

/** Round to 4 decimals and drop negative zero. */
export function round4(value: number): number {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

interface UnitKey {
  readonly label: string;
  /** Centre in units of the reference pitch. */
  readonly cx: number;
  readonly cy: number;
  readonly w: number;
  readonly h: number;
  readonly r: number;
}

/** Every key and ghost of a page in units of the first layout's pitch. */
function unitKeys(document: KeyboardSource, pageId: PageId): UnitKey[] {
  const layouts = keyboardGeometry(document, pageId);
  const first = layouts[0];
  if (!first) return [];
  const { pitchX, pitchY } = first.semantic;
  return layouts.flatMap((layout) => {
    const dx = (layout.origin.x - first.origin.x) / KEYBOARD_PAGE_SCALE;
    const dy = (layout.origin.y - first.origin.y) / KEYBOARD_PAGE_SCALE;
    const convert = (key: KeyboardKeyGeometry): UnitKey => ({
      label: key.label,
      cx: (key.centerMm[0] + dx) / pitchX,
      cy: (key.centerMm[1] + dy) / pitchY,
      w: (key.widthU * layout.semantic.pitchX) / pitchX,
      h: (key.heightU * layout.semantic.pitchY) / pitchY,
      r: key.rotation,
    });
    return [...layout.keys.map(convert), ...layout.ghosts.map(convert)];
  });
}

type KleItem = string | Record<string, number>;

/**
 * KLE raw JSON for a keyboard page. Unrotated keys come first, one KLE row
 * per distinct top edge, then one row per rotated key, which sets r, rx and
 * ry (the key centre) explicitly so the cursor resets.
 */
export function exportKeyboardKle(
  document: KeyboardSource,
  pageId: PageId,
): string {
  const keys = unitKeys(document, pageId);
  const flat = keys
    .filter((key) => key.r === 0)
    .map((key) => ({
      key,
      x: round4(key.cx - key.w / 2),
      y: round4(key.cy - key.h / 2),
    }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const rotated = keys
    .filter((key) => key.r !== 0)
    .sort((a, b) => round4(a.cy) - round4(b.cy) || round4(a.cx) - round4(b.cx));
  const rows: KleItem[][] = [];
  let cursorY = 0;
  let index = 0;
  while (index < flat.length) {
    const top = (flat[index] as (typeof flat)[number]).y;
    const row: KleItem[] = [];
    let cursorX = 0;
    let first = true;
    while (
      index < flat.length &&
      (flat[index] as (typeof flat)[number]).y === top
    ) {
      const { key, x, y } = flat[index] as (typeof flat)[number];
      const props: Record<string, number> = {};
      if (round4(x - cursorX) !== 0) props["x"] = round4(x - cursorX);
      if (first && round4(y - cursorY) !== 0) props["y"] = round4(y - cursorY);
      if (round4(key.w) !== 1) props["w"] = round4(key.w);
      if (round4(key.h) !== 1) props["h"] = round4(key.h);
      if (Object.keys(props).length) row.push(props);
      row.push(key.label);
      cursorX = x + key.w;
      first = false;
      index += 1;
    }
    rows.push(row);
    cursorY = top + 1;
  }
  for (const key of rotated) {
    const props: Record<string, number> = {
      r: round4(key.r),
      rx: round4(key.cx),
      ry: round4(key.cy),
      x: round4(-key.w / 2),
      y: round4(-key.h / 2),
    };
    if (round4(key.w) !== 1) props["w"] = round4(key.w);
    if (round4(key.h) !== 1) props["h"] = round4(key.h);
    rows.push([props, key.label]);
  }
  return `[\n${rows.map((row) => `  ${JSON.stringify(row)}`).join(",\n")}\n]\n`;
}

export interface KleImportedKey {
  readonly label: string;
  /** Centre in units. */
  readonly cx: number;
  readonly cy: number;
  readonly w: number;
  readonly h: number;
  readonly rotation: number;
}

export interface KleImportResult {
  readonly keys: readonly KleImportedKey[];
  readonly warnings: readonly string[];
}

const KNOWN = new Set(["x", "y", "w", "h", "r", "rx", "ry"]);

/** Parse KLE raw JSON. Throws on malformed input; unknown props warn. */
export function parseKle(source: string): KleImportResult {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch (cause) {
    throw new Error(
      `Not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  if (!Array.isArray(data)) throw new Error("KLE raw JSON must be an array.");
  const warnings: string[] = [];
  const unknown = new Set<string>();
  const keys: KleImportedKey[] = [];
  let r = 0;
  let rx = 0;
  let ry = 0;
  let x = 0;
  let y = 0;
  let w = 1;
  let h = 1;
  data.forEach((row, rowIndex) => {
    if (!Array.isArray(row)) {
      if (rowIndex === 0 && typeof row === "object" && row !== null)
        warnings.push("Keyboard metadata object ignored.");
      else throw new Error(`KLE row ${rowIndex} is not an array.`);
      return;
    }
    for (const item of row) {
      if (typeof item === "string") {
        const center = rotatePoint(
          { x: x + w / 2, y: y + h / 2 },
          { x: rx, y: ry },
          r,
        );
        keys.push({
          label: item.split("\n")[0] ?? "",
          cx: center.x,
          cy: center.y,
          w,
          h,
          rotation: normalizeDegrees(r),
        });
        x += w;
        w = 1;
        h = 1;
        continue;
      }
      if (typeof item !== "object" || item === null || Array.isArray(item))
        throw new Error(`KLE row ${rowIndex} holds an unsupported item.`);
      const props = item as Record<string, unknown>;
      const number = (name: string): number | undefined => {
        const value = props[name];
        if (value === undefined) return undefined;
        if (typeof value !== "number" || !Number.isFinite(value))
          throw new Error(`KLE property ${name} must be a number.`);
        return value;
      };
      for (const name of Object.keys(props))
        if (!KNOWN.has(name)) unknown.add(name);
      const nextR = number("r");
      if (nextR !== undefined) r = nextR;
      const nextRx = number("rx");
      const nextRy = number("ry");
      if (nextRx !== undefined) rx = nextRx;
      if (nextRy !== undefined) ry = nextRy;
      if (nextRx !== undefined || nextRy !== undefined) {
        x = rx;
        y = ry;
      }
      x += number("x") ?? 0;
      y += number("y") ?? 0;
      const nextW = number("w");
      const nextH = number("h");
      if (nextW !== undefined) w = nextW;
      if (nextH !== undefined) h = nextH;
      if (w <= 0 || h <= 0)
        throw new Error("KLE key width and height must be greater than 0.");
    }
    y += 1;
    x = rx;
  });
  for (const name of [...unknown].sort())
    warnings.push(`Unsupported KLE property "${name}" ignored.`);
  return { keys, warnings };
}

/** Commands that add one layout holding the imported keys to `pageId`. */
export function importKleCommands(
  document: Pick<Document, "elements">,
  pageId: PageId,
  imported: KleImportResult,
  options: { readonly switch?: KeyboardSwitch; readonly name?: string } = {},
): Command[] {
  const factory = new KeyboardElementFactory(document, pageId);
  const layout = factory.element(
    "layout",
    "keyboard.layout",
    defaultKeyboardLayoutSemantic(options.switch, {
      name: options.name ?? "",
    }),
    { x: 0, y: 0 },
  );
  const frame = keyboardFrame(layout);
  const commands: Command[] = [{ type: "createElement", element: layout }];
  imported.keys.forEach((key, index) => {
    const semantic: KeyboardKeySemantic = {
      layout: layout.id,
      label: key.label,
      width: round4(key.w),
      height: round4(key.h),
    };
    const size = keyPageSize(semantic, frame);
    commands.push({
      type: "createElement",
      element: factory.element(
        `${layout.id}-k${index}`,
        "keyboard.key",
        semantic,
        {
          x: roundPage(key.cx * frame.unitX - size.width / 2),
          y: roundPage(key.cy * frame.unitY - size.height / 2),
          width: size.width,
          height: size.height,
          ...(key.rotation === 0 ? {} : { rotation: round4(key.rotation) }),
        },
      ),
    });
  });
  return commands;
}
