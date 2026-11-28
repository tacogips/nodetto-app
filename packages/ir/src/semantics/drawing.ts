// Freehand, vector path, geometric shape, text, review comment and
// typography payloads.

import type {
  ElementId,
  FontFeatureSetting,
  FontVariationAxis,
  BlendMode,
} from "../types.ts";

export const GEO_KINDS = [
  "rect",
  "ellipse",
  "diamond",
  "triangle",
  "hexagon",
  "parallelogram",
  "cylinder",
  "star",
  "trapezoid",
  "pentagon",
  "octagon",
  "cross",
  "arrow",
  "chevron",
  "cloud",
  "callout",
  "note",
  "cube",
  "document",
  "manual-input",
  "delay",
  "predefined-process",
  "internal-storage",
  "off-page",
  "card",
  "tape",
  "stored-data",
  "display",
  "loop-limit",
  "collate",
  "sort",
  "summing-junction",
  "or",
  "multi-document",
  "direct-data",
  "sequential-data",
  "double-arrow",
  "right-triangle",
  "person",
  "package",
  "actor",
] as const;
export type GeoKind = (typeof GEO_KINDS)[number];

export const TEXT_MARK_KINDS = [
  "bold",
  "italic",
  "code",
  "strike",
  "underline",
  "link",
] as const;
export type TextMarkKind = (typeof TEXT_MARK_KINDS)[number];

/** Raw input sample; variable-width outline geometry remains derived. */
export interface FreehandPoint {
  readonly x: number;
  readonly y: number;
  readonly pressure?: number;
  readonly controlIn?: { readonly x: number; readonly y: number };
  readonly controlOut?: { readonly x: number; readonly y: number };
}

export const FREEHAND_BRUSHES = ["pen", "marker", "highlighter"] as const;
export type FreehandBrush = (typeof FREEHAND_BRUSHES)[number];
export const SKETCH_PAD_STYLES = ["plain", "ruled", "grid", "dots"] as const;
export type SketchPadStyle = (typeof SKETCH_PAD_STYLES)[number];
export const MAX_SKETCH_STROKES = 512;
export const MAX_SKETCH_POINTS = 20000;
export const MIN_SKETCH_VIEWBOX = 1;
export const DEFAULT_SKETCH_VIEWBOX_WIDTH = 320;
export const DEFAULT_SKETCH_VIEWBOX_HEIGHT = 220;
export const MIN_SKETCH_STROKE_WIDTH = 0.1;

export interface SketchPoint extends FreehandPoint {
  readonly break?: boolean;
}
export interface SketchStroke {
  readonly id: string;
  readonly points: readonly SketchPoint[];
  readonly closed?: boolean;
  readonly brush?: FreehandBrush;
  readonly color?: string;
  readonly width?: number;
  readonly opacity?: number;
  readonly blendMode?: BlendMode;
  readonly smoothing?: number;
  readonly streamline?: number;
}
export interface SketchSemantic {
  readonly label?: string;
  readonly viewBoxWidth?: number;
  readonly viewBoxHeight?: number;
  readonly padStyle?: SketchPadStyle;
  readonly strokes: readonly SketchStroke[];
}

export interface FreehandSemantic {
  readonly points: readonly FreehandPoint[];
  readonly closed?: boolean;
  readonly brush?: FreehandBrush;
  readonly smoothing?: number;
  readonly streamline?: number;
}

export const PATH_FILL_RULES = ["nonzero", "evenodd"] as const;
export type PathFillRule = (typeof PATH_FILL_RULES)[number];

/** Most contours and points one `draw.path` element may hold. */
export const MAX_PATH_CONTOURS = 1024;
export const MAX_PATH_POINTS = 20000;

/** One editable contour in a compound vector path. */
export interface PathContour {
  readonly points: readonly FreehandPoint[];
  /** False is an open stroke with no fill; absent or true is closed. */
  readonly closed?: boolean;
}

/** Portable vector geometry supporting holes and disconnected islands. */
export interface PathSemantic {
  readonly name?: string;
  readonly contours: readonly PathContour[];
  readonly fillRule: PathFillRule;
}

export interface GeoShapeSemantic {
  readonly geo: GeoKind;
  readonly label?: string;
}

/** Offsets are UTF-16 code unit indices into `text`, half-open [start, end). */
export interface TextMark {
  readonly start: number;
  readonly end: number;
  readonly kind: TextMarkKind;
  readonly href?: string;
}

export interface TextNoteSemantic {
  readonly text: string;
  readonly marks?: readonly TextMark[];
}

export interface ReviewCommentMessage {
  /** Stable identity keeps replies mergeable in collaborative documents. */
  readonly id: string;
  readonly author: string;
  readonly body: string;
  /** ISO-8601 timestamp supplied by the authoring client. */
  readonly createdAt: string;
}

/** A page-space review thread. Its visual x/y is the durable pin position. */
export interface ReviewCommentSemantic {
  /** Optional contextual layer; deleting it detaches rather than loses feedback. */
  readonly target?: ElementId;
  readonly resolved?: boolean;
  readonly messages: readonly ReviewCommentMessage[];
}

/** Complete reusable typography; applying one produces deterministic literals. */
export interface TypographyStyleValue {
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly fontWeight: number;
  readonly fontStyle: "normal" | "italic";
  readonly fontVariations?: readonly FontVariationAxis[];
  readonly fontFeatures?: readonly FontFeatureSetting[];
  readonly lineHeight: number;
  readonly letterSpacing: number;
  readonly textAlign: "start" | "middle" | "end";
  readonly textDecoration:
    | "none"
    | "underline"
    | "line-through"
    | "underline line-through";
  readonly verticalAlign: "top" | "middle" | "bottom";
}

export interface TextStyleSemantic {
  readonly name: string;
  readonly value: TypographyStyleValue;
}
