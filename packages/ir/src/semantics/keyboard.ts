// Keyboard layout element payloads: a layout (one half or a whole board with
// its key pitch, snap grid and mirror setting) and the keys that belong to it.
// See design-docs/specs/design-keyboard-layout.md, section 3.

/** Page units per millimetre on a keyboard page (same as a PCB page). */
export const KEYBOARD_PAGE_SCALE = 10;

export const KEYBOARD_ELEMENT_TYPES = [
  "keyboard.layout",
  "keyboard.key",
] as const;
export type KeyboardElementType = (typeof KEYBOARD_ELEMENT_TYPES)[number];

export function isKeyboardElementType(
  type: string,
): type is KeyboardElementType {
  return (KEYBOARD_ELEMENT_TYPES as readonly string[]).includes(type);
}

export const KEYBOARD_SWITCHES = ["choc-v1", "choc-v2", "mx", "ks33"] as const;
export type KeyboardSwitch = (typeof KEYBOARD_SWITCHES)[number];

export const KEYBOARD_MIRROR_MODES = ["none", "linked"] as const;
export type KeyboardMirrorMode = (typeof KEYBOARD_MIRROR_MODES)[number];

export const KEYBOARD_KEY_ROLES = ["thumb"] as const;
export type KeyboardKeyRole = (typeof KEYBOARD_KEY_ROLES)[number];

/** Default key pitch (millimetres per unit) of each switch family. */
export const KEYBOARD_SWITCH_PITCH: Readonly<
  Record<KeyboardSwitch, { readonly x: number; readonly y: number }>
> = {
  "choc-v1": { x: 18, y: 17 },
  "choc-v2": { x: 19.05, y: 19.05 },
  mx: { x: 19.05, y: 19.05 },
  ks33: { x: 19.05, y: 19.05 },
};

/** Side of the square switch body in millimetres. */
export const KEYBOARD_SWITCH_BODY_MM: Readonly<Record<KeyboardSwitch, number>> =
  {
    "choc-v1": 14,
    "choc-v2": 14,
    mx: 14,
    ks33: 14,
  };

export interface KeyboardLayoutSemantic {
  readonly name: string;
  readonly switch: KeyboardSwitch;
  /** Millimetres per unit along x, greater than zero. */
  readonly pitchX: number;
  /** Millimetres per unit along y, greater than zero. */
  readonly pitchY: number;
  /** Snap step as a fraction of a unit: 0 < grid <= 1. */
  readonly grid: number;
  readonly mirror: KeyboardMirrorMode;
  /** Millimetres between this layout's right edge and the ghost half. */
  readonly mirrorGap: number;
}

export interface KeyboardKeySemantic {
  /** Element id of the owning `keyboard.layout`. */
  readonly layout: string;
  readonly label: string;
  /** Key width in units, greater than zero. */
  readonly width: number;
  /** Key height in units, greater than zero. */
  readonly height: number;
  readonly row?: number;
  readonly column?: number;
  readonly role?: KeyboardKeyRole;
}
