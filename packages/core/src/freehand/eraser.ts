import {
  getElementTypeDefinition,
  MAX_PATH_POINTS,
  MAX_SKETCH_POINTS,
  type Element,
  type ElementId,
  type FreehandBrush,
  type FreehandPoint,
  type FreehandSemantic,
  type SketchPoint,
  type SketchSemantic,
  type SketchStroke,
  type VisualStyle,
} from "@nodetto/ir";
import type { Command } from "../commands.ts";
import type { Editor } from "../editor.ts";
import { resolvedStrokeDashArray } from "../stroke-dash.ts";
import { strokeBounds } from "../stroke-bounds.ts";
import {
  type Box,
  boxCenter,
  distanceToSegment,
  rotatePoint,
  type Vec,
} from "../geometry.ts";
import { newElementId } from "../ids.ts";
import { pressureStrokeGeometry } from "../pressure-stroke.ts";
import { freehandShapeUtil } from "../shapes/freehand.ts";
import {
  sketchShapeUtil,
  sketchViewBox,
  strokePointRuns,
} from "../shapes/sketch.ts";
import { FREEHAND_BRUSH_PRESETS, pressureRangeForBrush } from "./presets.ts";

/** Flatten a stroke in rendered coordinates while retaining interpolated pressure. */
export function flattenStrokeWithPressure(
  points: readonly FreehandPoint[],
  closed: boolean,
  tolerance = 0.5,
): FreehandPoint[] {
  const first = points[0];
  if (!first) return [];
  const sample = (p: Vec, pressure: number | undefined): FreehandPoint => ({
    x: p.x,
    y: p.y,
    ...(pressure === undefined ? {} : { pressure }),
  });
  const result: FreehandPoint[] = [sample(first, first.pressure)];
  const midpoint = (a: Vec, b: Vec): Vec => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  });
  const curve = (
    a: Vec,
    b: Vec,
    c: Vec,
    d: Vec,
    p0: number | undefined,
    p1: number | undefined,
    depth: number,
  ): void => {
    if (
      depth >= 10 ||
      Math.max(distanceToSegment(b, a, d), distanceToSegment(c, a, d)) <=
        tolerance
    ) {
      result.push(sample(d, p1));
      return;
    }
    const ab = midpoint(a, b);
    const bc = midpoint(b, c);
    const cd = midpoint(c, d);
    const abc = midpoint(ab, bc);
    const bcd = midpoint(bc, cd);
    const center = midpoint(abc, bcd);
    const p = p0 === undefined || p1 === undefined ? undefined : (p0 + p1) / 2;
    curve(a, ab, abc, center, p0, p, depth + 1);
    curve(center, bcd, cd, d, p, p1, depth + 1);
  };
  const count = points.length - (closed ? 0 : 1);
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (!a || !b) continue;
    if (a.controlOut || b.controlIn)
      curve(
        a,
        a.controlOut ?? a,
        b.controlIn ?? b,
        b,
        a.pressure,
        b.pressure,
        0,
      );
    else result.push(sample(b, b.pressure));
  }
  return result;
}

export interface EraserRun {
  readonly points: readonly FreehandPoint[];
  readonly sStart: number;
}

/** Even-odd containment of an implicitly closed polygon. */
function polygonContains(p: Vec, polygon: readonly Vec[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (
      a &&
      b &&
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}

function pressureSplit(
  run: readonly FreehandPoint[],
  closed: boolean,
  from: Vec,
  to: Vec,
  radius: number,
  style: EraserSplitStyle,
): { readonly hit: boolean; readonly runs: readonly EraserRun[] } | null {
  const geometry = pressureStrokeGeometry(
    run,
    closed,
    style.strokeWidth ?? 2,
    pressureRangeForBrush(style.brush),
    0.5,
  );
  if (!geometry) return null;
  const { samples, left, right } = geometry;
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last) return null;
  if (samples.length === 1) {
    const hit = distanceToSegment(first, from, to) <= first.radius + radius;
    return { hit, runs: hit ? [] : [{ points: run, sStart: 0 }] };
  }
  const second = samples[1];
  const beforeLast = samples[samples.length - 2];
  if (!second || !beforeLast) return null;
  const unit = (x: number, y: number): Vec => {
    const length = Math.hypot(x, y);
    return length ? { x: x / length, y: y / length } : { x: 0, y: 0 };
  };
  const startDir = unit(first.x - second.x, first.y - second.y);
  const endDir = unit(last.x - beforeLast.x, last.y - beforeLast.y);
  const halfDisk = (p: Vec, center: typeof first, dir: Vec): boolean =>
    (p.x - center.x) * dir.x + (p.y - center.y) * dir.y >= 0 &&
    Math.hypot(p.x - center.x, p.y - center.y) <= center.radius;
  const polygon = [...left, ...right.slice().reverse()];
  const painted = (point: Vec): boolean => {
    if (closed)
      return polygonContains(point, left) !== polygonContains(point, right);
    let p = point;
    for (const [center, dir] of [
      [first, startDir],
      [last, endDir],
    ] as const) {
      const dx = p.x - center.x;
      const dy = p.y - center.y;
      if (
        Math.abs(dx * dir.x + dy * dir.y) <= 1e-9 &&
        Math.hypot(dx, dy) <= center.radius - 1e-7
      ) {
        p = { x: p.x + 1e-7 * dir.x, y: p.y + 1e-7 * dir.y };
        break;
      }
    }
    return (
      (polygonContains(p, polygon) !== halfDisk(p, first, startDir)) !==
      halfDisk(p, last, endDir)
    );
  };
  const paintedFrom = painted(from);
  const paintedTo = painted(to);
  let candidate: { point: Vec; normal: Vec; distance: number } | undefined;

  // Distance to the exterior semicircular arc, including its endpoints.
  const arcHit = (center: typeof first, dir: Vec, a: Vec, b: Vec): boolean => {
    if (
      distanceToSegment(a, from, to) <= radius ||
      distanceToSegment(b, from, to) <= radius
    )
      return true;
    const d0 = (from.x - center.x) * dir.x + (from.y - center.y) * dir.y;
    const d1 = (to.x - center.x) * dir.x + (to.y - center.y) * dir.y;
    if (d0 < 0 && d1 < 0) return false;
    const t = d0 === d1 ? 0 : Math.max(0, Math.min(1, -d0 / (d1 - d0)));
    const cross = {
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t,
    };
    const f = d0 < 0 ? cross : from;
    const e = d1 < 0 ? cross : to;
    return (
      Math.max(0, distanceToSegment(center, f, e) - center.radius) <= radius
    );
  };
  const startArc =
    !closed &&
    !!left[0] &&
    !!right[0] &&
    arcHit(first, startDir, left[0], right[0]);
  const lastLeft = left.at(-1);
  const lastRight = right.at(-1);
  const endArc =
    !closed &&
    !!lastLeft &&
    !!lastRight &&
    arcHit(last, endDir, lastLeft, lastRight);
  const count = samples.length - (closed ? 0 : 1);
  const considerArc = (center: typeof first, dir: Vec, a: Vec, b: Vec) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length2 = dx * dx + dy * dy;
    const projection = length2
      ? Math.max(
          0,
          Math.min(
            1,
            ((center.x - from.x) * dx + (center.y - from.y) * dy) / length2,
          ),
        )
      : 0;
    const closest = {
      x: from.x + projection * dx,
      y: from.y + projection * dy,
    };
    let radial = unit(closest.x - center.x, closest.y - center.y);
    if (radial.x === 0 && radial.y === 0) radial = dir;
    const arcPoints = [a, b];
    if (radial.x * dir.x + radial.y * dir.y >= 0)
      arcPoints.push({
        x: center.x + radial.x * center.radius,
        y: center.y + radial.y * center.radius,
      });
    const ox = from.x - center.x;
    const oy = from.y - center.y;
    const qb = 2 * (ox * dx + oy * dy);
    const qc = ox * ox + oy * oy - center.radius * center.radius;
    const disc = qb * qb - 4 * length2 * qc;
    if (length2 > 0 && disc >= 0) {
      for (const t of [
        (-qb - Math.sqrt(disc)) / (2 * length2),
        (-qb + Math.sqrt(disc)) / (2 * length2),
      ]) {
        const p = { x: from.x + dx * t, y: from.y + dy * t };
        if (
          t >= 0 &&
          t <= 1 &&
          (p.x - center.x) * dir.x + (p.y - center.y) * dir.y >= 0
        )
          arcPoints.push(p);
      }
    }
    for (const point of arcPoints) {
      const d = distanceToSegment(point, from, to);
      if (d <= radius && (!candidate || d < candidate.distance))
        candidate = {
          point,
          normal: unit(point.x - center.x, point.y - center.y),
          distance: d,
        };
    }
  };
  if (startArc && left[0] && right[0])
    considerArc(first, startDir, left[0], right[0]);
  if (endArc && lastLeft && lastRight)
    considerArc(last, endDir, lastLeft, lastRight);
  const consider = (a: Vec, b: Vec): void => {
    const interval = capsuleInterval(a, b, from, to, radius);
    if (!interval) return;
    // Closest pair is attained at an endpoint projection or an intersection.
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const project = (p: Vec) =>
      len2
        ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
        : 0;
    const candidates = [interval[0], interval[1], project(from), project(to)];
    const ex = to.x - from.x;
    const ey = to.y - from.y;
    const determinant = dx * ey - dy * ex;
    if (Math.abs(determinant) > 1e-12) {
      const t = ((from.x - a.x) * ey - (from.y - a.y) * ex) / determinant;
      const u = ((from.x - a.x) * dy - (from.y - a.y) * dx) / determinant;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) candidates.push(t);
    }
    for (const t of candidates) {
      const point = { x: a.x + dx * t, y: a.y + dy * t };
      const d = distanceToSegment(point, from, to);
      if (!candidate || d < candidate.distance)
        candidate = { point, normal: unit(-dy, dx), distance: d };
    }
  };
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % samples.length;
    const l = left[i];
    const ln = left[j];
    const r = right[i];
    const rn = right[j];
    if (l && ln && r && rn) {
      consider(l, ln);
      consider(r, rn);
    }
  }
  let boundaryHit = false;
  if (candidate) {
    const c: { point: Vec; normal: Vec; distance: number } = candidate;
    const eps = 1e-5;
    boundaryHit =
      painted({
        x: c.point.x + eps * c.normal.x,
        y: c.point.y + eps * c.normal.y,
      }) ||
      painted({
        x: c.point.x - eps * c.normal.x,
        y: c.point.y - eps * c.normal.y,
      });
  }
  if (!paintedFrom && !paintedTo && !boundaryHit)
    return { hit: false, runs: [{ points: run, sStart: 0 }] };

  const cross = (a: Vec, b: Vec) => a.x * b.y - a.y * b.x;
  const subtract = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
  const sweep = subtract(to, from);
  const sweepLength2 = sweep.x * sweep.x + sweep.y * sweep.y;
  const crossings: Array<{ u: number; index: number }> = [];
  const crossPainted: boolean[] = [];
  if (sweepLength2 > 0) {
    // Query cross-sections before flips so equal parameters use strict-less-than parity.
    for (let i = 0; i < samples.length; i++) {
      const l = left[i];
      const r = right[i];
      if (!l || !r) continue;
      const edge = subtract(r, l);
      const denom = cross(sweep, edge);
      if (Math.abs(denom) < 1e-12) continue;
      const offset = subtract(l, from);
      const u = cross(offset, edge) / denom;
      const t = cross(offset, sweep) / denom;
      if (u >= 0 && u <= 1 && t >= 0 && t <= 1) crossings.push({ u, index: i });
    }
    const addPolygon = (poly: readonly Vec[]) => {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        if (!a || !b) continue;
        const sideA = cross(subtract(a, from), sweep);
        const sideB = cross(subtract(b, from), sweep);
        if (sideA > 0 === sideB > 0) continue;
        const edge = subtract(b, a);
        const denom = cross(sweep, edge);
        if (!denom) continue;
        const u = cross(subtract(a, from), edge) / denom;
        if (u > 0 && u < 1) crossings.push({ u, index: -1 });
      }
    };
    if (closed) {
      addPolygon(left);
      addPolygon(right);
    } else {
      addPolygon(polygon);
      const addHalfDisk = (center: typeof first, dir: Vec) => {
        const offset = subtract(from, center);
        const b = 2 * (offset.x * sweep.x + offset.y * sweep.y);
        const c =
          offset.x * offset.x +
          offset.y * offset.y -
          center.radius * center.radius;
        const disc = b * b - 4 * sweepLength2 * c;
        if (disc <= 0) return;
        let lo = Math.max(0, (-b - Math.sqrt(disc)) / (2 * sweepLength2));
        let hi = Math.min(1, (-b + Math.sqrt(disc)) / (2 * sweepLength2));
        const d0 = offset.x * dir.x + offset.y * dir.y;
        const change = sweep.x * dir.x + sweep.y * dir.y;
        if (change === 0) {
          if (d0 < 0) return;
        } else if (change > 0) lo = Math.max(lo, -d0 / change);
        else hi = Math.min(hi, -d0 / change);
        if (lo >= hi) return;
        if (lo > 0 && lo < 1) crossings.push({ u: lo, index: -1 });
        if (hi > 0 && hi < 1) crossings.push({ u: hi, index: -1 });
      };
      addHalfDisk(first, startDir);
      addHalfDisk(last, endDir);
    }
    // Nonnegative IEEE-754 doubles sort lexicographically; eight stable byte passes are linear.
    let ordered = crossings;
    const bytes = new DataView(new ArrayBuffer(8));
    for (let byte = 7; byte >= 0; byte--) {
      const buckets: Array<Array<{ u: number; index: number }>> = Array.from(
        { length: 256 },
        () => [],
      );
      for (const event of ordered) {
        bytes.setFloat64(0, event.u);
        buckets[bytes.getUint8(byte)]?.push(event);
      }
      ordered = buckets.flat();
    }
    let parity = paintedFrom;
    for (const event of ordered) {
      if (event.index < 0) parity = !parity;
      else
        crossPainted[event.index] =
          event.u === 0 ? paintedFrom : event.u === 1 ? paintedTo : parity;
    }
  }
  // Solve for the bilinear ribbon slice containing p.
  const slice = (p: Vec, l: Vec, ln: Vec, r: Vec, rn: Vec): number | null => {
    const v = subtract(ln, l);
    const w = subtract(r, l);
    const z = subtract(subtract(rn, ln), w);
    const q = subtract(p, l);
    const a = -cross(v, z);
    const b = cross(q, z) - cross(v, w);
    const c = cross(q, w);
    const roots: number[] = [];
    if (Math.abs(a) < 1e-12) {
      if (Math.abs(b) > 1e-12) roots.push(-c / b);
    } else {
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        roots.push(
          (-b - Math.sqrt(disc)) / (2 * a),
          (-b + Math.sqrt(disc)) / (2 * a),
        );
      }
    }
    for (const t of roots) {
      if (t < -1e-9 || t > 1 + 1e-9) continue;
      const x = { x: l.x + v.x * t, y: l.y + v.y * t };
      const width = { x: w.x + z.x * t, y: w.y + z.y * t };
      const denom = width.x * width.x + width.y * width.y;
      const u = denom
        ? ((p.x - x.x) * width.x + (p.y - x.y) * width.y) / denom
        : 0;
      if (u >= -1e-9 && u <= 1 + 1e-9) return Math.max(0, Math.min(1, t));
    }
    return null;
  };
  const runs: EraserRun[] = [];
  const samplePoint = (sample: typeof first): FreehandPoint => ({
    x: sample.x,
    y: sample.y,
    pressure: sample.pressure,
  });
  let current: FreehandPoint[] = [samplePoint(first)];
  let start = 0;
  let distance = 0;
  let hit = false;
  const finish = () => {
    if (current.length >= 2) runs.push({ points: current, sStart: start });
    current = [];
  };
  const interpolate = (
    a: typeof first,
    b: typeof first,
    t: number,
  ): FreehandPoint => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    pressure: a.pressure + (b.pressure - a.pressure) * t,
  });
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % samples.length;
    const a = samples[i];
    const b = samples[j];
    const l = left[i];
    const ln = left[j];
    const r = right[i];
    const rn = right[j];
    if (!a || !b || !l || !ln || !r || !rn) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    const add = (x: number, y: number) => {
      lo = Math.min(lo, Math.max(0, x));
      hi = Math.max(hi, Math.min(1, y));
    };
    const leftInterval = capsuleInterval(l, ln, from, to, radius);
    const rightInterval = capsuleInterval(r, rn, from, to, radius);
    const fromSlice = paintedFrom ? slice(from, l, ln, r, rn) : null;
    const toSlice = paintedTo ? slice(to, l, ln, r, rn) : null;
    const startCross = capsuleInterval(l, r, from, to, radius);
    const endCross = capsuleInterval(ln, rn, from, to, radius);
    const startPaintedCross = crossPainted[i] === true;
    const endPaintedCross = crossPainted[j] === true;
    const near = (a: Vec, b: Vec) => {
      let pad = -1;
      if (paintedFrom)
        pad = Math.max(pad, radius - distanceToSegment(from, a, b));
      if (paintedTo) pad = Math.max(pad, radius - distanceToSegment(to, a, b));
      return pad;
    };
    const startPad = near(l, r);
    const endPad = near(ln, rn);
    const segmentHit =
      leftInterval ||
      rightInterval ||
      fromSlice !== null ||
      toSlice !== null ||
      (i === 0 && startArc) ||
      (i === count - 1 && endArc) ||
      startPaintedCross ||
      endPaintedCross ||
      startPad >= 0 ||
      endPad >= 0;
    if (segmentHit) {
      if (leftInterval) add(leftInterval[0], leftInterval[1]);
      if (rightInterval) add(rightInterval[0], rightInterval[1]);
      if ((i === 0 && startArc) || startCross) add(0, 0);
      if ((i === count - 1 && endArc) || endCross) add(1, 1);
      if (startPaintedCross) add(0, 0);
      if (endPaintedCross) add(1, 1);
      if (startPad >= 0) add(0, startPad / Math.max(1e-6, length));
      if (endPad >= 0) add(1 - endPad / Math.max(1e-6, length), 1);
    }
    for (const [p, isPainted] of [
      [from, paintedFrom],
      [to, paintedTo],
    ] as const) {
      if (!isPainted) continue;
      const t = p === from ? fromSlice : toSlice;
      if (t !== null) {
        const pad = radius / Math.max(1e-6, length);
        add(t - pad, t + pad);
      }
    }
    if (lo <= hi) {
      hit = true;
      if (lo > 0) {
        if (!current.length) {
          current = [samplePoint(a)];
          start = distance;
        }
        current.push(interpolate(a, b, lo));
      }
      finish();
      if (hi < 1) {
        current = [interpolate(a, b, hi), samplePoint(b)];
        start = distance + hi * length;
      }
    } else {
      if (!current.length) {
        current = [samplePoint(a)];
        start = distance;
      }
      current.push(samplePoint(b));
    }
    distance += length;
  }
  finish();
  if (closed && hit && runs.length >= 2) {
    const head = runs[0];
    const tail = runs[runs.length - 1];
    if (
      head &&
      tail &&
      head.sStart === 0 &&
      tail.points.at(-1)?.x === first.x &&
      tail.points.at(-1)?.y === first.y
    ) {
      runs.pop();
      runs.shift();
      runs.unshift({
        points: [...tail.points, ...head.points.slice(1)],
        sStart: tail.sStart,
      });
    }
  }
  return hit
    ? { hit, runs }
    : { hit: false, runs: [{ points: run, sStart: 0 }] };
}

/** Parameter interval where A+t(B-A) intersects the capsule around E. */
function capsuleInterval(
  a: Vec,
  b: Vec,
  from: Vec,
  to: Vec,
  radius: number,
): [number, number] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const ex = to.x - from.x;
  const ey = to.y - from.y;
  const ee = ex * ex + ey * ey;
  const ox = a.x - from.x;
  const oy = a.y - from.y;
  const proj0 = ee > 0 ? (ox * ex + oy * ey) / ee : 0;
  const projD = ee > 0 ? (dx * ex + dy * ey) / ee : 0;
  const breaks = [0, 1];
  if (projD !== 0) {
    for (const end of [0, 1]) {
      const t = (end - proj0) / projD;
      if (t > 0 && t < 1) breaks.push(t);
    }
  }
  breaks.sort((x, y) => x - y);
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (let i = 0; i + 1 < breaks.length; i++) {
    const start = breaks[i];
    const end = breaks[i + 1];
    if (start === undefined || end === undefined) continue;
    const projection = proj0 + (projD * (start + end)) / 2;
    const q = Math.max(0, Math.min(1, projection));
    const interior = projection > 0 && projection < 1;
    const vx = ox - (interior ? proj0 : q) * ex;
    const vy = oy - (interior ? proj0 : q) * ey;
    const wx = dx - (interior ? projD : 0) * ex;
    const wy = dy - (interior ? projD : 0) * ey;
    const qa = wx * wx + wy * wy;
    const qb = 2 * (vx * wx + vy * wy);
    const qc = vx * vx + vy * vy - radius * radius;
    if (qa <= Number.EPSILON) {
      if (qc <= 0) {
        lo = Math.min(lo, start);
        hi = Math.max(hi, end);
      }
      continue;
    }
    const discriminant = qb * qb - 4 * qa * qc;
    if (discriminant < 0) continue;
    const root = Math.sqrt(discriminant);
    const left = Math.max(start, (-qb - root) / (2 * qa));
    const right = Math.min(end, (-qb + root) / (2 * qa));
    if (left <= right) {
      lo = Math.min(lo, left);
      hi = Math.max(hi, right);
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

/** Distance test between a swept circular eraser and an axis-aligned square. */
function hitsPointSquare(
  center: Vec,
  halfWidth: number,
  from: Vec,
  to: Vec,
  radius: number,
): boolean {
  const left = center.x - halfWidth;
  const right = center.x + halfWidth;
  const top = center.y - halfWidth;
  const bottom = center.y + halfWidth;
  const inside = (point: Vec): boolean =>
    point.x >= left && point.x <= right && point.y >= top && point.y <= bottom;
  if (inside(from) || inside(to)) return true;
  const corners: readonly Vec[] = [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
  return corners.some((corner, index) => {
    const next = corners[(index + 1) % corners.length];
    return (
      next !== undefined &&
      capsuleInterval(corner, next, from, to, radius) !== null
    );
  });
}

export const MAX_DASH_ENUM_CYCLES = 64;
export interface EraserSplitStats {
  dashChecks: number;
}
export interface EraserSplitStyle {
  readonly strokeWidth?: number;
  readonly strokeCap?: "round" | "butt" | "square";
  readonly dash?: VisualStyle["dash"];
  readonly strokeDashArray?: readonly number[];
  readonly strokeDashOffset?: number;
  readonly brush?: FreehandBrush;
}
export function phasePreservedDashOffset(
  oldOffset: number,
  sStart: number,
  cycle: number,
): number {
  return (((oldOffset + sStart) % cycle) + cycle) % cycle;
}

/** Axial projection of the swept eraser intersected with an oriented ink strip. */
function stripWindow(
  a: Vec,
  b: Vec,
  from: Vec,
  to: Vec,
  radius: number,
  width: number,
): [number, number] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (!length) return null;
  const local = (p: Vec): Vec => ({
    x: ((p.x - a.x) * dx + (p.y - a.y) * dy) / length,
    y: (-(p.x - a.x) * dy + (p.y - a.y) * dx) / length,
  });
  const f = local(from);
  const t = local(to);
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  const add = (x: number) => {
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  };
  for (const p of [f, t]) {
    const d = Math.max(0, Math.abs(p.y) - width);
    if (d <= radius) {
      const x = Math.sqrt(Math.max(0, radius * radius - d * d));
      add(p.x - x);
      add(p.x + x);
    }
  }
  const ex = t.x - f.x;
  const ey = t.y - f.y;
  const el = Math.hypot(ex, ey);
  if (el > 0)
    for (const sign of [-1, 1]) {
      const x = (-ey / el) * radius * sign;
      const y = (ex / el) * radius * sign;
      const y0 = f.y + y;
      const y1 = t.y + y;
      let l = 0;
      let h = 1;
      if (y1 === y0) {
        if (Math.abs(y0) > width) continue;
      } else {
        const u = (-width - y0) / (y1 - y0);
        const v = (width - y0) / (y1 - y0);
        l = Math.max(0, Math.min(u, v));
        h = Math.min(1, Math.max(u, v));
      }
      if (l <= h) {
        add(f.x + x + ex * l);
        add(f.x + x + ex * h);
      }
    }
  return lo <= hi ? [lo, hi] : null;
}

/** Test the swept eraser against the exterior circular sector of a joint. */
function hitsExteriorRoundJoin(
  v: Vec,
  prev: Vec,
  next: Vec,
  ink: number,
  from: Vec,
  to: Vec,
  radius: number,
): boolean {
  const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
  if (dot(prev, next) >= 1 - 1e-9) return false;
  const insideHalfPlanes = (p: Vec) => {
    const q = { x: p.x - v.x, y: p.y - v.y };
    return dot(q, prev) >= 0 && dot(q, next) <= 0;
  };
  if (
    [from, to].some(
      (p) => insideHalfPlanes(p) && Math.hypot(p.x - v.x, p.y - v.y) <= ink,
    )
  )
    return true;
  const normals = [prev, next];
  for (let i = 0; i < 2; i++) {
    const n = normals[i];
    if (!n) continue;
    for (const sign of [-1, 1]) {
      const d = { x: -n.y * sign, y: n.x * sign };
      if (dot(d, prev) < -1e-12 || dot(d, next) > 1e-12) continue;
      const end = { x: v.x + ink * d.x, y: v.y + ink * d.y };
      if (capsuleInterval(v, end, from, to, radius)) return true;
    }
  }
  let lo = 0;
  let hi = 1;
  const delta = { x: to.x - from.x, y: to.y - from.y };
  for (const n of [prev, { x: -next.x, y: -next.y }]) {
    const start = (from.x - v.x) * n.x + (from.y - v.y) * n.y;
    const change = dot(delta, n);
    if (change === 0) {
      if (start < 0) return false;
    } else if (change > 0) lo = Math.max(lo, -start / change);
    else hi = Math.min(hi, -start / change);
  }
  if (lo > hi) return false;
  const a = { x: from.x + delta.x * lo, y: from.y + delta.y * lo };
  const b = { x: from.x + delta.x * hi, y: from.y + delta.y * hi };
  return distanceToSegment(v, a, b) <= ink + radius;
}

/** Split a solid, uniform open stroke in rendered coordinates. */
export function splitRunByEraser(
  run: readonly FreehandPoint[],
  closed: boolean,
  from: Vec,
  to: Vec,
  radius: number,
  style: EraserSplitStyle = {},
  stats?: EraserSplitStats,
): { readonly hit: boolean; readonly runs: readonly EraserRun[] } {
  const points = flattenStrokeWithPressure(run, closed);
  const inkRadius = (style.strokeWidth ?? 2) / 2;
  const cap = style.strokeCap ?? "round";
  const pattern = resolvedStrokeDashArray(style);
  const cycle = pattern.reduce((sum, value) => sum + value, 0);
  const dashed = pattern.length > 0;
  if (
    !dashed &&
    style.brush !== "highlighter" &&
    run.some((point) => point.pressure !== undefined)
  ) {
    const result = pressureSplit(run, closed, from, to, radius, style);
    if (result) return result;
  }
  if (
    dashed &&
    (!(cycle > 0) ||
      pattern.some((v) => !Number.isFinite(v) || v < 0) ||
      (cap === "butt" && pattern.every((v, i) => i % 2 === 1 || v <= 0)))
  )
    return { hit: false, runs: [{ points: run, sStart: 0 }] };
  const phase = dashed
    ? phasePreservedDashOffset(style.strokeDashOffset ?? 0, 0, cycle)
    : 0;
  const first = points[0];
  if (!first) return { hit: false, runs: [] };
  if (points.length === 1) {
    const uniformOpen = first.pressure === undefined && !closed;
    const hit =
      uniformOpen && style.strokeCap === "butt"
        ? false
        : uniformOpen && style.strokeCap === "square"
          ? hitsPointSquare(first, inkRadius, from, to, radius)
          : distanceToSegment(first, from, to) <= radius + inkRadius;
    return { hit, runs: hit ? [] : [{ points: run, sStart: 0 }] };
  }
  const tangents: (Vec | undefined)[] = [];
  const previous: (Vec | undefined)[] = [];
  const following: (Vec | undefined)[] = [];
  let firstNonZero = -1;
  let lastNonZero = -1;
  let adjacent: Vec | undefined;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    previous[i] = adjacent;
    if (!a || !b) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length > 0) {
      adjacent = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      tangents[i] = adjacent;
      if (firstNonZero < 0) firstNonZero = i;
      lastNonZero = i;
    }
  }
  adjacent = undefined;
  for (let i = points.length - 2; i >= 0; i--) {
    following[i] = adjacent;
    adjacent = tangents[i] ?? adjacent;
  }
  let hit = false;
  let distance = 0;
  let start = 0;
  let current: FreehandPoint[] = [first];
  const runs: EraserRun[] = [];
  const finish = () => {
    if (current.length >= 2) runs.push({ points: current, sStart: start });
    current = [];
  };
  const interpolate = (
    a: FreehandPoint,
    b: FreehandPoint,
    t: number,
  ): FreehandPoint => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    ...(a.pressure !== undefined && b.pressure !== undefined
      ? { pressure: a.pressure + (b.pressure - a.pressure) * t }
      : {}),
  });
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    const intervals: [number, number][] = [];
    const addInterval = (lo: number, hi: number) => {
      const left = Math.max(0, lo);
      const right = Math.min(1, hi);
      if (left <= right) intervals.push([left, right]);
    };
    const strip = stripWindow(a, b, from, to, radius, inkRadius);
    const capsule = capsuleInterval(a, b, from, to, radius + inkRadius);
    if (length > 0 && dashed) {
      const window =
        cap === "round"
          ? capsule &&
            ([capsule[0] * length, capsule[1] * length] as [number, number])
          : strip;
      if (window) {
        const extension = cap === "square" ? inkRadius : 0;
        const lo = Math.max(0, Math.min(length, window[0]));
        const hi = Math.max(0, Math.min(length, window[1]));
        if (
          window[1] >= -extension &&
          window[0] <= length + extension &&
          lo <= hi
        ) {
          const enumLo = Math.max(0, lo - (cap === "square" ? inkRadius : 0));
          const enumHi = Math.min(
            length,
            hi + (cap === "square" ? inkRadius : 0),
          );
          const cycles = (enumHi - enumLo) / cycle;
          if (hi - lo >= cycle && cycles > MAX_DASH_ENUM_CYCLES) {
            if (stats) stats.dashChecks++;
            addInterval(lo / length, hi / length);
          } else {
            const mid = Math.floor((distance + (lo + hi) / 2 + phase) / cycle);
            const kStart =
              cycles > MAX_DASH_ENUM_CYCLES
                ? mid - 1
                : Math.floor((distance + enumLo + phase) / cycle);
            const kEnd =
              cycles > MAX_DASH_ENUM_CYCLES
                ? mid + 1
                : Math.floor((distance + enumHi + phase) / cycle);
            for (let k = kStart; k <= kEnd; k++) {
              let prefix = 0;
              for (let j = 0; j < pattern.length; j += 2) {
                const painted = pattern[j] ?? 0;
                const gap = pattern[j + 1] ?? 0;
                const da = k * cycle + prefix - phase - distance;
                const db = da + painted;
                prefix += painted + gap;
                if (stats) stats.dashChecks++;
                if (
                  painted === 0
                    ? db < 0 || da > length || cap === "butt"
                    : db <= 0 || da >= length
                )
                  continue;
                const x0 = Math.max(0, da);
                const x1 = Math.min(length, db);
                const point = (x: number): Vec => ({
                  x: a.x + ((b.x - a.x) * x) / length,
                  y: a.y + ((b.y - a.y) * x) / length,
                });
                let intersects = false;
                if (cap === "round")
                  intersects =
                    capsuleInterval(
                      point(x0),
                      point(x1),
                      from,
                      to,
                      radius + inkRadius,
                    ) !== null;
                else if (strip) {
                  const extension = cap === "square" ? inkRadius : 0;
                  intersects =
                    strip[1] >= x0 - extension && strip[0] <= x1 + extension;
                }
                if (!intersects) continue;
                if (painted === 0) {
                  const epsilon = Math.max(
                    1e-7,
                    Math.abs(distance + x0) * Number.EPSILON * 4,
                  );
                  addInterval((x0 - epsilon) / length, (x0 + epsilon) / length);
                } else {
                  let cutLo = Math.max(lo, x0);
                  let cutHi = Math.min(hi, x1);
                  if (cap === "square" && window[1] <= x0) {
                    cutLo = x0;
                    cutHi = Math.min(
                      x1,
                      Math.max(x0 + 1e-7, window[1] + inkRadius),
                    );
                  } else if (cap === "square" && window[0] >= x1) {
                    cutLo = Math.max(
                      x0,
                      Math.min(x1 - 1e-7, window[0] - inkRadius),
                    );
                    cutHi = x1;
                  }
                  addInterval(cutLo / length, cutHi / length);
                }
              }
            }
          }
        }
      }
    } else if (length > 0 && (closed || cap === "round")) {
      if (capsule) addInterval(capsule[0], capsule[1]);
    } else if (length > 0) {
      if (strip) {
        const min = i === firstNonZero && cap === "square" ? -inkRadius : 0;
        const max =
          i === lastNonZero && cap === "square" ? length + inkRadius : length;
        if (strip[1] >= min && strip[0] <= max)
          addInterval(
            Math.max(0, strip[0]) / length,
            Math.min(length, strip[1]) / length,
          );
        // A cap-only hit trims the endpoint even when its centerline is outside the strip window.
        if (
          i === firstNonZero &&
          cap === "square" &&
          strip[1] >= min &&
          strip[0] <= max &&
          strip[1] <= 0
        )
          addInterval(0, Math.max(1e-7, strip[1] + inkRadius) / length);
        if (
          i === lastNonZero &&
          cap === "square" &&
          strip[1] >= min &&
          strip[0] <= max &&
          strip[0] >= length
        )
          addInterval(
            Math.min(length - 1e-7, strip[0] - inkRadius) / length,
            1,
          );
      }
      const tangent = tangents[i];
      const prev = previous[i];
      const next = following[i];
      if (capsule && tangent) {
        const startJoin =
          prev &&
          capsule[0] === 0 &&
          hitsExteriorRoundJoin(a, prev, tangent, inkRadius, from, to, radius);
        const endJoin =
          next &&
          capsule[1] === 1 &&
          hitsExteriorRoundJoin(b, tangent, next, inkRadius, from, to, radius);
        if (startJoin || endJoin) {
          let lo = capsule[0];
          let hi = capsule[1];
          if (cap === "butt" && strip) {
            if (endJoin && i === firstNonZero && strip[0] <= length)
              lo = Math.max(lo, strip[0] / length);
            if (startJoin && i === lastNonZero && strip[1] >= 0)
              hi = Math.min(hi, strip[1] / length);
          }
          addInterval(lo, hi);
        }
      }
    }
    if (!dashed && intervals.length > 1) {
      let lo = 1;
      let hi = 0;
      for (const interval of intervals) {
        lo = Math.min(lo, interval[0]);
        hi = Math.max(hi, interval[1]);
      }
      intervals.length = 0;
      intervals.push([lo, hi]);
    }
    let cursor = 0;
    for (const [lo, hi] of intervals) {
      if (hi < cursor) continue;
      hit = true;
      if (lo > cursor) {
        if (!current.length) {
          current = [interpolate(a, b, cursor)];
          start = distance + cursor * length;
        }
        current.push(interpolate(a, b, lo));
      }
      finish();
      cursor = Math.max(cursor, hi);
    }
    if (cursor < 1) {
      if (!current.length) {
        current = [interpolate(a, b, cursor)];
        start = distance + cursor * length;
      }
      current.push(b);
    }
    distance += length;
  }
  finish();
  const seamRemainder = dashed ? distance % cycle : 0;
  const wrapsClosedSeam =
    !dashed || seamRemainder <= 1e-6 || cycle - seamRemainder <= 1e-6;
  if (closed && wrapsClosedSeam && hit && runs.length >= 2) {
    const head = runs[0];
    const tail = runs[runs.length - 1];
    const tailEnd = tail?.points.at(-1);
    if (
      head &&
      tail &&
      head.sStart === 0 &&
      tailEnd?.x === first.x &&
      tailEnd.y === first.y
    ) {
      runs.splice(runs.length - 1, 1);
      runs.splice(0, 1);
      runs.unshift({
        points: [...tail.points, ...head.points.slice(1)],
        sStart: tail.sStart,
      });
    }
  }
  return hit ? { hit, runs } : { hit, runs: [{ points: run, sStart: 0 }] };
}

export type EraserMode = "stroke" | "partial";

export interface EraserStrokeSegment {
  readonly from: Vec;
  readonly to: Vec;
  readonly radius: number;
}

export interface PlanEraseOptions {
  readonly mode?: EraserMode;
  readonly targetSketchId?: ElementId;
}

export interface ErasePlanResult {
  readonly commands: readonly Command[];
  readonly erasedCount: number;
  readonly rejected?: "capacity" | "has-references";
  readonly message?: string;
}

function maxInkRadius(
  points: readonly FreehandPoint[],
  renderedWidth: number,
  style: EraserSplitStyle,
): number {
  const dashed = resolvedStrokeDashArray(style).length > 0;
  const hasPressure = points.some((p) => p.pressure !== undefined);
  const usesPressure = style.brush !== "highlighter" && hasPressure && !dashed;
  if (usesPressure) {
    return style.brush === "marker"
      ? renderedWidth * 0.59
      : renderedWidth * 0.9;
  }
  if ((style.strokeCap ?? "round") === "square") {
    return (renderedWidth / 2) * Math.SQRT2;
  }
  return renderedWidth / 2;
}

function strokeAabbIntersectsSegment(
  points: readonly FreehandPoint[],
  from: Vec,
  to: Vec,
  pad: number,
): boolean {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    for (const sample of [point, point.controlIn, point.controlOut]) {
      if (!sample) continue;
      if (sample.x < minX) minX = sample.x;
      if (sample.y < minY) minY = sample.y;
      if (sample.x > maxX) maxX = sample.x;
      if (sample.y > maxY) maxY = sample.y;
    }
  }
  if (!Number.isFinite(minX)) return false;
  const eMinX = Math.min(from.x, to.x);
  const eMaxX = Math.max(from.x, to.x);
  const eMinY = Math.min(from.y, to.y);
  const eMaxY = Math.max(from.y, to.y);
  return !(
    eMaxX < minX - pad ||
    eMinX > maxX + pad ||
    eMaxY < minY - pad ||
    eMinY > maxY + pad
  );
}

function freehandSourceBounds(element: Element): Box | null {
  const { points, closed = false } = element.semantic as FreehandSemantic;
  if (!points.length) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    for (const sample of [point, point.controlIn, point.controlOut]) {
      if (!sample) continue;
      if (sample.x < minX) minX = sample.x;
      if (sample.y < minY) minY = sample.y;
      if (sample.x > maxX) maxX = sample.x;
      if (sample.y > maxY) maxY = sample.y;
    }
  }
  if (element.visual.strokeBounds === "curve") {
    const tight = strokeBounds(points, closed);
    if (tight) {
      minX = tight.x;
      minY = tight.y;
      maxX = tight.x + tight.width;
      maxY = tight.y + tight.height;
    }
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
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

function unrotatedBoxLocal(box: Box, rotation: number, point: Vec): Vec {
  const unrotated = rotation
    ? rotatePoint(point, boxCenter(box), -rotation)
    : point;
  return { x: unrotated.x - box.x, y: unrotated.y - box.y };
}

function pointsSubBox(points: readonly FreehandPoint[]): Box {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

function planFreehandElement(
  editor: Editor,
  element: Element,
  box: Box,
  segment: EraserStrokeSegment,
  mode: EraserMode,
): {
  commands: Command[];
  erased: number;
  rejected?: "capacity" | "has-references";
  message?: string;
} {
  const semantic = element.semantic as FreehandSemantic;
  const source = freehandSourceBounds(element);
  if (!source) return { commands: [], erased: 0 };
  const rotation = element.visual.rotation ?? 0;
  const localFrom = unrotatedBoxLocal(box, rotation, segment.from);
  const localTo = unrotatedBoxLocal(box, rotation, segment.to);
  const mapPoint = (p: Vec): Vec => ({
    x: ((p.x - source.x) * box.width) / source.width,
    y: ((p.y - source.y) * box.height) / source.height,
  });
  const mapped: FreehandPoint[] = semantic.points.map((point) => ({
    ...point,
    ...mapPoint(point),
    ...(point.controlIn ? { controlIn: mapPoint(point.controlIn) } : {}),
    ...(point.controlOut ? { controlOut: mapPoint(point.controlOut) } : {}),
  }));
  const style = element.visual.style;
  const renderedWidth = style?.strokeWidth ?? 2;
  const splitStyle: EraserSplitStyle = {
    strokeWidth: renderedWidth,
    strokeCap: style?.strokeCap,
    dash: style?.dash,
    strokeDashArray: style?.strokeDashArray,
    strokeDashOffset: style?.strokeDashOffset,
    brush: semantic.brush,
  };
  const pad = segment.radius + maxInkRadius(mapped, renderedWidth, splitStyle);
  if (!strokeAabbIntersectsSegment(mapped, localFrom, localTo, pad)) {
    return { commands: [], erased: 0 };
  }
  const result = splitRunByEraser(
    mapped,
    semantic.closed === true,
    localFrom,
    localTo,
    segment.radius,
    splitStyle,
  );
  if (!result.hit) return { commands: [], erased: 0 };
  if (mode === "stroke" || result.runs.length === 0) {
    return {
      commands: [{ type: "deleteElements", ids: [element.id] }],
      erased: 1,
    };
  }
  const runs = result.runs;
  if (runs.length >= 2 && hasCascadingReferrers(editor, element)) {
    return {
      commands: [],
      erased: 0,
      rejected: "has-references",
      message: "Disconnect edges before splitting a connected freehand stroke.",
    };
  }
  if (runs.some((run) => run.points.length > MAX_PATH_POINTS)) {
    return {
      commands: [],
      erased: 0,
      rejected: "capacity",
      message: "Erased stroke exceeds maximum path point count.",
    };
  }
  const pattern = resolvedStrokeDashArray(style);
  const cycle = pattern.reduce((sum, value) => sum + value, 0);
  const oldOffset = style?.strokeDashOffset ?? 0;
  const oldCenter = boxCenter(box);
  const commands: Command[] = [];
  const newIds: ElementId[] = [];
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    if (!run) continue;
    const subBox = pointsSubBox(run.points);
    const subCenter = {
      x: box.x + subBox.x + subBox.width / 2,
      y: box.y + subBox.y + subBox.height / 2,
    };
    const worldCenter = rotation
      ? rotatePoint(subCenter, oldCenter, rotation)
      : subCenter;
    const normalizedPoints: FreehandPoint[] = run.points.map((p) => ({
      x: p.x - subBox.x,
      y: p.y - subBox.y,
      ...(p.pressure === undefined ? {} : { pressure: p.pressure }),
    }));
    const nextStyle: VisualStyle | undefined =
      cycle > 0
        ? {
            ...style,
            strokeDashOffset: phasePreservedDashOffset(
              oldOffset,
              run.sStart,
              cycle,
            ),
          }
        : style;
    const nextSemantic: FreehandSemantic = {
      ...semantic,
      points: normalizedPoints,
      closed: false,
    };
    const nextVisual = {
      ...element.visual,
      x: worldCenter.x - subBox.width / 2,
      y: worldCenter.y - subBox.height / 2,
      width: subBox.width,
      height: subBox.height,
      ...(nextStyle ? { style: nextStyle } : {}),
    };
    if (i === 0) {
      commands.push({
        type: "updateSemantic",
        id: element.id,
        semantic: nextSemantic,
      });
      commands.push({
        type: "updateVisual",
        id: element.id,
        visual: nextVisual,
      });
    } else {
      const nextId = newElementId();
      newIds.push(nextId);
      commands.push({
        type: "createElement",
        element: {
          ...element,
          id: nextId,
          index: editor.nextIndex(element.page),
          semantic: nextSemantic,
          visual: nextVisual,
        },
      });
    }
  }
  if (newIds.length > 0) {
    for (const container of editor.store.getPageElements(element.page)) {
      if (container.type !== "frame" && container.type !== "group") continue;
      const containerSemantic = container.semantic as {
        memberIds?: readonly ElementId[];
      };
      if (!containerSemantic.memberIds?.includes(element.id)) continue;
      commands.push({
        type: "updateSemantic",
        id: container.id,
        semantic: {
          ...containerSemantic,
          memberIds: containerSemantic.memberIds.flatMap((member) =>
            member === element.id ? [element.id, ...newIds] : [member],
          ),
        },
      });
    }
  }
  return { commands, erased: 1 };
}

function stripBreak(point: SketchPoint): SketchPoint {
  if (!point.break) return point;
  const { break: _break, ...rest } = point;
  return rest;
}

export function joinSketchPointRuns(
  runs: readonly (readonly SketchPoint[])[],
): SketchPoint[] {
  const joined: SketchPoint[] = [];
  for (const run of runs) {
    for (const [index, point] of run.entries()) {
      const clean = stripBreak(point);
      joined.push(
        index === 0 && joined.length === 0
          ? clean
          : index === 0
            ? { ...clean, break: true }
            : clean,
      );
    }
  }
  return joined;
}

function planSketchElement(
  element: Element,
  box: Box,
  segment: EraserStrokeSegment,
  mode: EraserMode,
): {
  commands: Command[];
  erased: number;
  rejected?: "capacity";
  message?: string;
} {
  const semantic = element.semantic as SketchSemantic;
  if (!semantic.strokes.length) return { commands: [], erased: 0 };
  const view = sketchViewBox(element);
  const sx = box.width / view.width;
  const sy = box.height / view.height;
  if (sx <= 0 || sy <= 0) return { commands: [], erased: 0 };
  const rotation = element.visual.rotation ?? 0;
  const localFrom = unrotatedBoxLocal(box, rotation, segment.from);
  const localTo = unrotatedBoxLocal(box, rotation, segment.to);
  const toRendered = (p: Vec): Vec => ({ x: p.x * sx, y: p.y * sy });
  const toViewBox = (p: FreehandPoint): SketchPoint => ({
    x: p.x / sx,
    y: p.y / sy,
    ...(p.pressure === undefined ? {} : { pressure: p.pressure }),
  });

  let changed = false;
  let erased = 0;
  const nextStrokes: SketchStroke[] = [];
  for (const stroke of semantic.strokes) {
    const renderedWidth = Math.max(
      0.5,
      (stroke.width ?? FREEHAND_BRUSH_PRESETS[stroke.brush ?? "pen"].width) *
        Math.sqrt(sx * sy),
    );
    const mapped: SketchPoint[] = stroke.points.map((point) => ({
      ...point,
      ...toRendered(point),
      ...(point.controlIn ? { controlIn: toRendered(point.controlIn) } : {}),
      ...(point.controlOut ? { controlOut: toRendered(point.controlOut) } : {}),
    }));
    const splitStyle: EraserSplitStyle = {
      strokeWidth: renderedWidth,
      brush: stroke.brush,
    };
    const pad =
      segment.radius + maxInkRadius(mapped, renderedWidth, splitStyle);
    if (!strokeAabbIntersectsSegment(mapped, localFrom, localTo, pad)) {
      nextStrokes.push(stroke);
      continue;
    }
    const rawRuns = strokePointRuns(stroke.points);
    const mappedRuns = strokePointRuns(mapped);
    const survivingRuns: SketchPoint[][] = [];
    let strokeHit = false;
    for (let i = 0; i < mappedRuns.length; i++) {
      const mappedRun = mappedRuns[i];
      const rawRun = rawRuns[i];
      if (!mappedRun || !rawRun) continue;
      const runClosed = stroke.closed === true && mappedRuns.length === 1;
      const res = splitRunByEraser(
        mappedRun,
        runClosed,
        localFrom,
        localTo,
        segment.radius,
        splitStyle,
      );
      if (!res.hit) {
        survivingRuns.push(rawRun as SketchPoint[]);
        continue;
      }
      strokeHit = true;
      erased += 1;
      if (mode === "partial") {
        for (const surviving of res.runs) {
          if (surviving.points.length) {
            survivingRuns.push(surviving.points.map(toViewBox));
          }
        }
      }
    }
    if (!strokeHit) {
      nextStrokes.push(stroke);
      continue;
    }
    changed = true;
    if (!survivingRuns.length) continue;
    const joined = joinSketchPointRuns(survivingRuns);
    if (joined.length) {
      nextStrokes.push({
        ...stroke,
        points: joined,
        ...(stroke.closed ? { closed: false } : {}),
      });
    }
  }
  if (!changed) return { commands: [], erased: 0 };
  if (mode === "partial") {
    const currentTotal = semantic.strokes.reduce(
      (sum, s) => sum + s.points.length,
      0,
    );
    const nextTotal = nextStrokes.reduce((sum, s) => sum + s.points.length, 0);
    if (nextTotal > Math.max(MAX_SKETCH_POINTS, currentTotal)) {
      return {
        commands: [],
        erased: 0,
        rejected: "capacity",
        message: "Sketch point capacity exceeded.",
      };
    }
  }
  return {
    commands: [
      {
        type: "updateSemantic",
        id: element.id,
        semantic: { ...semantic, strokes: nextStrokes },
      },
    ],
    erased,
  };
}

/** Plan atomic eraser commands for a page-space eraser segment. */
export function planEraseSegment(
  editor: Editor,
  segment: EraserStrokeSegment,
  options?: PlanEraseOptions,
): ErasePlanResult {
  if (editor.readOnly) return { commands: [], erasedCount: 0 };
  const mode: EraserMode = options?.mode ?? "stroke";
  const context = editor.createShapeContext();
  const candidates: Element[] = [];
  if (options?.targetSketchId) {
    const target = editor.store.get(options.targetSketchId);
    if (
      target &&
      target.page === editor.currentPageId &&
      target.type === "draw.sketch" &&
      !context.isLocked?.(target.id) &&
      !context.isHidden?.(target.id)
    ) {
      candidates.push(target);
    }
  } else {
    for (const element of editor.store.getPageElements(editor.currentPageId)) {
      if (element.type !== "draw.freehand" && element.type !== "draw.sketch") {
        continue;
      }
      if (context.isLocked?.(element.id) || context.isHidden?.(element.id)) {
        continue;
      }
      candidates.push(element);
    }
  }
  const commands: Command[] = [];
  let erasedCount = 0;
  let rejected: "capacity" | "has-references" | undefined;
  let message: string | undefined;
  for (const element of candidates) {
    if (element.type === "draw.freehand") {
      const box = freehandShapeUtil.getBounds(element, context);
      if (!box) continue;
      const plan = planFreehandElement(editor, element, box, segment, mode);
      if (plan.commands.length) commands.push(...plan.commands);
      erasedCount += plan.erased;
      if (plan.rejected && !rejected) {
        rejected = plan.rejected;
        message = plan.message;
      }
    } else if (element.type === "draw.sketch") {
      const box = sketchShapeUtil.getBounds(element, context);
      if (!box) continue;
      const plan = planSketchElement(element, box, segment, mode);
      if (plan.commands.length) commands.push(...plan.commands);
      erasedCount += plan.erased;
      if (plan.rejected && !rejected) {
        rejected = plan.rejected;
        message = plan.message;
      }
    }
  }
  return {
    commands,
    erasedCount,
    ...(rejected ? { rejected, message } : {}),
  };
}
