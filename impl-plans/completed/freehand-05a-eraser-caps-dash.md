# freehand-05a-eraser-caps-dash — Cap-Aware Uniform Splitting and Bounded Modular Dashed Splitting

- Wave: 1 (continuation s985; split 1 of 3 from `freehand-05-core-eraser`) | `dependsOn`: none (accepted baseline `6e866cc` checkpointed `flattenStrokeWithPressure`, basic `capsuleInterval`, 1-point `butt`/`square`/`round`, 2-point open `butt` miss, and closed solid seam wrap) | Design: `design-docs/specs/design-freehand.md` (Sections 3 `FH-D02`, 5.4 steps 3-4, plus accepted Step 2 continuation clarification `FH-S985-ZERO-LENGTH-DASH`)
- Owned source/tests: `packages/core/src/freehand/eraser.ts`, `packages/core/src/freehand/eraser.test.ts`
- Plan file: `impl-plans/active/freehand-05a-eraser-caps-dash.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Complete all uniform solid and dashed stroke hit-testing and splitting inside `splitRunByEraser` in `packages/core/src/freehand/eraser.ts`: general multi-segment cap-aware `round`/`butt`/`square` coverage (including exact oriented-strip cut intervals and oblique square-cap corners) and bounded modular dashed stroke splitting (`MAX_DASH_ENUM_CYCLES = 64`, cap-aware zero-length painted dash dots per `FH-S985-ZERO-LENGTH-DASH`, exact eraser-dash intersection, non-wrapping closed dashed seams, and per-survivor `sStart` phase metadata).
Non-goals: do NOT implement variable-width pressure outlines or even-odd hole gating (owned by Wave 2 `freehand-05b-eraser-pressure`); do NOT implement `planEraseSegment` (owned by Wave 3 `freehand-05c-eraser-planner`); do NOT edit `packages/core/src/pressure-stroke.ts`, `packages/core/src/stroke-dash.ts`, `packages/core/src/freehand-gesture.ts`, or `packages/core/src/index.ts`; do NOT modify the Wave-4 WIP test at `packages/core/src/freehand/eraser.test.ts:188-204` (reconciled in `freehand-05b-eraser-pressure`).

## Changes

1. `packages/core/src/freehand/eraser.ts` (imitate `packages/core/src/stroke-dash.ts:20-34` for dash pattern resolution and keep all loops strictly linear O(N) with `noUncheckedIndexedAccess`-safe indexing):
   - Export `MAX_DASH_ENUM_CYCLES = 64`, `EraserSplitStats` (`{ dashChecks: number }`), `EraserSplitStyle` (`{ readonly strokeWidth?: number; readonly strokeCap?: "round" | "butt" | "square"; readonly dash?: VisualStyle["dash"]; readonly strokeDashArray?: readonly number[]; readonly strokeDashOffset?: number; readonly brush?: FreehandBrush }`), and `phasePreservedDashOffset(oldOffset: number, sStart: number, cycle: number): number` computing `((oldOffset + sStart) % cycle + cycle) % cycle`.
   - Extend `splitRunByEraser(run, closed, from, to, radius, style = {}, stats?)`:
     - **General multi-segment cap-aware uniform solid coverage** (`resolvedStrokeDashArray(style).length === 0`, constant half-width `r = (style.strokeWidth ?? 2) / 2`, `cap = style.strokeCap ?? "round"`):
       - Closed strokes and `cap === "round"` keep the exact closed-form `capsuleInterval(a, b, from, to, radius + r)` fast path.
       - Open strokes with `cap === "butt"` or `cap === "square"`: generalize across arbitrary polyline lengths (`points.length >= 2`, not just `points.length === 2`) with an O(1) per-segment oriented-strip interval solver. At an open start (`i === 0`) or open end (`i === points.length - 2`), clip flush to `[0, L]` for `butt` (zero overhang, exact cut interval including corner-only touches) and extend axially by `r` for `square` (exact cut interval including oblique square-cap corners such as `(0,0)->(100,100), w=4` at `(0,-2.6), R=0.1`). Retain capsule/joint coverage at interior polyline vertices (`i > 0` at `t = 0`, `i < points.length - 2` at `t = 1`).
     - **Bounded modular dashed uniform coverage** (`pattern = resolvedStrokeDashArray(style)` non-empty, `cycle = sum(pattern)`, `phaseOffset = ((offset % cycle) + cycle) % cycle`):
       - **Zero-length painted dash clarification (`FH-S985-ZERO-LENGTH-DASH`)**: if `cycle <= 0`, return miss; if every even-indexed (painted) dash entry in `pattern` is `<= 0`, return miss **ONLY when `cap === "butt"`**. For `cap === "round"` and `cap === "square"`, zero-length painted dash intervals (e.g. `[0, 20]`) retain their painted cap geometry at arc-length position `s_d` (disk of radius `r` for `round`, tangent-aligned `2r x 2r` square for `square`) and remain inside bounded modular enumeration.
       - Track cumulative arc length `s_0` (`s_1 = s_0 + L`) in one O(N) pass. Solve the cap-specific continuous axial hit window `[t_lo, t_hi] <= [0, 1]` in O(1); if empty, immediate miss (`0` dash checks).
       - Compute `[s_lo, s_hi] = [s_0 + t_lo * L, s_0 + t_hi * L]` and the actual enumeration window `[enumLo, enumHi]` BEFORE checking `MAX_DASH_ENUM_CYCLES`: `[s_lo, s_hi]` for `round`/`butt` (NO `r + R` expansion!) and `[Math.max(s_0, s_lo - r), Math.min(s_1, s_hi + r)]` for `square`.
       - Enforce `enumCycles = (enumHi - enumLo) / cycle` and increment `stats.dashChecks` per candidate dash checked (`<= (MAX_DASH_ENUM_CYCLES + 2) * (pattern.length / 2)` per segment):
         - Subcase A (`(s_hi - s_lo) >= cycle`): if `enumCycles <= MAX_DASH_ENUM_CYCLES`, enumerate `[enumLo, enumHi]` and intersect each hit dash; if `enumCycles > MAX_DASH_ENUM_CYCLES`, emit `[t_lo, t_hi]` in O(1) (`<= 1` check).
         - Subcase B (`(s_hi - s_lo) < cycle`): if `enumCycles <= MAX_DASH_ENUM_CYCLES`, enumerate `kStart = Math.floor((enumLo + phaseOffset) / cycle)` through `kEnd = Math.floor((enumHi + phaseOffset) / cycle)` via modular arithmetic (never walking from `s = 0`); if `enumCycles > MAX_DASH_ENUM_CYCLES` (dense `square` tangency), check ONLY the 3 cycles nearest `(s_lo + s_hi) / 2` (`kMid - 1 .. kMid + 1`) and preserve untouched if no hit is established.
       - Cut ONLY the eraser's intersection with each hit painted dash (never the full dash). For a hit zero-length dot at `s_d` (`u = (s_d - s_0) / L`), strictly exclude `s_d` from surviving runs (so neither surviving run retains `s_d` as an endpoint that would repaint the erased dot) while keeping neighboring dots untouched and recording exact `sStart` on each surviving `EraserRun`.
       - **Closed dashed seam rule**: for closed dashed strokes with `totalLength % cycle > 1e-6`, do NOT wrap across `s = 0` after one cut; emit the two non-wrapping open runs (`sStart = 0` and `sStart = s_exit`) so `05c` preserves exact dash phase.

## Pitfalls

- NEVER expand `[enumLo, enumHi]` by `r + R` for `round` or `butt` caps (violates `FH-D02` and breaks dense-tangent bounds).
- NEVER reject `[0, 20]` early when `strokeCap` is `"round"` or `"square"` (`FH-S985-ZERO-LENGTH-DASH`); only `"butt"` treats zero-length painted dashes as empty.
- NEVER leave a hit zero-length dot position `s_d` on the boundary of a surviving run, or SVG will repaint the erased dot at the survivor endpoint.
- NEVER cut an entire untouched dash when only part of it intersects the eraser (e.g. `(5, 0), R = 2` on `[10, 30]` butt-capped `w = 4` must cut ONLY `[3, 7]`, leaving `[0, 3]` with `sStart = 0` and `[7, 100]` with `sStart = 7`).
- Keep `packages/core/src/freehand/eraser.ts` strictly `noUncheckedIndexedAccess`-safe with zero DOM/Node APIs and zero heavy regex/nested loops.

## Tests (input -> expected) in `packages/core/src/freehand/eraser.test.ts`

- Preserve all 11 existing checkpoint tests unchanged.
- Open multi-segment `butt` stroke (3+ points): empty space past start/end butt cap misses; corner-only touch hits with exact cut interval; interior vertex still cuts cleanly.
- Open oblique `square`-cap stroke `(0,0)->(100,100), w=4, strokeCap:"square"`: stationary eraser `(0,-2.6), R=0.1` hits (inside oblique cap `axial ≈ -1.838, normal ≈ -1.838`); outside-cap probe misses.
- Butt-capped dashed `(0,0)->(100,0), w=4, strokeDashArray:[10,30]`: gap `(25,0), R=2` -> miss (`hit: false`, original run untouched); `(5,0), R=2` -> cuts ONLY `[3,7]` leaving `[0,3]` (`sStart: 0`, `phasePreservedDashOffset = 0`) and `[7,100]` (`sStart: 7`, `phasePreservedDashOffset = 7`, downstream `dashPolyline` spans `[7,10]`, `[40,50]`, `[80,90]` identical).
- Zero-length dot pattern `[0,20]` (`FH-S985-ZERO-LENGTH-DASH`) on `(0,0)->(100,0), w=4, offset=0`:
  - `strokeCap: "round"` at `(40,0), R=0.25` -> `hit: true`, partial split excludes `x=40` strictly from both survivors while preserving `x=20` on run 0 (`sStart = 0`) and `x=60` on run 1 (`phasePreservedDashOffset` places next dot at `x=60`).
  - `strokeCap: "square"` at `(40,0), R=0.25` -> `hit: true`, same dot exclusion and neighboring dot phase preservation (`x=20`, `x=60`).
  - `strokeCap: "butt"` at `(40,0), R=0.25` -> `hit: false` (untouched).
  - Gap probe `(30,0), R=0.25` for `round` and `square` -> `hit: false` (untouched).
- Dense tangent `strokeDashArray:[0.000001, 0.000001], w=4`, stationary `(50,3), R=1` across `round`/`butt`/`square` -> `stats.dashChecks <= (MAX_DASH_ENUM_CYCLES + 2) * 1`.
- Closed dashed stroke with `totalLength % cycle > 1e-6` cut once -> emits 2 non-wrapping runs preserving phase (`sStart = 0` and `sStart = s_exit`).

## Acceptance criteria

- All cap-aware uniform solid (`round`/`butt`/`square`, multi-segment, oblique square cap) and bounded modular dashed tests (including `[0, 20]` zero-length round/square/butt/gap + neighboring phase preservation, `[10, 30]` partial cut + phase preservation, and `[0.000001, 0.000001]` bounded `dashChecks`) pass in `packages/core/src/freehand/eraser.test.ts` with zero Biome issues.

## Verification

- `bunx biome check packages/core/src/freehand/eraser.ts packages/core/src/freehand/eraser.test.ts && bun test packages/core/src/freehand/eraser.test.ts`

## Progress

2026-11-28: Implemented cap-aware strip coverage, bounded modular dash splitting, zero-length dash dots, phase metadata, and non-wrapping dashed seams. Fresh-read hashes before changes: eraser.ts `c8b75d03657e00528cf59d1dfb317d8adaa32c9b`, eraser.test.ts `64d5a616a4255266059a7e7146022bed2d211289`, plan `6de227f07c86a1dd781c8180e3552b018d2ffba5`. Per-edit snapshots and intentions are recorded under `tmp/freehand-s985/freehand-05a-eraser-caps-dash/`. Focused Biome and Bun gate passed: 18 tests, 0 failures. Formal integrity, adversarial, and integration review remain downstream.

2026-11-29: Addressed TI-05A-01 and TI-05A-02 with explicit dot survivor and phase, cap boundary, joint, and dashed seam assertions. Current eraser.ts hash `85d630363733d25131c34b585583eb75906f8e17`; eraser.test.ts hash `f1b812f81b86fab78fd288bb15d185e0c59a7e08`. Focused Biome and Bun gate passed: 18 tests, 0 failures, 112 assertions. Independent review remains pending.

2026-11-29: Addressed ADV-05A-01, ADV-05A-02, and ADV-05A-03 with exterior-joint gating, square cap trimming, and phase-aligned dashed seam wrapping. Current eraser.ts hash `014847eda5b0ec29b32a4e11861620097627a7a6`; eraser.test.ts hash `10f3ac0f6daeb6b78d8dac0b4e8f5d04b9ccee4b`. Focused Biome and Bun gate passed: 21 tests, 0 failures, 128 assertions. Independent re-review remains pending.
