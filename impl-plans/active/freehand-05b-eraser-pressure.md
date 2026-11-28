# freehand-05b-eraser-pressure — Even-Odd Painted-Region Gating and Variable-Width Pressure Outline Splitting

- Wave: 2 (continuation s985; split 2 of 3 from `freehand-05-core-eraser`) | `dependsOn`: `freehand-05a-eraser-caps-dash` | Design: `design-docs/specs/design-freehand.md` (Sections 3 `FH-D02`, 5.4 steps 3-4)
- Owned source/tests: `packages/core/src/freehand/eraser.ts`, `packages/core/src/freehand/eraser.test.ts`
- Plan file: `impl-plans/active/freehand-05b-eraser-pressure.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Add renderer-equivalent variable-width pressure stroke hit-testing and splitting with O(N) `fill-rule="evenodd"` painted-region gating inside `splitRunByEraser` in `packages/core/src/freehand/eraser.ts`, matching `freehandGeometry` (`packages/core/src/shapes/freehand.ts:95-106`) and `sketchGeometry` dispatch for `"pen"`, `"marker"`, and brushless legacy strokes (`brush === undefined`), and reconcile the Wave-4 WIP pressure-interpolation test at `eraser.test.ts:188-204`.
Non-goals: do NOT implement `planEraseSegment` (owned by Wave 3 `freehand-05c-eraser-planner`); do NOT modify `packages/core/src/pressure-stroke.ts`, `packages/core/src/shapes/freehand.ts`, or `packages/core/src/index.ts`; do NOT regress any `05a` cap or dashed tests.

## Changes

1. `packages/core/src/freehand/eraser.ts` (consume `pressureStrokeGeometry` from `packages/core/src/pressure-stroke.ts:129` and `pressureRangeForBrush` from `packages/core/src/freehand/presets.ts:73`):
   - **Renderer-aligned pressure dispatch (`FH-D02`)**: in `splitRunByEraser`, enter the variable-width pressure branch iff `style.brush !== "highlighter" && hasPressure && pattern.length === 0` (covering `"pen"`, `"marker"`, and legacy brushless `style.brush === undefined`), computing `geometry = pressureStrokeGeometry(run, closed, strokeWidth, pressureRangeForBrush(style.brush), 0.5)`.
   - **Exact rendered outline boundary `∂O` & O(N) `fill-rule="evenodd"` painted-region gate**:
     - Closed strokes: compound polygons `P_left = geometry.left` and `P_right = [...geometry.right].reverse()`; `isInPaintedOutline(P) = evenOddRayCast(P, P_left) !== evenOddRayCast(P, P_right)`.
     - Open strokes: polygon `P_open = [...geometry.left, ...[...geometry.right].reverse()]` plus ONLY the two rendered exterior semicircular end half-disks `H_start` (radius `r_0`, exterior half-plane `(Q - samples[0]) . u_start >= 0`, `u_start = unit(samples[0] - samples[1])`) and `H_end` (radius `r_{n-1}`, `u_end = unit(samples[n-1] - samples[n-2])`) — NEVER full endpoint disks! Define `isInPaintedOutline(P) = evenOddRayCast(P, P_open) !== inHalfDisk(P, H_start) !== inHalfDisk(P, H_end)`.
     - Exact O(1) distance from `E = seg(from, to)` to exterior semicircular arc `arc(O, r, u, leftEnd, rightEnd)`: clip `E` to exterior half-plane `(X - O) . u >= 0` yielding `E_ext`, then `min(pointToSegDist(leftEnd, E), pointToSegDist(rightEnd, E), E_ext ? Math.max(0, pointToSegDist(O, E_ext) - r) : Infinity)`.
     - Compute `paintedFrom = isInPaintedOutline(from)` and `paintedTo = isInPaintedOutline(to)` (2 O(N) passes). Sweep rendered outline edges `L_i`, `R_i` (plus `arc_start` at `i === 0` and `arc_end` at `i === n - 2` on open strokes) in one O(N) pass recording closest hit boundary point `closest*` and unit normal `n*`; verify non-canceling boundary via `isInPaintedOutline(closest* + eps * n*) || isInPaintedOutline(closest* - eps * n*)` (at most 2 O(N) passes -> strictly O(N) overall).
     - If `!paintedFrom && !paintedTo && !hitsPaintedBoundary`: return `{ hit: false, runs: [{ points: run, sStart: 0 }] }` immediately (untouched miss — never flattens or mutates).
   - **O(1) per-segment coverage interval `[t_lo, t_hi] <= [0, 1]`**:
     - For each ribbon quad `Q_i = (left[i], left[j], right[j], right[i])` with cross-sections `S_i(0) = seg(left[i], right[i])` and `S_i(1) = seg(left[j], right[j])`, test painted hit (`(paintedFrom && from in Q_i) || (paintedTo && to in Q_i) || segToSegDist(E, L_i) <= R || segToSegDist(E, R_i) <= R || (open && i === 0 && dist(E, arc_start) <= R) || (open && i === n - 2 && dist(E, arc_end) <= R) || (paintedFrom && paintedTo && (segIntersectsSeg(E, S_i(0)) || segIntersectsSeg(E, S_i(1))))`).
     - When painted-hit, compute `[t_lo, t_hi]` as the hull of: (1) closed-form quadratic `capsuleInterval` on `L_i(t)` and `R_i(t)` with radius `R`; (2) `t = 0` if `S_i(0)` or `arc_start` is hit; (3) `t = 1` if `S_i(1)` or `arc_end` is hit; (4) exact bilinear slice parameter `t` for painted `from`/`to` inside `Q_i` solving `(P - L_i(t)) x (R_i(t) - L_i(t)) = 0`, expanded by `R / Math.max(1e-6, ||samples[j] - samples[i]||)` clamped to `[0, 1]`.
     - Interpolate `(x, y)` AND `pressure` linearly on `samples[i] -> samples[j]` at `t_lo` and `t_hi`, record `sStart`, and wrap closed pressured runs seamlessly on a single cut.

2. `packages/core/src/freehand/eraser.test.ts`:
   - Reconcile the Wave-4 WIP test (`eraser.test.ts:188-204`, `FH-DR-02`/`FH-P5-02`): pass `brush: "highlighter"` on the uniform-capsule cut-pressure test (preserving exact `0.3` and `0.7` expectations) AND add a variable-width pressured cut-boundary test (brushless legacy / `"pen"` on `(0,0,p=0)->(20,0,p=1), w=4` at `(10,0), r=2` -> bilinear slice bounds `[0.4, 0.6]`, cut pressures `~0.4`/`0.6`).
   - Add all variable-width pressure and even-odd hole regressions below.

## Pitfalls

- NEVER test full endpoint disks at open stroke ends — `(5, 6.4), R = 1` on `(0,0,p=0)->(10,0,p=1), w=10` would falsely hit a full radius-9 disk centered at `(10, 0)`! Test ONLY the exterior semicircular arc `arc_end` (`x >= 10`).
- NEVER skip the `fill-rule="evenodd"` painted-region gate: `(50, 50), R = 1` sits inside ribbon quads of the closed figure-8 `(0,0),(100,100),(0,100),(100,0), p=0.5, w=20` yet is unpainted under SVG `fill-rule="evenodd"`.
- NEVER exclude legacy brushless (`brush === undefined`) undashed pressure strokes from variable-width pressure coverage — `freehandGeometry` renders them with `pressureStrokeOutline`.
- Keep all loops strictly O(N) and `noUncheckedIndexedAccess`-safe.

## Tests (input -> expected) in `packages/core/src/freehand/eraser.test.ts`

- Tapered 2-point stroke `(0,0,p=0)->(10,0,p=1), w=10` tested for BOTH `brush: "pen"` AND brushless legacy (`brush: undefined`): `(5,6.1), R=1` -> `hit: true`, cuts around `[0.514, 0.594]`; `(5,6.4), R=1` -> `hit: false`, original run untouched.
- Interior-joint 3-point pen `(0,0,p=0)->(20,0,p=1)->(20,20,p=0), w=10`: `(20,-7), R=1` (outside smoothed mitered corner) -> `hit: false`, untouched; probe on smoothed mitered edge -> `hit: true`.
- Marker brush (`brush: "marker"`, gentle pressure range `[0.82, 1.18]`): probe inside marker outline hits; probe outside marker outline (where wider pen `1.8x` would hit) misses.
- Closed self-intersecting figure-8 `(0,0),(100,100),(0,100),(100,0), p=0.5, w=20`: `(50,50), R=1` (even-odd hole) -> `hit: false`, original run untouched; `(25,25), R=1` (painted arm) and `(60,50), R=1` (painted wall next to hole) -> `hit: true`.
- Reconciled uniform-capsule pressure interpolation (`brush: "highlighter"` -> `0.3`/`0.7`) AND variable-width brushless/`"pen"` pressure interpolation (`~0.4`/`0.6`).

## Acceptance criteria

- All variable-width pressure (`pen`, `marker`, brushless legacy), exterior half-cap, mitered interior-joint, and even-odd hole regressions pass alongside all prior `05a` tests in `packages/core/src/freehand/eraser.test.ts` with zero Biome issues.

## Verification

- `bunx biome check packages/core/src/freehand/eraser.ts packages/core/src/freehand/eraser.test.ts && bun test packages/core/src/freehand/eraser.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, verification command, exit status, and pass/fail counts.
