// Diagram IR: canonical semantic + visual data model.
// See the product design (nodetto-cloud repo), section 5.1.
//
// This module is runtime-agnostic: no DOM, no framework imports.

import type { PageFlow } from "./semantics/document.ts";
import type { AccessibilityMetadata } from "./accessibility.ts";
import { CAD_PAGE_KIND } from "./cad.ts";

/** Identifier of a {@link Document}. ULIDs in practice; any non-empty string parses. */
export type DocId = string;
/** Identifier of a {@link Page}, unique within a document. */
export type PageId = string;
/** Identifier of an {@link Element}, unique within a document and stable across renames. */
export type ElementId = string;

/**
 * Fractional index key (jittered lexicographic ordering key). Used for
 * z-order on every element and for the time axis of sequence diagrams.
 */
export type FractionalIndex = string;

/**
 * A page kind selects the default tool palette. CAD shapes are exclusive
 * to CAD pages, which accept only CAD shapes and shared resources.
 */
export const PAGE_KINDS = [
  "freeform",
  "erd",
  "uml",
  "sequence",
  "state",
  "flowchart",
  "architecture",
  "bpmn",
  "breadboard",
  "pcb",
  "freehand",
  CAD_PAGE_KIND,
] as const;

export type PageKind = (typeof PAGE_KINDS)[number];

/**
 * An editing mode chooses the tool palette shown while a page is open. A page
 * remembers its own mode, so switching pages switches the palette too.
 * Editing modes do not restrict which element types may live on the page.
 */
export const PAGE_MODES = [
  "flow",
  "freehand",
  "app",
  "web",
  "erd",
  "class",
  "component",
  "usecase",
  "sequence",
  "state",
  "flowchart",
  "bpmn",
  "breadboard",
  "pcb",
  "cad3d",
  "all",
] as const;

export type PageMode = (typeof PAGE_MODES)[number];

/** Pages of these kinds always open in their own mode. */
const DEDICATED_PAGE_MODES: Readonly<Partial<Record<string, PageMode>>> = {
  bpmn: "bpmn",
  breadboard: "breadboard",
  pcb: "pcb",
  cad3d: "cad3d",
};

/** Notation pages open in their notation's mode until another is chosen. */
const KIND_PAGE_MODES: Readonly<Partial<Record<string, PageMode>>> = {
  freehand: "freehand",
  erd: "erd",
  uml: "class",
  sequence: "sequence",
  state: "state",
  flowchart: "flowchart",
};

/**
 * The mode a page opens in: a dedicated page's own mode, then the mode chosen
 * on the page, then its kind's notation. Undefined means the app's default.
 */
export function pageModeOf(
  page: Pick<Page, "kind" | "mode">,
): PageMode | undefined {
  if (page.kind === CAD_PAGE_KIND) return "cad3d";
  if (page.mode === "freehand") return "freehand";
  return (
    DEDICATED_PAGE_MODES[page.kind] ??
    (page.mode === "cad3d" ? undefined : page.mode) ??
    KIND_PAGE_MODES[page.kind]
  );
}

/**
 * Unknown fields carried through a parse/serialize round trip untouched.
 * Forward compatibility: a newer writer may add fields this build does not
 * model, and reserializing must not drop them.
 */
export type Extensions = Readonly<Record<string, unknown>>;

/** Visual style. All fields optional; unknown fields survive in `extensions`. */
export interface GradientStop {
  /** Position along the gradient, from 0 to 1. */
  readonly offset: number;
  readonly color: string;
  readonly opacity?: number;
}

export type FillGradient =
  | {
      readonly type: "linear";
      /** Clockwise CSS angle in degrees; zero points upward. */
      readonly angle: number;
      readonly stops: readonly GradientStop[];
    }
  | {
      readonly type: "radial";
      /** Normalized object-bounding-box center and radius. */
      readonly centerX: number;
      readonly centerY: number;
      readonly radius: number;
      readonly stops: readonly GradientStop[];
    }
  | {
      readonly type: "angular";
      /** Normalized center; angle is the clockwise zero-stop direction. */
      readonly centerX: number;
      readonly centerY: number;
      readonly angle: number;
      readonly stops: readonly GradientStop[];
    }
  | {
      readonly type: "diamond";
      /** Normalized center and radius, rotated clockwise by `angle`. */
      readonly centerX: number;
      readonly centerY: number;
      readonly radius: number;
      readonly angle: number;
      readonly stops: readonly GradientStop[];
    };

export interface DropShadowEffect {
  readonly type: "drop-shadow";
  readonly x: number;
  readonly y: number;
  /** Gaussian standard deviation in design pixels. */
  readonly blur: number;
  readonly color: string;
  readonly opacity: number;
  readonly enabled?: boolean;
}

export interface LayerBlurEffect {
  readonly type: "layer-blur";
  /** Gaussian standard deviation in design pixels. */
  readonly blur: number;
  readonly enabled?: boolean;
}

export interface BackgroundBlurEffect {
  readonly type: "background-blur";
  /** Gaussian standard deviation applied to pixels behind the layer. */
  readonly blur: number;
  readonly enabled?: boolean;
}

export type LayerEffect =
  | DropShadowEffect
  | LayerBlurEffect
  | BackgroundBlurEffect;

/** Portable layer compositing modes shared by CSS, SVG and native handoff. */
export const BLEND_MODES = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const;
export type BlendMode = (typeof BLEND_MODES)[number];

export interface CornerRadii {
  readonly topLeft: number;
  readonly topRight: number;
  readonly bottomRight: number;
  readonly bottomLeft: number;
}

export interface FontVariationAxis {
  /** Four-character OpenType variation tag, for example `wght` or `wdth`. */
  readonly tag: string;
  readonly value: number;
}

export interface FontFeatureSetting {
  /** Four-character OpenType feature tag, for example `liga` or `ss01`. */
  readonly tag: string;
  /** Zero disables; positive integers select or enable the feature. */
  readonly value: number;
}

export type TextResizeMode = "fixed" | "auto-width" | "auto-height";

export const STROKE_ALIGNS = ["inside", "center", "outside"] as const;
export type StrokeAlign = (typeof STROKE_ALIGNS)[number];
export interface StrokeSides {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
}

export interface VisualStyle {
  /** Ordered compositing effects. When present, supersedes legacy `shadow`. */
  readonly effects?: readonly LayerEffect[];
  /** Legacy single shadow retained for backward-compatible documents. */
  readonly shadow?: {
    readonly x: number;
    readonly y: number;
    /** Gaussian standard deviation in design pixels. */
    readonly blur: number;
    readonly color: string;
    readonly opacity: number;
  };
  readonly fill?: string;
  readonly accentColor?: string;
  readonly selectedColor?: string;
  /** Gradient body paint; `fill` remains its portable solid fallback. */
  readonly fillGradient?: FillGradient;
  readonly stroke?: string;
  /** Gradient outline paint; `stroke` remains its portable solid fallback. */
  readonly strokeGradient?: FillGradient;
  readonly strokeWidth?: number;
  readonly strokeAlign?: StrokeAlign;
  readonly strokeSides?: StrokeSides;
  /** Shape used at open stroke endpoints. SVG-compatible portable values. */
  readonly strokeCap?: "butt" | "round" | "square";
  /** Shape used where consecutive stroke segments meet. */
  readonly strokeJoin?: "miter" | "round" | "bevel";
  /** Ratio at which a miter join falls back to a bevel; defaults to 4. */
  readonly strokeMiterLimit?: number;
  /** Alternating painted/gap lengths. Overrides the legacy `dash` preset. */
  readonly strokeDashArray?: readonly number[];
  /** Phase within the resolved dash cycle, in design pixels. */
  readonly strokeDashOffset?: number;
  /** Box corners, or the bends of a connector's route. */
  readonly cornerRadius?: number;
  /** Independent circular corner radii; supersedes `cornerRadius`. */
  readonly cornerRadii?: CornerRadii;
  readonly dash?: "solid" | "dashed" | "dotted";
  /**
   * Connectors only: how this line crosses connectors painted beneath it,
   * with a small arc over them or a gap in the line. Omitted crosses flat.
   */
  readonly lineJumps?: "arc" | "gap";
  readonly opacity?: number;
  /** Composites this layer with the already-painted backdrop. */
  readonly blendMode?: BlendMode;
  readonly color?: string;
  readonly fontSize?: number;
  readonly fontFamily?: string;
  readonly fontWeight?: number;
  readonly fontStyle?: "normal" | "italic";
  readonly fontVariations?: readonly FontVariationAxis[];
  readonly fontFeatures?: readonly FontFeatureSetting[];
  /** Unitless multiplier of font size. */
  readonly lineHeight?: number;
  readonly letterSpacing?: number;
  readonly textAlign?: "start" | "middle" | "end";
  readonly textDecoration?:
    | "none"
    | "underline"
    | "line-through"
    | "underline line-through";
  readonly verticalAlign?: "top" | "middle" | "bottom";
  /** Enables vertical alignment for box labels. */
  readonly boxLabelAlign?: boolean;
  readonly extensions?: Extensions;
}

export type SlideSide = "left" | "right" | "top" | "bottom";
export type SlideMode = "auto" | "cut" | "fade";
export type SlideEnterEffect =
  | "auto"
  | "none"
  | "fade-in"
  | "draw-on"
  | "grow"
  | "scale-in"
  | "slide-in";
export type SlideExitEffect =
  | "auto"
  | "none"
  | "fade-out"
  | "undraw"
  | "scale-out"
  | "slide-out";
export type SlideLinkedMotion = "auto" | "cut" | "crossfade";
export interface SlideSettings {
  readonly mode?: SlideMode;
  readonly durationMs?: number;
  readonly stagger?: boolean;
}
export interface ElementAnimation {
  readonly enter?: SlideEnterEffect;
  readonly enterFrom?: SlideSide;
  readonly exit?: SlideExitEffect;
  readonly exitTo?: SlideSide;
  readonly linked?: SlideLinkedMotion;
  readonly delayMs?: number;
  readonly durationMs?: number;
  readonly order?: number;
  readonly slide?: SlideSettings;
}

/**
 * Presentation payload of an element. Everything is optional: derived
 * layouts (sequence diagrams) leave coordinates unset, and connectors carry
 * no box geometry at all.
 */
export interface Visual {
  /** BPMN label box in page units; renderers fall back to a default placement when absent. */
  readonly labelBounds?: LabelBounds;
  /** Opt-in tight Bézier frame; omitted preserves legacy control-hull mapping. */
  readonly strokeBounds?: "curve";
  /** Relative main-axis fill weight inside a fixed auto-layout parent; zero is fixed. */
  readonly layoutGrow?: number;
  /** Opt out of a parent frame's flow while retaining explicit membership. */
  readonly layoutPosition?: "absolute";
  /** Editor-only layer label, independent of visible/engineering semantics. */
  readonly layerName?: string;
  /** Linked palette colors; style retains a portable literal fallback. */
  readonly colorTokens?: Partial<
    Record<"fill" | "stroke" | "color", ElementId>
  >;
  /** Linked spacing, sizing, radius and typography measurements. */
  readonly numberTokens?: Partial<
    Record<
      | "width"
      | "height"
      | "minWidth"
      | "maxWidth"
      | "minHeight"
      | "maxHeight"
      | "cornerRadius"
      | "cornerTopLeft"
      | "cornerTopRight"
      | "cornerBottomRight"
      | "cornerBottomLeft"
      | "strokeWidth"
      | "fontSize"
      | "letterSpacing"
      | "gap"
      | "crossGap"
      | "padding"
      | "paddingTop"
      | "paddingRight"
      | "paddingBottom"
      | "paddingLeft",
      ElementId
    >
  >;
  /** Linked reusable typography style; literal style fields remain fallbacks. */
  readonly textStyle?: ElementId;
  /** Unique within a component definition; matches layers across variants. */
  readonly componentKey?: string;
  /** Shared by copies of one shape on several pages; drives slide transitions. */
  readonly linkId?: string;
  /** Authored slide animation settings. */
  readonly animation?: ElementAnimation;
  readonly horizontalConstraint?:
    | "start"
    | "end"
    | "center"
    | "stretch"
    | "scale";
  readonly verticalConstraint?:
    | "start"
    | "end"
    | "center"
    | "stretch"
    | "scale";
  /** Hidden layers remain in the document but are omitted from drawing/export. */
  readonly hidden?: boolean;
  /** Prevent direct editing; this is an editor affordance, not authorization. */
  readonly locked?: boolean;
  /** Pin this visual root to its prototype viewport while content scrolls. */
  readonly prototypeFixed?: boolean;
  /** Page-space x, in page units. */
  readonly x?: number;
  /** Page-space y, in page units. */
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  /** Lower/upper bounds for dimensions derived by auto layout. */
  readonly minWidth?: number;
  readonly maxWidth?: number;
  readonly minHeight?: number;
  readonly maxHeight?: number;
  /** Persistent width / height proportion used by resizing and layout. */
  readonly aspectRatio?: number;
  /** Text-note box sizing; omitted keeps the legacy fixed box. */
  readonly textResize?: TextResizeMode;
  /** Uniform text-note inset; omitted retains the legacy 8x6 inset. */
  readonly textPadding?: number;
  readonly textMeasure?: "proportional";
  readonly textTruncate?: "ellipsis";
  /**
   * Clockwise rotation in **degrees**, about the element's own centre.
   *
   * Degrees rather than radians so the 0.01 serialization rounding stays
   * imperceptible (0.01 degrees; 0.01 radians would be a visible 0.57
   * degrees) and so the file stays readable in a diff. Renderers convert.
   */
  readonly rotation?: number;
  /**
   * Mirror a geometric shape's outline left-right or top-bottom about its own
   * centre, before rotation. Labels stay readable and are never mirrored.
   */
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  readonly style?: VisualStyle;
  readonly extensions?: Extensions;
}

export interface LabelBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PageConnectorRouting {
  readonly routing: "straight" | "orthogonal";
  readonly routingAvoidObstacles?: boolean;
}

export interface SlideSize {
  readonly width: number;
  readonly height: number;
}

export interface SlideOrigin {
  readonly x: number;
  readonly y: number;
}

export interface Page {
  readonly id: PageId;
  readonly name: string;
  readonly kind: PageKind;
  /** Editing mode last chosen on this page; omitted follows the page kind. */
  readonly mode?: PageMode;
  /** Optional base62 fractional ordering key; legacy pages fall back to ID order. */
  readonly order?: FractionalIndex;
  /** Document-token mode used by elements on this page; omitted is Default. */
  readonly tokenMode?: string;
  /** Input syntax for ERD table definitions; omitted means PostgreSQL. */
  readonly sqlDialect?: "postgresql" | "mysql" | "sqlite";
  readonly connectorRouting?: PageConnectorRouting;
  /** Absent means shown in presentations. */
  readonly hiddenInPresentation?: boolean;
  readonly slideOrigin?: SlideOrigin;
  readonly pageFlow?: PageFlow;
  readonly extensions?: Extensions;
}

/**
 * An element is one semantic object on a page. `type` selects the registry
 * entry that gives `semantic` its shape; `visual` is presentation only.
 */
export interface Element<S = unknown> {
  readonly id: ElementId;
  readonly page: PageId;
  readonly type: string;
  readonly index: FractionalIndex;
  readonly semantic: S;
  readonly accessibility?: AccessibilityMetadata;
  readonly visual: Visual;
  readonly extensions?: Extensions;
}

/**
 * A JSONL record whose `kind` this build does not understand. Kept verbatim
 * so a round trip through an older reader is lossless.
 */
export interface UnknownRecord {
  readonly kind: string;
  readonly data: Readonly<Record<string, unknown>>;
}

/**
 * A whole diagram document.
 *
 * Note: the design's section 5.1 sketch lists only `pages`, but element
 * records are top-level in the JSONL format (section 6) and carry a `page`
 * back-reference, so the in-memory document owns a flat `elements` list.
 */
export interface Document {
  /** Absent means there is no explicit slide size. */
  readonly slideSize?: SlideSize;
  readonly schemaVersion: number;
  readonly id: DocId;
  readonly title: string;
  readonly pages: readonly Page[];
  readonly elements: readonly Element[];
  /** Records whose `kind` is not document/page/element, preserved verbatim. */
  readonly unknownRecords?: readonly UnknownRecord[];
  readonly extensions?: Extensions;
}

export function isPageMode(value: unknown): value is PageMode {
  return (
    typeof value === "string" &&
    (PAGE_MODES as readonly string[]).includes(value)
  );
}

export function isPageKind(value: unknown): value is PageKind {
  return (
    typeof value === "string" &&
    (PAGE_KINDS as readonly string[]).includes(value)
  );
}

/** True for plain JSON objects (not arrays, not null). */
export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Index a document's elements by page id, preserving input order. */
export function elementsByPage(document: Document): Map<PageId, Element[]> {
  const byPage = new Map<PageId, Element[]>();
  for (const page of document.pages) {
    byPage.set(page.id, []);
  }
  for (const element of document.elements) {
    const bucket = byPage.get(element.page);
    if (bucket) {
      bucket.push(element);
    } else {
      byPage.set(element.page, [element]);
    }
  }
  return byPage;
}
