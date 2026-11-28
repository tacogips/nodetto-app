# freehand-03-core-algo — Brush Presets, Linear Simplifier, Shared Pressure Geometry, and Freehand Geometry

- Wave: 2 | `dependsOn`: `freehand-01-ir` | Design: `design-docs/specs/design-freehand.md` (Sections 5.1, 5.2, FH-D02, FH-D03, FH-D05, FH-D08)
- Owned source/tests: `packages/core/src/freehand/presets.ts` (new), `packages/core/src/freehand/smooth.ts` (new), `packages/core/src/pressure-stroke.ts`, `packages/core/src/shapes/freehand.ts`, `packages/core/src/freehand/smooth.test.ts` (new), `packages/core/src/pressure-stroke.test.ts`, `packages/core/src/freehand-geometry.test.ts`
- Plan file: `impl-plans/active/freehand-03-core-algo.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Implement pure-TS brush presets, canvas-mode theme palettes, strictly O(N) stroke smoothing/simplification (Reumann-Witkam corridor pass + Catmull-Rom Bézier fitting), shared `pressureStrokeGeometry` consumed by both rendering and eraser coverage, and brush-aware `freehandGeometry` preserving legacy `draw.freehand` behavior 100%.
Non-goals: no DOM/Node APIs, no Douglas-Peucker range re-scans, no changes to `packages/core/src/index.ts` (owned by Wave 3 `freehand-04b-core-sketch`), and no behavior changes for legacy `draw.freehand` records where `semantic.brush === undefined`.

## Changes

1. `packages/core/src/freehand/presets.ts` (new):
   - Export `FreehandBrushPreset`, `FreehandCanvasTheme`, `FREEHAND_CANVAS_THEMES` (`light: { ink: "#1d2a2e", surface: "#fffdf8", line: "#d8d2c3", muted: "#596366" }`, `dark: { ink: "#f8fafc", surface: "#1f2427", line: "#3a4245", muted: "#a3adb1" }`).
   - Export `FREEHAND_BRUSH_PRESETS` (`pen`: w=2, o=1, sm=0.4, st=0.35; `marker`: w=6, o=1, sm=0.45, st=0.4; `highlighter`: w=18, o=0.38, sm=0.5, st=0.45, defaultColor="#fde047"), `FREEHAND_SWATCHES` (Theme ink `undefined`, Slate `#1d2a2e`, Red `#dc2626`, Orange `#ea580c`, Amber `#fde047`, Green `#16a34a`, Blue `#2563eb`, Purple `#9333ea`).
   - Export `defaultOpacityOf(brush: FreehandBrush | undefined): number` (`0.38` for `"highlighter"`, `1` otherwise), `pressureRangeForBrush(brush)` (`{ minFactor: 0.82, maxFactor: 1.18 }` for `"marker"`, `{ minFactor: 0.2, maxFactor: 1.8 }` for `"pen"`/undefined), and `effectiveInkRadius(brush, strokeWidth, pressure, hasPressure, dashed)`.
2. `packages/core/src/freehand/smooth.ts` (new):
   - Strictly O(N) single-pass functions:
     - `decimatePoints(points, minDistance)` preserving endpoints and `pressure`.
     - `streamlinePoints(points, streamline)` (`alpha = 1 - clamp01(streamline) * 0.75`) preserving exact endpoints and smoothing `pressure`.
     - `simplifyPoints(points, tolerance, stats?: { candidateChecks: number })`: single-pass perpendicular-strip Reumann-Witkam corridor check with monotonic cursor (`stats.candidateChecks <= points.length` ALWAYS; checks perpendicular distance to anchor ray AND non-reversing forward projection, emits `points[j - 1]` on exceed/reversal, always preserves first & last point and `pressure`).
     - `fitSmoothBeziers(points, smoothing)`: O(N) Catmull-Rom `controlIn`/`controlOut` clamped to `<= 1/3` of adjacent segment lengths.
     - `processFreehandInput(rawPoints, options)`: composes 1-4 (`tolerance = 0.4 + clamp01(smoothing) * 1.4`); returns decimated points without cubic handles if `length <= 2` or `smoothing === 0 && streamline === 0`.
3. `packages/core/src/pressure-stroke.ts` (imitate existing `pressureStrokeOutline`):
   - Add `PressureRange { readonly minFactor: number; readonly maxFactor: number }` and `PressureStrokeGeometry { readonly samples: readonly (PressureStrokeSample & { readonly pressure: number })[]; readonly left: readonly Vec[]; readonly right: readonly Vec[]; readonly closed: boolean }`.
   - Export `pressureStrokeGeometry(points, closed, strokeWidth, pressureRange?, tolerance = 0.5): PressureStrokeGeometry | null` using the exact existing `flattenPressurePoints`, smoothed radii `(before + 2*r + after) / 4` (raw at open ends), and adjacent-sample `normalAt(i)`.
   - Refactor `pressureStrokeOutline(points, closed, strokeWidth, tolerance = 0.5, pressureRange?)` to build its `path` and `bounds` directly from `pressureStrokeGeometry` with byte-identical output for default `pen` range.
4. `packages/core/src/shapes/freehand.ts` (imitate existing `freehandGeometry` and `geometryCache` at lines 134-182):
   - Keep `semantic.brush === undefined` 100% unchanged.
   - Store and compare `semantic.brush` in `geometryCache` alongside `{ closed, curve, strokeWidth, dashed }` so changing `semantic.brush` on a shared `points` array reference never returns a stale cached `pressureOutline`.
   - For `brush === "highlighter"`: skip `pressureOutline` (always uniform centerline path).
   - For `brush === "marker"`: pass `pressureRangeForBrush("marker")` (`0.82..1.18`) to `pressureStrokeOutline`.

## Pitfalls

- Do NOT use Douglas-Peucker or any range re-scan in `simplifyPoints` (`FH-D03`): adversarial zigzag `x = 10*i, y = (-1)^i * (N - i)` must satisfy `candidateChecks <= N`.
- Do NOT omit `semantic.brush` from `geometryCache` comparison in `packages/core/src/shapes/freehand.ts:134-182` (`FH-P05`), and do NOT remove the WeakMap cache.
- Do NOT alter `pressureStrokeOutline`'s output for existing `pen` / omitted-brush tests.
- Maintain strict `noUncheckedIndexedAccess` safety everywhere.

## Tests (input -> expected)

- `packages/core/src/freehand/smooth.test.ts`:
  - Adversarial zigzag `x = 10*i, y = (-1)^i * (N - i)` for `N = 128, 256, 512` with `tolerance = 1.8` -> `stats.candidateChecks <= N`, exact endpoints and pressures preserved.
  - Collinear points -> collapses to endpoints; `fitSmoothBeziers` -> clamped handles (`<= 1/3` segment length); `smoothing = 0, streamline = 0` -> no cubic handles.
- `packages/core/src/pressure-stroke.test.ts`:
  - `pressureStrokeGeometry` on 3-point `(0,0,p=0)->(20,0,p=1)->(20,20,p=0)` width 10 -> smoothed interior radius `5`, adjacent-sample normal `(-1/sqrt(2), 1/sqrt(2))`, matches `pressureStrokeOutline`.
  - Marker pressure range `0.82..1.18` -> narrower taper than pen; existing tests pass unchanged.
- `packages/core/src/freehand-geometry.test.ts`:
  - `brush: "highlighter"` with pressure points -> `pressureOutline === null`; `brush: "marker"` -> gentle taper; legacy omitted brush -> unchanged.
  - Shared `points` array reference across `brush: undefined -> "marker" -> "highlighter"` -> `freehandGeometry` updates `pressureOutline` / `null` without stale `geometryCache` hits.

## Acceptance criteria

- All new presets, O(N) smoothing helpers, shared `pressureStrokeGeometry`, and brush-aware `freehandGeometry` pass unit tests and Biome checks with zero legacy regressions.

## Verification

- `bunx biome check packages/core/src/freehand/presets.ts packages/core/src/freehand/smooth.ts packages/core/src/pressure-stroke.ts packages/core/src/shapes/freehand.ts packages/core/src/freehand/smooth.test.ts packages/core/src/pressure-stroke.test.ts packages/core/src/freehand-geometry.test.ts && bun test packages/core/src/freehand/smooth.test.ts packages/core/src/pressure-stroke.test.ts packages/core/src/freehand-geometry.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.
