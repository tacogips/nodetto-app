// Keyboard layout and key definitions.

import { checkEnum, checkNumber, checkObject, checkString } from "../checks.ts";
import { error, type ValidationIssue } from "../issues.ts";
import {
  KEYBOARD_KEY_ROLES,
  KEYBOARD_MIRROR_MODES,
  KEYBOARD_SWITCHES,
} from "../semantics/keyboard.ts";
import {
  noReferences,
  refFields,
  type ElementTypeDefinition,
} from "./definition.ts";

function checkPositive(
  out: ValidationIssue[],
  value: unknown,
  path: string,
): void {
  if (checkNumber(out, value, path) && (value as number) <= 0)
    out.push(error("value.positive", path, "must be greater than 0"));
}

export const KEYBOARD_LAYOUT: ElementTypeDefinition = {
  type: "keyboard.layout",
  category: "node",
  keyOrder: {
    keys: ["name", "switch", "pitchX", "pitchY", "grid", "mirror", "mirrorGap"],
  },
  onReferenceDeleted: "detach",
  references: noReferences,
  validateSemantic(semantic, path) {
    const out: ValidationIssue[] = [];
    if (!checkObject(out, semantic, path)) return out;
    checkString(out, semantic["name"], `${path}.name`, { allowEmpty: true });
    checkEnum(out, semantic["switch"], `${path}.switch`, KEYBOARD_SWITCHES);
    checkPositive(out, semantic["pitchX"], `${path}.pitchX`);
    checkPositive(out, semantic["pitchY"], `${path}.pitchY`);
    const grid = semantic["grid"];
    if (
      checkNumber(out, grid, `${path}.grid`) &&
      ((grid as number) <= 0 || (grid as number) > 1)
    )
      out.push(
        error(
          "value.range",
          `${path}.grid`,
          "must be greater than 0 and at most 1",
        ),
      );
    checkEnum(out, semantic["mirror"], `${path}.mirror`, KEYBOARD_MIRROR_MODES);
    checkNumber(out, semantic["mirrorGap"], `${path}.mirrorGap`, { min: 0 });
    return out;
  },
};

export const KEYBOARD_KEY: ElementTypeDefinition = {
  type: "keyboard.key",
  category: "node",
  keyOrder: {
    keys: ["layout", "label", "width", "height", "row", "column", "role"],
  },
  onReferenceDeleted: "cascade",
  references: (semantic) => refFields(semantic, ["layout"]),
  validateSemantic(semantic, path) {
    const out: ValidationIssue[] = [];
    if (!checkObject(out, semantic, path)) return out;
    checkString(out, semantic["layout"], `${path}.layout`);
    checkString(out, semantic["label"], `${path}.label`, { allowEmpty: true });
    checkPositive(out, semantic["width"], `${path}.width`);
    checkPositive(out, semantic["height"], `${path}.height`);
    checkNumber(out, semantic["row"], `${path}.row`, {
      optional: true,
      integer: true,
      min: 0,
    });
    checkNumber(out, semantic["column"], `${path}.column`, {
      optional: true,
      integer: true,
      min: 0,
    });
    checkEnum(out, semantic["role"], `${path}.role`, KEYBOARD_KEY_ROLES, {
      optional: true,
    });
    return out;
  },
};

export const KEYBOARD_DEFINITIONS: readonly ElementTypeDefinition[] = [
  KEYBOARD_LAYOUT,
  KEYBOARD_KEY,
];
