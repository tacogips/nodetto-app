import type { FreehandPoint } from "@nodetto/ir";

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const distance = (a: FreehandPoint, b: FreehandPoint) =>
  Math.hypot(a.x - b.x, a.y - b.y);
export function decimatePoints(
  points: readonly FreehandPoint[],
  minDistance: number,
): FreehandPoint[] {
  if (points.length <= 2) return [...points];
  const first = points[0];
  if (!first) return [];
  const result = [first];
  let last = first;
  for (let i = 1; i < points.length - 1; i++) {
    const point = points[i];
    if (point && distance(last, point) >= minDistance) {
      result.push(point);
      last = point;
    }
  }
  const end = points.at(-1);
  if (end) result.push(end);
  return result;
}
export function streamlinePoints(
  points: readonly FreehandPoint[],
  streamline: number,
): FreehandPoint[] {
  if (points.length <= 2) return [...points];
  const alpha = 1 - clamp01(streamline) * 0.75;
  const first = points[0];
  if (!first) return [];
  const result = [first];
  let previous = first;
  for (let i = 1; i < points.length - 1; i++) {
    const point = points[i];
    if (!point) continue;
    const next: FreehandPoint = {
      ...point,
      x: previous.x + alpha * (point.x - previous.x),
      y: previous.y + alpha * (point.y - previous.y),
      ...(point.pressure === undefined
        ? {}
        : {
            pressure:
              (previous.pressure ?? point.pressure) +
              alpha * (point.pressure - (previous.pressure ?? point.pressure)),
          }),
    };
    result.push(next);
    previous = next;
  }
  const end = points.at(-1);
  if (end) result.push(end);
  return result;
}
export function simplifyPoints(
  points: readonly FreehandPoint[],
  tolerance: number,
  stats?: { candidateChecks: number },
): FreehandPoint[] {
  if (points.length <= 2) return [...points];
  const first = points[0];
  if (!first) return [];
  const result = [first];
  let anchor = 0;
  let previousProjection = 1;
  for (let j = 2; j < points.length; j++) {
    const a = points[anchor];
    const b = points[anchor + 1];
    const p = points[j];
    if (!a || !b || !p) continue;
    if (stats) stats.candidateChecks++;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    const projection =
      length > 0
        ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / (length * length)
        : 0;
    const perpendicular =
      length > 0
        ? Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / length
        : distance(a, p);
    if (perpendicular > tolerance || projection < previousProjection) {
      const prior = points[j - 1];
      if (prior && prior !== result.at(-1)) result.push(prior);
      anchor = j - 1;
      previousProjection = 1;
    } else previousProjection = projection;
  }
  const end = points.at(-1);
  if (end && end !== result.at(-1)) result.push(end);
  return result;
}
export function fitSmoothBeziers(
  points: readonly FreehandPoint[],
  smoothing: number,
): FreehandPoint[] {
  if (points.length < 3 || smoothing <= 0) return [...points];
  return points.map((point, i) => {
    const prev = points[i - 1] ?? point;
    const next = points[i + 1] ?? point;
    const dx = ((next.x - prev.x) * clamp01(smoothing)) / 6;
    const dy = ((next.y - prev.y) * clamp01(smoothing)) / 6;
    const length = Math.hypot(dx, dy);
    const inScale = length
      ? Math.min(1, distance(prev, point) / (3 * length))
      : 0;
    const outScale = length
      ? Math.min(1, distance(point, next) / (3 * length))
      : 0;
    return {
      ...point,
      ...(i > 0
        ? {
            controlIn: { x: point.x - dx * inScale, y: point.y - dy * inScale },
          }
        : {}),
      ...(i < points.length - 1
        ? {
            controlOut: {
              x: point.x + dx * outScale,
              y: point.y + dy * outScale,
            },
          }
        : {}),
    };
  });
}
export function processFreehandInput(
  rawPoints: readonly FreehandPoint[],
  options: { smoothing: number; streamline: number; minDistance: number },
): FreehandPoint[] {
  const decimated = decimatePoints(rawPoints, options.minDistance);
  if (
    rawPoints.length <= 2 ||
    (options.smoothing === 0 && options.streamline === 0)
  )
    return decimated;
  return fitSmoothBeziers(
    simplifyPoints(
      streamlinePoints(decimated, options.streamline),
      0.4 + clamp01(options.smoothing) * 1.4,
    ),
    options.smoothing,
  );
}
