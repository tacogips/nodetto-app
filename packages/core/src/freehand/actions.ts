import {
  MAX_SKETCH_POINTS,
  MAX_SKETCH_STROKES,
  MAX_PATH_CONTOURS,
  MAX_PATH_POINTS,
  getElementTypeDefinition,
  type Element,
  type ElementId,
  type FreehandPoint,
  type FreehandSemantic,
  type SketchSemantic,
  type SketchPoint,
  type SketchStroke,
} from "@nodetto/ir";
import type { Editor } from "../editor.ts";
import type { Command } from "../commands.ts";
import { layerEffects } from "../effects.ts";
import { boxCenter, rotatePoint, type Vec } from "../geometry.ts";
import { newElementId } from "../ids.ts";
import { freehandGeometry } from "../shapes/freehand.ts";
import { sketchGeometry, sketchShapeUtil } from "../shapes/sketch.ts";
import { resolvedStrokeDashArray } from "../stroke-dash.ts";
import { defaultOpacityOf } from "./presets.ts";

export type FreehandActionResult<T = ElementId> =
  | { readonly ok: true; readonly result: T }
  | {
      readonly ok: false;
      readonly code:
        | "not-found"
        | "locked"
        | "empty"
        | "unsupported-page"
        | "incompatible-paint"
        | "has-references"
        | "capacity-exceeded";
      readonly message: string;
    };
type Failure = Extract<FreehandActionResult, { ok: false }>;
const fail = (code: Failure["code"], message: string): Failure => ({
  ok: false,
  code,
  message,
});
const ok = <T>(result: T): FreehandActionResult<T> => ({ ok: true, result });
function get(
  editor: Editor,
  id: ElementId,
  type: string,
): FreehandActionResult<Element> {
  const element = editor.store.get(id);
  if (
    !element ||
    element.page !== editor.currentPageId ||
    element.type !== type
  )
    return fail("not-found", "Element not found on the current page.");
  if (editor.readOnly || editor.createShapeContext().isLocked?.(id))
    return fail("locked", "Element is locked.");
  return ok(element);
}
function hasCascadingReferrers(editor: Editor, element: Element): boolean {
  return editor.store.getPageElements(element.page).some((referrer) => {
    const def = getElementTypeDefinition(referrer.type);
    return (
      def?.onReferenceDeleted === "cascade" &&
      def.references(referrer.semantic).some((ref) => ref.id === element.id)
    );
  });
}
function mapPoint(point: FreehandPoint, map: (p: Vec) => Vec): FreehandPoint {
  return {
    ...point,
    ...map(point),
    ...(point.controlIn ? { controlIn: map(point.controlIn) } : {}),
    ...(point.controlOut ? { controlOut: map(point.controlOut) } : {}),
  };
}
function pointsBox(points: readonly FreehandPoint[]) {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of points)
    for (const q of [p, p.controlIn, p.controlOut])
      if (q) {
        minX = Math.min(minX, q.x);
        minY = Math.min(minY, q.y);
        maxX = Math.max(maxX, q.x);
        maxY = Math.max(maxY, q.y);
      }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}
export function appendSketchStroke(
  editor: Editor,
  id: ElementId,
  stroke: SketchStroke,
): FreehandActionResult<string> {
  const found = get(editor, id, "draw.sketch");
  if (!found.ok) return found;
  const semantic = found.result.semantic as SketchSemantic;
  if (
    semantic.strokes.length + 1 > MAX_SKETCH_STROKES ||
    semantic.strokes.reduce(
      (n, s) => n + s.points.length,
      stroke.points.length,
    ) > MAX_SKETCH_POINTS
  )
    return fail("capacity-exceeded", "Sketch capacity exceeded.");
  editor.apply([
    {
      type: "updateSemantic",
      id,
      semantic: { ...semantic, strokes: [...semantic.strokes, stroke] },
    },
  ]);
  return ok(stroke.id);
}
export function clearSketchStrokes(
  editor: Editor,
  id: ElementId,
): FreehandActionResult {
  const found = get(editor, id, "draw.sketch");
  if (!found.ok) return found;
  editor.apply([
    {
      type: "updateSemantic",
      id,
      semantic: { ...(found.result.semantic as SketchSemantic), strokes: [] },
    },
  ]);
  return ok(id);
}
function sketchRuns(editor: Editor, element: Element) {
  const box = sketchShapeUtil.getBounds(element, editor.createShapeContext());
  if (!box) return [];
  return sketchGeometry(element, box).flatMap(
    ({ stroke, renderedWidth, runs }) =>
      runs.map((run) => ({
        stroke,
        renderedWidth,
        closed: run.closed,
        points: run.points.map((p) =>
          mapPoint(p, (q) => ({ x: q.x + box.x, y: q.y + box.y })),
        ),
        rotation: element.visual.rotation ?? 0,
        center: boxCenter(box),
      })),
  );
}
function styleFor(stroke: SketchStroke, width: number) {
  return {
    ...(stroke.color !== undefined ? { stroke: stroke.color } : {}),
    strokeWidth: width,
    opacity: stroke.opacity ?? defaultOpacityOf(stroke.brush),
    ...(stroke.blendMode ? { blendMode: stroke.blendMode } : {}),
    fill: "none" as const,
    strokeCap: "round" as const,
    strokeJoin: "round" as const,
  };
}
export function canFlattenSketchToPath(
  editor: Editor,
  id: ElementId,
): FreehandActionResult {
  const found = get(editor, id, "draw.sketch");
  if (!found.ok) return found;
  if (!editor.canCreateOn(found.result.page, "draw.path"))
    return fail("unsupported-page", "Path is unavailable on this page.");
  const runs = sketchRuns(editor, found.result);
  if (!runs.length) return fail("empty", "Sketch has no strokes.");
  const first = runs[0];
  if (!first) return fail("empty", "Sketch has no strokes.");
  const paint = JSON.stringify(styleFor(first.stroke, first.renderedWidth));
  if (
    runs.some(
      (r) =>
        JSON.stringify(styleFor(r.stroke, r.renderedWidth)) !== paint ||
        (r.stroke.brush !== "highlighter" &&
          r.stroke.points.some((p) => p.pressure !== undefined)),
    )
  )
    return fail(
      "incompatible-paint",
      "Cannot flatten mixed-style or pressure-sensitive strokes into one vector path; explode to individual strokes first.",
    );
  if (
    runs.length > MAX_PATH_CONTOURS ||
    runs.reduce((n, r) => n + r.points.length, 0) > MAX_PATH_POINTS ||
    runs.some((r) => r.points.length < (r.closed ? 3 : 2))
  )
    return fail("capacity-exceeded", "Sketch cannot be represented as a path.");
  return ok(id);
}
export function flattenSketchToPath(
  editor: Editor,
  id: ElementId,
): FreehandActionResult {
  const check = canFlattenSketchToPath(editor, id);
  if (!check.ok) return check;
  const element = editor.store.get(id);
  if (!element) return fail("not-found", "Element not found.");
  const runs = sketchRuns(editor, element);
  const first = runs[0];
  if (!first) return fail("empty", "Sketch has no strokes.");
  const box = pointsBox(runs.flatMap((r) => r.points));
  const center = rotatePoint(boxCenter(box), first.center, first.rotation);
  const visual = {
    ...element.visual,
    x: center.x - box.width / 2,
    y: center.y - box.height / 2,
    width: box.width,
    height: box.height,
    style: styleFor(first.stroke, first.renderedWidth),
  };
  const contours = runs.map((r) => ({
    closed: r.closed,
    points: r.points.map((p) =>
      mapPoint(p, (q) => ({ x: q.x - box.x, y: q.y - box.y })),
    ),
  }));
  editor.apply([
    {
      type: "convertElement",
      id,
      elementType: "draw.path",
      semantic: { contours, fillRule: "nonzero" },
      visual,
    },
  ]);
  return ok(id);
}
export function convertSketchToFreehand(
  editor: Editor,
  id: ElementId,
): FreehandActionResult<readonly ElementId[]> {
  const found = get(editor, id, "draw.sketch");
  if (!found.ok) return found;
  const element = found.result;
  if (!editor.canCreateOn(element.page, "draw.freehand"))
    return fail("unsupported-page", "Freehand is unavailable on this page.");
  const runs = sketchRuns(editor, element);
  if (!runs.length) return fail("empty", "Sketch has no strokes.");
  if (runs.length > 1 && hasCascadingReferrers(editor, element))
    return fail(
      "has-references",
      "Disconnect edges before exploding multiple strokes.",
    );
  const ids = runs.map(() => (runs.length === 1 ? id : newElementId()));
  const containers = editor.store
    .getPageElements(element.page)
    .filter((candidate) => {
      if (candidate.type !== "frame" && candidate.type !== "group")
        return false;
      const semantic = candidate.semantic as {
        memberIds?: readonly ElementId[];
      };
      return semantic.memberIds?.includes(id);
    });
  if (
    runs.length > 1 &&
    containers.some((container) =>
      editor.createShapeContext().isLocked?.(container.id),
    )
  )
    return fail("locked", "Containing frame or group is locked.");
  const commands: Command[] = runs.map((run, i) => {
    const box = pointsBox(run.points);
    const center = rotatePoint(boxCenter(box), run.center, run.rotation);
    const visual = {
      x: center.x - box.width / 2,
      y: center.y - box.height / 2,
      width: box.width,
      height: box.height,
      rotation: run.rotation,
      style: styleFor(run.stroke, run.renderedWidth),
    };
    const semantic = {
      points: run.points.map((point) => {
        const { break: _break, ...p } = point as SketchPoint;
        return p;
      }),
      closed: run.closed,
      brush: run.stroke.brush,
      smoothing: run.stroke.smoothing,
      streamline: run.stroke.streamline,
    };
    const nextId = ids[i] as ElementId;
    return runs.length === 1
      ? {
          type: "convertElement",
          id,
          elementType: "draw.freehand",
          semantic,
          visual,
        }
      : {
          type: "createElement",
          element: {
            ...element,
            id: nextId,
            type: "draw.freehand",
            index: editor.nextIndex(element.page),
            semantic,
            visual,
          },
        };
  });
  if (runs.length > 1) {
    for (const container of containers) {
      const semantic = container.semantic as {
        memberIds: readonly ElementId[];
      };
      commands.push({
        type: "updateSemantic",
        id: container.id,
        semantic: {
          ...semantic,
          memberIds: semantic.memberIds.flatMap((member) =>
            member === id ? ids : [member],
          ),
        },
      });
    }
    commands.push({ type: "deleteElements", ids: [id] });
  }
  editor.apply(commands);
  editor.selection.set(ids);
  return ok(ids);
}
export function canConvertFreehandToSketch(
  editor: Editor,
  ids: readonly ElementId[],
): FreehandActionResult {
  if (!ids.length) return fail("empty", "No strokes selected.");
  if (!editor.canCreateOn(editor.currentPageId, "draw.sketch"))
    return fail("unsupported-page", "Sketch is unavailable on this page.");
  if (ids.length > MAX_SKETCH_STROKES || new Set(ids).size !== ids.length)
    return fail("capacity-exceeded", "Sketch capacity exceeded.");
  let count = 0;
  for (const id of ids) {
    const found = get(editor, id, "draw.freehand");
    if (!found.ok) return found;
    const element = found.result;
    const s = element.semantic as FreehandSemantic;
    const style = element.visual.style;
    if (!s.points.length) return fail("empty", "Stroke has no points.");
    count += s.points.length;
    if (
      style?.strokeGradient ||
      resolvedStrokeDashArray(style).length ||
      (s.closed &&
        (style?.fillGradient ||
          (style?.fill &&
            style.fill !== "none" &&
            style.fill !== "transparent"))) ||
      (style?.strokeCap && style.strokeCap !== "round") ||
      (style?.strokeJoin && style.strokeJoin !== "round") ||
      layerEffects(style).some((e) => e.enabled !== false)
    )
      return fail(
        "incompatible-paint",
        "Cannot pack strokes with gradients, dashes, fills, custom caps/joins, or layer effects into a Freehand write box.",
      );
  }
  if (count > MAX_SKETCH_POINTS)
    return fail("capacity-exceeded", "Sketch capacity exceeded.");
  if (
    ids.length > 1 &&
    ids.some((id) => {
      const element = editor.store.get(id);
      return element !== undefined && hasCascadingReferrers(editor, element);
    })
  )
    return fail(
      "has-references",
      "Disconnect edges before packing multiple strokes.",
    );
  return ok(ids[0] as ElementId);
}
export function convertFreehandToSketch(
  editor: Editor,
  ids: readonly ElementId[],
): FreehandActionResult {
  const check = canConvertFreehandToSketch(editor, ids);
  if (!check.ok) return check;
  const elements = ids.map((id) => editor.store.get(id) as Element);
  const strokes = elements.map((element) => {
    const geometry = freehandGeometry(element);
    if (!geometry) throw new Error("Missing freehand geometry");
    const center = boxCenter(geometry.box);
    return {
      element,
      points: geometry.points.map((p) =>
        mapPoint(p, (q) =>
          rotatePoint(
            { x: q.x + geometry.box.x, y: q.y + geometry.box.y },
            center,
            element.visual.rotation ?? 0,
          ),
        ),
      ),
    };
  });
  const bounds = pointsBox(strokes.flatMap((s) => s.points));
  const box = {
    x: bounds.x - 16,
    y: bounds.y - 16,
    width: bounds.width + 32,
    height: bounds.height + 32,
  };
  const semantic = {
    viewBoxWidth: box.width,
    viewBoxHeight: box.height,
    padStyle: "plain",
    strokes: strokes.map(({ element, points }) => {
      const s = element.semantic as FreehandSemantic;
      const style = element.visual.style;
      return {
        id: newElementId(),
        points: points.map((p) =>
          mapPoint(p, (q) => ({ x: q.x - box.x, y: q.y - box.y })),
        ),
        closed: s.closed,
        brush: s.brush,
        smoothing: s.smoothing,
        streamline: s.streamline,
        color: style?.stroke,
        width: style?.strokeWidth,
        opacity: style?.opacity,
        blendMode: style?.blendMode,
      };
    }),
  };
  const first = elements[0];
  if (!first) return fail("empty", "No strokes selected.");
  const commands: Command[] = [
    {
      type: "convertElement",
      id: first.id,
      elementType: "draw.sketch",
      semantic,
      visual: { ...box },
    },
  ];
  if (ids.length > 1)
    commands.push({ type: "deleteElements", ids: ids.slice(1) });
  editor.apply(commands);
  editor.selection.set([first.id]);
  return ok(first.id);
}
