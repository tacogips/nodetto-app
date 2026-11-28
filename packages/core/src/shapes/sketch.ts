import {
  DEFAULT_SKETCH_VIEWBOX_HEIGHT,
  DEFAULT_SKETCH_VIEWBOX_WIDTH,
  MIN_SKETCH_VIEWBOX,
  type Element,
  type FreehandPoint,
  type SketchPoint,
  type SketchPadStyle,
  type SketchSemantic,
} from "@nodetto/ir";
import {
  type Box,
  type Vec,
  boxCenter,
  rotatePoint,
  roundedBoxContains,
} from "../geometry.ts";
import {
  FREEHAND_BRUSH_PRESETS,
  pressureRangeForBrush,
} from "../freehand/presets.ts";
import { pressureStrokeOutline } from "../pressure-stroke.ts";
import { strokePath } from "../stroke-path.ts";
import type { ShapeUtil } from "../shape-util.ts";

export const DEFAULT_SKETCH_WIDTH = 320;
export const DEFAULT_SKETCH_HEIGHT = 220;
export const SKETCH_HEADER_HEIGHT = 24;
export const SKETCH_PAD_STEP = 24;

export function sketchViewBox(element: Element) {
  const semantic = element.semantic as SketchSemantic;
  return {
    width: Math.max(
      MIN_SKETCH_VIEWBOX,
      semantic.viewBoxWidth ?? DEFAULT_SKETCH_VIEWBOX_WIDTH,
    ),
    height: Math.max(
      MIN_SKETCH_VIEWBOX,
      semantic.viewBoxHeight ?? DEFAULT_SKETCH_VIEWBOX_HEIGHT,
    ),
  };
}
export function sketchPageToLocal(element: Element, box: Box, point: Vec): Vec {
  const p = rotatePoint(point, boxCenter(box), -(element.visual.rotation ?? 0));
  const view = sketchViewBox(element);
  return {
    x: ((p.x - box.x) * view.width) / box.width,
    y: ((p.y - box.y) * view.height) / box.height,
  };
}
export function sketchLocalToPage(element: Element, box: Box, point: Vec): Vec {
  const view = sketchViewBox(element);
  return rotatePoint(
    {
      x: box.x + (point.x * box.width) / view.width,
      y: box.y + (point.y * box.height) / view.height,
    },
    boxCenter(box),
    element.visual.rotation ?? 0,
  );
}
export function strokePointRuns(
  points: readonly SketchPoint[],
): FreehandPoint[][] {
  const runs: FreehandPoint[][] = [];
  let run: FreehandPoint[] = [];
  for (const point of points) {
    if (point.break && run.length) {
      runs.push(run);
      run = [];
    }
    run.push(point);
  }
  if (run.length) runs.push(run);
  return runs;
}
export function sketchPadPatternSpec(style: SketchPadStyle | undefined) {
  switch (style) {
    case "ruled":
      return {
        width: 24,
        height: 24,
        kind: "line" as const,
        x1: 0,
        y1: 23.5,
        x2: 24,
        y2: 23.5,
      };
    case "grid":
      return {
        width: 24,
        height: 24,
        kind: "path" as const,
        d: "M24 0 H0 V24",
      };
    case "dots":
      return {
        width: 24,
        height: 24,
        kind: "circle" as const,
        cx: 12,
        cy: 12,
        r: 1.2,
      };
    default:
      return null;
  }
}
function computeGeometry(element: Element, box: Box) {
  const semantic = element.semantic as SketchSemantic;
  const view = sketchViewBox(element);
  const sx = box.width / view.width;
  const sy = box.height / view.height;
  const map = (p: Vec) => ({ x: p.x * sx, y: p.y * sy });
  return semantic.strokes.map((stroke) => {
    const points = stroke.points.map((p) => ({
      ...p,
      ...map(p),
      ...(p.controlIn ? { controlIn: map(p.controlIn) } : {}),
      ...(p.controlOut ? { controlOut: map(p.controlOut) } : {}),
    }));
    const renderedWidth = Math.max(
      0.5,
      (stroke.width ?? FREEHAND_BRUSH_PRESETS[stroke.brush ?? "pen"].width) *
        Math.sqrt(sx * sy),
    );
    const pointRuns = strokePointRuns(points);
    const runs = pointRuns.map((run) => {
      const closed = stroke.closed === true && pointRuns.length === 1;
      return {
        points: run,
        closed,
        path: strokePath(run, closed),
        pressureOutline:
          stroke.brush === "highlighter"
            ? null
            : pressureStrokeOutline(
                run,
                closed,
                renderedWidth,
                0.5,
                stroke.brush === "marker"
                  ? pressureRangeForBrush(stroke.brush)
                  : undefined,
              ),
      };
    });
    return { stroke, points, renderedWidth, runs };
  });
}
type Geometry = ReturnType<typeof computeGeometry>;
const cache = new WeakMap<
  SketchSemantic["strokes"],
  {
    width: number;
    height: number;
    viewWidth: number;
    viewHeight: number;
    geometry: Geometry;
  }
>();
export function sketchGeometry(element: Element, box: Box): Geometry {
  const strokes = (element.semantic as SketchSemantic).strokes;
  const view = sketchViewBox(element);
  const cached = cache.get(strokes);
  if (
    cached &&
    cached.width === box.width &&
    cached.height === box.height &&
    cached.viewWidth === view.width &&
    cached.viewHeight === view.height
  )
    return cached.geometry;
  const geometry = computeGeometry(element, box);
  cache.set(strokes, {
    width: box.width,
    height: box.height,
    viewWidth: view.width,
    viewHeight: view.height,
    geometry,
  });
  return geometry;
}
export const sketchShapeUtil: ShapeUtil = {
  type: "draw.sketch",
  canResize: true,
  getBounds(element) {
    return {
      x: element.visual.x ?? 0,
      y: element.visual.y ?? 0,
      width: Math.max(24, element.visual.width ?? DEFAULT_SKETCH_WIDTH),
      height: Math.max(24, element.visual.height ?? DEFAULT_SKETCH_HEIGHT),
    };
  },
  hitTest(element, point, context) {
    const box = sketchShapeUtil.getBounds(element, context);
    return (
      box !== null &&
      roundedBoxContains(box, point, element.visual.style?.cornerRadius ?? 0)
    );
  },
  resize: (_element, box) => ({ visual: { ...box } }),
  defaultSemantic: () => ({
    strokes: [],
    viewBoxWidth: 320,
    viewBoxHeight: 220,
    padStyle: "plain",
  }),
  defaultVisual: () => ({
    x: 0,
    y: 0,
    width: 320,
    height: 220,
    style: { cornerRadius: 8 },
  }),
};
