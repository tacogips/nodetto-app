import type { FreehandPoint } from "@nodetto/ir";
import { distanceToSegment, type Vec } from "../geometry.ts";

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

/** Test the swept eraser against the flush-ended rectangle of a straight stroke. */
function hitsButtStrip(
  a: Vec,
  b: Vec,
  halfWidth: number,
  from: Vec,
  to: Vec,
  radius: number,
): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return false;
  const local = (point: Vec): Vec => ({
    x: ((point.x - a.x) * dx + (point.y - a.y) * dy) / length,
    y: (-(point.x - a.x) * dy + (point.y - a.y) * dx) / length,
  });
  const f = local(from);
  const t = local(to);
  const inside = (p: Vec): boolean =>
    p.x >= 0 && p.x <= length && Math.abs(p.y) <= halfWidth;
  if (inside(f) || inside(t)) return true;
  const corners: readonly Vec[] = [
    { x: 0, y: -halfWidth },
    { x: length, y: -halfWidth },
    { x: length, y: halfWidth },
    { x: 0, y: halfWidth },
  ];
  return corners.some((corner, index) => {
    const next = corners[(index + 1) % corners.length];
    return (
      next !== undefined && capsuleInterval(corner, next, f, t, radius) !== null
    );
  });
}

/** Split a solid, uniform open stroke in rendered coordinates. */
export function splitRunByEraser(
  run: readonly FreehandPoint[],
  closed: boolean,
  from: Vec,
  to: Vec,
  radius: number,
  style: {
    readonly strokeWidth?: number;
    readonly strokeCap?: "round" | "butt" | "square";
  } = {},
): { readonly hit: boolean; readonly runs: readonly EraserRun[] } {
  const points = flattenStrokeWithPressure(run, closed);
  const inkRadius = (style.strokeWidth ?? 2) / 2;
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
    let interval = capsuleInterval(a, b, from, to, radius + inkRadius);
    if (
      interval &&
      !closed &&
      points.length === 2 &&
      style.strokeCap === "butt" &&
      a.pressure === undefined &&
      b.pressure === undefined &&
      !hitsButtStrip(a, b, inkRadius, from, to, radius)
    )
      interval = null;
    if (!interval) {
      if (!current.length) {
        current = [a];
        start = distance;
      }
      current.push(b);
    } else {
      hit = true;
      const [lo, hi] = interval;
      if (lo > 0) {
        if (!current.length) {
          current = [a];
          start = distance;
        }
        current.push(interpolate(a, b, lo));
      }
      finish();
      if (hi < 1) {
        start = distance + hi * length;
        current = [interpolate(a, b, hi), b];
      }
    }
    distance += length;
  }
  finish();
  if (closed && hit && runs.length >= 2) {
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
