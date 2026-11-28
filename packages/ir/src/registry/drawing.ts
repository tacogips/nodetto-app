// Freehand strokes, vector paths, geometric shapes, text notes, review
// comments and reusable text styles.

import {
  checkArray,
  checkBoolean,
  checkEnum,
  checkFontSettings,
  checkNumber,
  checkObject,
  checkString,
} from "../checks.ts";
import { error, warning, type ValidationIssue } from "../issues.ts";
import {
  FREEHAND_BRUSHES,
  SKETCH_PAD_STYLES,
  MAX_SKETCH_STROKES,
  MAX_SKETCH_POINTS,
  MIN_SKETCH_VIEWBOX,
  MIN_SKETCH_STROKE_WIDTH,
  GEO_KINDS,
  MAX_PATH_CONTOURS,
  MAX_PATH_POINTS,
  PATH_FILL_RULES,
  TEXT_MARK_KINDS,
} from "../semantics.ts";
import { BLEND_MODES } from "../types.ts";
import {
  noReferences,
  refFields,
  type ElementTypeDefinition,
} from "./definition.ts";

function validateFreehandPoint(
  out: ValidationIssue[],
  point: unknown,
  at: string,
): void {
  if (!checkObject(out, point, at)) return;
  checkNumber(out, point["x"], `${at}.x`);
  checkNumber(out, point["y"], `${at}.y`);
  checkNumber(out, point["pressure"], `${at}.pressure`, { optional: true });
  for (const field of ["controlIn", "controlOut"]) {
    const control = point[field];
    if (control !== undefined && checkObject(out, control, `${at}.${field}`)) {
      checkNumber(out, control["x"], `${at}.${field}.x`);
      checkNumber(out, control["y"], `${at}.${field}.y`);
    }
  }
}

function validateBrush(
  out: ValidationIssue[],
  semantic: Record<string, unknown>,
  path: string,
): void {
  checkEnum(out, semantic["brush"], `${path}.brush`, FREEHAND_BRUSHES, {
    optional: true,
  });
  for (const field of ["smoothing", "streamline"]) {
    checkUnitNumber(out, semantic[field], `${path}.${field}`);
  }
}
function checkUnitNumber(
  out: ValidationIssue[],
  value: unknown,
  path: string,
): void {
  if (
    checkNumber(out, value, path, { optional: true, min: 0 }) &&
    typeof value === "number" &&
    value > 1
  )
    out.push(error("value.max", path, "must not exceed 1"));
}

export const DRAW_FREEHAND: ElementTypeDefinition = {
  type: "draw.freehand",
  category: "annotation",
  keyOrder: {
    keys: ["points", "closed", "brush", "smoothing", "streamline"],
    children: {
      points: {
        keys: ["x", "y", "pressure", "controlIn", "controlOut"],
        coordinates: ["x", "y"],
        children: {
          controlIn: { keys: ["x", "y"], coordinates: ["x", "y"] },
          controlOut: { keys: ["x", "y"], coordinates: ["x", "y"] },
        },
      },
    },
  },
  onReferenceDeleted: "detach",
  references: noReferences,
  validateSemantic(semantic, path) {
    const out: ValidationIssue[] = [];
    if (!checkObject(out, semantic, path)) {
      return out;
    }
    const points = semantic["points"];
    validateBrush(out, semantic, path);
    checkBoolean(out, semantic["closed"], `${path}.closed`, { optional: true });
    if (!checkArray(out, points, `${path}.points`)) {
      return out;
    }
    for (const [i, point] of points.entries()) {
      const at = `${path}.points[${i}]`;
      validateFreehandPoint(out, point, at);
    }
    return out;
  },
};

export const DRAW_SKETCH: ElementTypeDefinition = {
  type: "draw.sketch",
  category: "node",
  onReferenceDeleted: "detach",
  references: noReferences,
  keyOrder: {
    keys: ["label", "viewBoxWidth", "viewBoxHeight", "padStyle", "strokes"],
    coordinates: ["viewBoxWidth", "viewBoxHeight"],
    children: {
      strokes: {
        keys: [
          "id",
          "points",
          "closed",
          "brush",
          "color",
          "width",
          "opacity",
          "blendMode",
          "smoothing",
          "streamline",
        ],
        children: {
          points: {
            keys: ["x", "y", "pressure", "controlIn", "controlOut", "break"],
            coordinates: ["x", "y"],
            children: {
              controlIn: { keys: ["x", "y"], coordinates: ["x", "y"] },
              controlOut: { keys: ["x", "y"], coordinates: ["x", "y"] },
            },
          },
        },
      },
    },
  },
  validateSemantic(semantic, path) {
    const out: ValidationIssue[] = [];
    if (!checkObject(out, semantic, path)) return out;
    checkString(out, semantic["label"], `${path}.label`, {
      optional: true,
      allowEmpty: true,
    });
    for (const field of ["viewBoxWidth", "viewBoxHeight"]) {
      checkNumber(out, semantic[field], `${path}.${field}`, {
        optional: true,
        min: MIN_SKETCH_VIEWBOX,
      });
    }
    checkEnum(
      out,
      semantic["padStyle"],
      `${path}.padStyle`,
      SKETCH_PAD_STYLES,
      { optional: true },
    );
    const strokes = semantic["strokes"];
    if (!checkArray(out, strokes, `${path}.strokes`)) return out;
    const ids = new Set<string>();
    let total = 0;
    for (const [i, stroke] of strokes.entries()) {
      const at = `${path}.strokes[${i}]`;
      if (!checkObject(out, stroke, at)) continue;
      if (
        checkString(out, stroke["id"], `${at}.id`) &&
        typeof stroke["id"] === "string"
      ) {
        if (ids.has(stroke["id"]))
          out.push(
            error(
              "sketch.strokeDuplicate",
              `${at}.id`,
              "stroke ids must be unique",
            ),
          );
        ids.add(stroke["id"]);
      }
      checkBoolean(out, stroke["closed"], `${at}.closed`, { optional: true });
      validateBrush(out, stroke, at);
      checkString(out, stroke["color"], `${at}.color`, { optional: true });
      checkNumber(out, stroke["width"], `${at}.width`, {
        optional: true,
        min: MIN_SKETCH_STROKE_WIDTH,
      });
      checkUnitNumber(out, stroke["opacity"], `${at}.opacity`);
      checkEnum(out, stroke["blendMode"], `${at}.blendMode`, BLEND_MODES, {
        optional: true,
      });
      const points = stroke["points"];
      if (!checkArray(out, points, `${at}.points`)) continue;
      total += points.length;
      if (points.length === 0)
        out.push(
          error(
            "sketch.points",
            `${at}.points`,
            "a stroke requires at least one point",
          ),
        );
      for (const [j, point] of points.entries()) {
        const pointPath = `${at}.points[${j}]`;
        validateFreehandPoint(out, point, pointPath);
        if (
          point !== null &&
          typeof point === "object" &&
          !Array.isArray(point)
        )
          checkBoolean(
            out,
            (point as Record<string, unknown>)["break"],
            `${pointPath}.break`,
            { optional: true },
          );
      }
    }
    if (strokes.length > MAX_SKETCH_STROKES || total > MAX_SKETCH_POINTS)
      out.push(
        warning(
          "sketch.capacityExceeded",
          `${path}.strokes`,
          "sketch exceeds local authoring capacity",
        ),
      );
    return out;
  },
};

export const DRAW_PATH: ElementTypeDefinition = {
  type: "draw.path",
  category: "annotation",
  keyOrder: {
    keys: ["name", "contours", "fillRule"],
    children: {
      contours: {
        keys: ["points", "closed"],
        children: {
          points: {
            keys: ["x", "y", "pressure", "controlIn", "controlOut"],
            coordinates: ["x", "y"],
            children: {
              controlIn: { keys: ["x", "y"], coordinates: ["x", "y"] },
              controlOut: { keys: ["x", "y"], coordinates: ["x", "y"] },
            },
          },
        },
      },
    },
  },
  onReferenceDeleted: "detach",
  references: noReferences,
  validateSemantic(semantic, path) {
    const out: ValidationIssue[] = [];
    if (!checkObject(out, semantic, path)) return out;
    checkString(out, semantic["name"], `${path}.name`, { optional: true });
    checkEnum(out, semantic["fillRule"], `${path}.fillRule`, PATH_FILL_RULES);
    const contours = semantic["contours"];
    if (!checkArray(out, contours, `${path}.contours`)) return out;
    if (contours.length === 0 || contours.length > MAX_PATH_CONTOURS)
      out.push(
        error(
          "path.contours",
          `${path}.contours`,
          `expected between 1 and ${MAX_PATH_CONTOURS} contours`,
        ),
      );
    let total = 0;
    for (const [contourIndex, contour] of contours.entries()) {
      const contourPath = `${path}.contours[${contourIndex}]`;
      if (!checkObject(out, contour, contourPath)) continue;
      checkBoolean(out, contour["closed"], `${contourPath}.closed`, {
        optional: true,
      });
      const points = contour["points"];
      if (!checkArray(out, points, `${contourPath}.points`)) continue;
      total += points.length;
      const open = contour["closed"] === false;
      if (points.length < (open ? 2 : 3))
        out.push(
          error(
            "path.points",
            `${contourPath}.points`,
            open
              ? "an open contour requires at least two points"
              : "a closed contour requires at least three points",
          ),
        );
      for (const [pointIndex, point] of points.entries()) {
        const at = `${contourPath}.points[${pointIndex}]`;
        validateFreehandPoint(out, point, at);
      }
    }
    if (total > MAX_PATH_POINTS)
      out.push(
        error(
          "path.points",
          `${path}.contours`,
          `a compound path may contain at most ${MAX_PATH_POINTS} points`,
        ),
      );
    return out;
  },
};

export const SHAPE_GEO: ElementTypeDefinition = {
  type: "shape.geo",
  category: "node",
  keyOrder: { keys: ["geo", "label"] },
  onReferenceDeleted: "detach",
  references: noReferences,
  validateSemantic(semantic, path) {
    const out: ValidationIssue[] = [];
    if (checkObject(out, semantic, path)) {
      checkEnum(out, semantic["geo"], `${path}.geo`, GEO_KINDS);
      checkString(out, semantic["label"], `${path}.label`, {
        optional: true,
        allowEmpty: true,
      });
    }
    return out;
  },
};

export const TEXT_NOTE: ElementTypeDefinition = {
  type: "text.note",
  category: "annotation",
  keyOrder: {
    keys: ["text", "marks"],
    children: { marks: { keys: ["start", "end", "kind", "href"] } },
  },
  onReferenceDeleted: "detach",
  references: noReferences,
  validateSemantic(semantic, path) {
    const out: ValidationIssue[] = [];
    if (!checkObject(out, semantic, path)) {
      return out;
    }
    const textOk = checkString(out, semantic["text"], `${path}.text`, {
      allowEmpty: true,
    });
    const length = textOk ? (semantic["text"] as string).length : undefined;
    const marks = semantic["marks"];
    if (marks === undefined) {
      return out;
    }
    if (!checkArray(out, marks, `${path}.marks`)) {
      return out;
    }
    for (const [i, mark] of marks.entries()) {
      const at = `${path}.marks[${i}]`;
      if (!checkObject(out, mark, at)) {
        continue;
      }
      const startOk = checkNumber(out, mark["start"], `${at}.start`, {
        integer: true,
        min: 0,
      });
      const endOk = checkNumber(out, mark["end"], `${at}.end`, {
        integer: true,
        min: 0,
      });
      const kindOk = checkEnum(
        out,
        mark["kind"],
        `${at}.kind`,
        TEXT_MARK_KINDS,
      );
      const hrefOk = checkString(out, mark["href"], `${at}.href`, {
        optional: true,
      });
      if (!startOk || !endOk) {
        continue;
      }
      const start = mark["start"] as number;
      const end = mark["end"] as number;
      if (end < start) {
        out.push({
          severity: "error",
          code: "range.inverted",
          path: at,
          message: "mark end must not precede mark start",
        });
      }
      if (end === start) {
        out.push({
          severity: "error",
          code: "range.empty",
          path: at,
          message: "mark range must contain at least one character",
        });
      }
      if (length !== undefined && end > length) {
        out.push({
          severity: "error",
          code: "range.overflow",
          path: `${at}.end`,
          message: `mark end ${end} exceeds text length ${length}`,
        });
      }
      if (kindOk && mark["kind"] === "link" && mark["href"] === undefined) {
        out.push({
          severity: "error",
          code: "field.missing",
          path: `${at}.href`,
          message: "link marks require a destination",
        });
      }
      if (
        kindOk &&
        hrefOk &&
        mark["kind"] !== "link" &&
        mark["href"] !== undefined
      ) {
        out.push({
          severity: "error",
          code: "field.unexpected",
          path: `${at}.href`,
          message: "only link marks may carry a destination",
        });
      }
    }
    return out;
  },
};

export const REVIEW_COMMENT: ElementTypeDefinition = {
  type: "review.comment",
  category: "resource",
  keyOrder: {
    keys: ["target", "resolved", "messages"],
    children: { messages: { keys: ["id", "author", "body", "createdAt"] } },
  },
  onReferenceDeleted: "detach",
  references: (semantic) => refFields(semantic, ["target"]),
  validateSemantic(semantic, path) {
    const out: ValidationIssue[] = [];
    if (!checkObject(out, semantic, path)) return out;
    checkString(out, semantic["target"], `${path}.target`, { optional: true });
    checkBoolean(out, semantic["resolved"], `${path}.resolved`, {
      optional: true,
    });
    const messages = semantic["messages"];
    if (!checkArray(out, messages, `${path}.messages`)) return out;
    if (messages.length === 0)
      out.push(
        error(
          "comment.empty",
          `${path}.messages`,
          "a comment thread needs a message",
        ),
      );
    const ids = new Set<string>();
    for (const [index, message] of messages.entries()) {
      const at = `${path}.messages[${index}]`;
      if (!checkObject(out, message, at)) continue;
      for (const field of ["id", "author", "body", "createdAt"] as const)
        checkString(out, message[field], `${at}.${field}`);
      if (typeof message["id"] === "string") {
        if (ids.has(message["id"]))
          out.push(
            error(
              "comment.messageDuplicate",
              `${at}.id`,
              "message ids must be unique within a thread",
            ),
          );
        ids.add(message["id"]);
      }
      if (
        typeof message["createdAt"] === "string" &&
        !Number.isFinite(Date.parse(message["createdAt"]))
      )
        out.push(
          error(
            "comment.timestamp",
            `${at}.createdAt`,
            "expected an ISO-8601 timestamp",
          ),
        );
    }
    return out;
  },
};

export const TEXT_STYLE: ElementTypeDefinition = {
  type: "design.text-style",
  category: "resource",
  keyOrder: {
    keys: ["name", "value"],
    children: {
      value: {
        keys: [
          "fontFamily",
          "fontSize",
          "fontWeight",
          "fontStyle",
          "fontVariations",
          "fontFeatures",
          "lineHeight",
          "letterSpacing",
          "textAlign",
          "textDecoration",
          "verticalAlign",
        ],
        children: {
          fontVariations: { keys: ["tag", "value"] },
          fontFeatures: { keys: ["tag", "value"] },
        },
      },
    },
  },
  onReferenceDeleted: "detach",
  references: noReferences,
  validateSemantic(semantic, path) {
    const out: ValidationIssue[] = [];
    if (!checkObject(out, semantic, path)) return out;
    checkString(out, semantic["name"], `${path}.name`);
    const value = semantic["value"];
    if (!checkObject(out, value, `${path}.value`)) return out;
    checkString(out, value["fontFamily"], `${path}.value.fontFamily`);
    checkNumber(out, value["fontSize"], `${path}.value.fontSize`, { min: 1 });
    checkNumber(out, value["fontWeight"], `${path}.value.fontWeight`, {
      min: 1,
    });
    if (typeof value["fontWeight"] === "number" && value["fontWeight"] > 1000)
      out.push(
        error("value.max", `${path}.value.fontWeight`, "must not exceed 1000"),
      );
    checkEnum(out, value["fontStyle"], `${path}.value.fontStyle`, [
      "normal",
      "italic",
    ]);
    checkFontSettings(
      out,
      value["fontVariations"],
      `${path}.value.fontVariations`,
      { optional: true },
    );
    checkFontSettings(
      out,
      value["fontFeatures"],
      `${path}.value.fontFeatures`,
      { optional: true, integer: true },
    );
    checkNumber(out, value["lineHeight"], `${path}.value.lineHeight`, {
      min: 0.1,
    });
    checkNumber(out, value["letterSpacing"], `${path}.value.letterSpacing`);
    checkEnum(out, value["textAlign"], `${path}.value.textAlign`, [
      "start",
      "middle",
      "end",
    ]);
    checkEnum(out, value["textDecoration"], `${path}.value.textDecoration`, [
      "none",
      "underline",
      "line-through",
      "underline line-through",
    ]);
    checkEnum(out, value["verticalAlign"], `${path}.value.verticalAlign`, [
      "top",
      "middle",
      "bottom",
    ]);
    return out;
  },
};
