# cap-r22-p2-lattice-guards: Sampler body-ID domains, tolerance clamp, and empty-step short-circuit

- Plan ID: `cap-r22-p2-lattice-guards`
- Stage: Wave 1 (parallel with `cap-r22-p1-interference-plan`)
- `dependsOn`: `[]`
- Design source of truth: `design-docs/specs/design-ai-capture.md` Section 33 (33.1, 33.3 MR-2 & MR-3 item 4, 33.4)
- Reference commit (read-only inspiration; do not cherry-pick): `19c1dbf:crates/capture/src/lattice.rs`
- `writePaths`:
  - `crates/capture/src/lattice.rs`
  - `impl-plans/progress/cap-r22-p2-lattice-guards.md`
  - `tmp/cap-r22-s1004/cap-r22-p2-lattice-guards`
  - `target/cap-r22-p2`
- `sharedPaths`: `[]`
- `artifactRoots`:
  - `target/cap-r22-p2`

## Intent and Context

During reconciliation of `6280745` and `19c1dbf` against `main` (`de9e084`), `crates/capture/src/lattice.rs` was confirmed to supersede `19c1dbf` (shared `ViewCache`, streamed 3-row level 0, small-loop reservation across axes, centre-witness retention, `BoundaryBudget`, `sample_body_axis_with`), while three narrow guards from `19c1dbf` are missing:

1. **Separated validation domains (CAP-R22-01)**: `valid_request` (`lattice.rs:681-689`) does not reject `NaN` tolerance, and visible samplers (`sample_axis` at `:710`, `sample_pair` at `:729`) do not reject out-of-range `request.bodies.0` / `request.bodies.1` before casting level-0 rays. Meanwhile, `sample_body_axis_with` (`:770-793`) ALSO calls `valid_request`, and `census::resolve_hidden` (`crates/capture/src/census.rs:212-215`) passes hidden suffix IDs (`scene.bodies.len() + index`). Putting a visible-only body check inside `valid_request` would break hidden-body census attribution (`hiddenEmptiedByStep`). Therefore shared validation and visible-only body-ID checks MUST be kept separate.
2. **Non-negative tolerance clamping (CAP-R22-02)**: `AxisFold::cast` (`lattice.rs:347-366`) passes `request.tolerance` unclamped into `overlap(a, b, ...)` (`crates/capture/src/interval.rs:52-73`) and single-body `span > request.tolerance` (`:356`). When `tolerance < 0.0`, zero-length touching or clipped boundary intervals (`length == 0.0 > tolerance`) update `first`/`last` (paired) or `end` (single-body), widening reported hit `min`/`max` bounds whenever a real positive overlap exists on the same ray.
3. **Empty-interval Boolean short-circuit (CAP-R22-03)**: `AxisFold::cast` (`:315`) and `sample_body_axis_with` (`:841`) evaluate `Op::Difference` and `Op::Intersection` steps even when `current.is_empty()`. Because `Difference(empty, X) = empty` and `Intersection(empty, X) = empty`, skipping those steps preserves Boolean geometry and step liveness identically while consuming zero scan/triangle allowance from `BoundaryBudget::charge_scan` (`:40-53`) and avoiding premature exhaustion on empty rays.

## Non-goals

- Do NOT add `AxisBody::index_steps` 8x8 tile indexing (already passes `release_many_holes_budget` in 547 ms < 2,000 ms).
- Do NOT alter `BoundaryBudget` constants, `crates/capture/src/interval.rs`, `crates/capture/src/interference.rs`, `crates/capture/src/census.rs`, or `crates/capture/tests/interference.rs`.
- Do NOT relax or alter any existing pinned test assertions (`prism_scan_control_pin == 74_235_264`, `phase_allowances_carry_over_between_bodies_and_view_pairs`, `stacked_scans_are_bounded_for_pair_and_census`, `moderate_mesh_analysis_obeys_request_triangle_ceiling`, `hidden_shared_cut_is_reported_without_interference`).
- Do NOT modify or delete `/Users/taco/gits/tacogips/nodetto-app-capture-m10` or `/Users/taco/gits/tacogips/.nodetto-worktree-backup.ok4rv33l`.

## File-Level Changes

### `crates/capture/src/lattice.rs`

Follow existing idioms in `crates/capture/src/lattice.rs:302-372, 681-794, 840-909, 1000-1450` and `#![forbid(unsafe_code)]` / basic-arithmetic-only rules.

1. **Shared `valid_request` vs visible-only `valid_visible_bodies`** (`lattice.rs:681-749, 770-793`):
   - In `valid_request(request: &LatticeRequest) -> bool`: add `!request.tolerance.is_nan()` ONLY. Do NOT check `scene.bodies` inside `valid_request`.
   - Add `fn valid_visible_bodies(request: &LatticeRequest) -> bool`: returns `request.scene.bodies.get(request.bodies.0 as usize).is_some() && request.bodies.1.is_none_or(|b| request.scene.bodies.get(b as usize).is_some())`.
   - In `sample_axis` (`:711`): return `empty_sample(request)` if `axis > 2 || !valid_request(request) || !valid_visible_bodies(request)`.
   - In `sample_pair` (`:737`): return `[empty_sample(request); 3]` if `!valid_request(request) || !valid_visible_bodies(request)`.
   - In `sample_body_axis_with` (`:778-793`): preserve the existing `valid_request(request)` call and the existing two-domain lookup (`scene.bodies.get(index).or_else(|| index.checked_sub(scene.bodies.len()).and_then(|i| scene.hidden.get(i)))`), which accepts both visible and hidden suffix IDs and returns `empty_sample(request)` with `rays == 0` for IDs outside both collections.
2. **Non-negative tolerance clamping in `AxisFold::cast`** (`lattice.rs:347-366`):
   - Compute `let tolerance = request.tolerance.max(0.0);`.
   - Pass `tolerance` to `overlap(a, b, tolerance)` (`:349`) and compare `span > tolerance` (`:356`).
3. **Empty-interval Boolean short-circuit** (`lattice.rs:315, 841`):
   - In `AxisFold::cast` (`:315`), at the start of `for &(op, index) in steps`: if `op != Op::Union && current.is_empty()`, `continue;` before AABB/view lookup, `budget.charge_scan`, or `prism.intervals`.
   - In `sample_body_axis_with` (`:841`), at the start of `for (i, step) in body.steps.iter().enumerate()`: if `step.op != Op::Union && scratch.bodies[0].is_empty()`, `continue;` (because `scratch.bodies[0]` stays empty, `material` is guaranteed `false`, and `marks` does not receive `i`).
4. **Unit tests in `crates/capture/src/lattice.rs` (`mod scan_tests`)**:
   - Imitate `stacked_scans_are_bounded_for_pair_and_census` (`lattice.rs:1404-1449`), using `reset_scan_visits()`, `reset_triangle_visits()`, `scan_visits()`, `triangle_visits()`, `sample_pair`, and `sample_body_axis_with`.
   - Construct a scene with:
     - Tool 0: a small box prism at `[0.0..1.0] x [0.0..1.0] x [0.0..1.0]`.
     - Tool 1: a closed box mesh covering `[0.0..10.0] x [0.0..10.0] x [0.0..10.0]` (nonzero `triangle_cost`).
     - Body 0: `[Union(0), Difference(1)]` (and also verify an `Intersection(1)` variant).
     - Body 1: `[Union(0)]` (for pair sampling).
   - Add two tests (or one pair + one census test):
     - **Pair sampling** (`empty_boolean_step_skips_scan_and_preserves_budget_in_pair`):
       - Missing-base request `[5.0, 5.0, 0.0]..[10.0, 10.0, 10.0]`, `cell = 1.0`, `refinement = 0`, `triangle_limit = 0` (for both `Difference` and `Intersection`): assert `scan_visits() == 0`, `triangle_visits() == 0`, all 3 axes have `!hit`, `!boundary_exhausted`, and `!capped`.
       - Hitting-base control request `[0.0, 0.0, 0.0]..[1.0, 1.0, 1.0]`, `cell = 1.0`, `refinement = 0`, `triangle_limit = 0` (for both `Difference` and `Intersection`): Tool 0 (`Union(prism)`) has zero triangle cost and makes `current` non-empty, so Tool 1 (`mesh`) IS charged against `triangle_limit = 0`; assert `samples.iter().any(|s| s.boundary_exhausted && s.capped)`.
     - **Census sampling** (`empty_boolean_step_skips_scan_and_preserves_budget_in_census`):
       - Same missing-base request `[5.0, 5.0, 0.0]..[10.0, 10.0, 10.0]` with `sample_body_axis_with(..., &mut budget, &mut triangles_left, &solid)` where `triangles_left = 0` (for both `Difference` and `Intersection`): assert `scan_visits() == 0`, `triangle_visits() == 0`, `!sample.boundary_exhausted`, `!sample.capped`, and `budget` is NOT zeroed early.
       - Hitting-base control request `[0.0, 0.0, 0.0]..[1.0, 1.0, 1.0]` with `triangles_left = 0`: assert `sample.boundary_exhausted && sample.capped && budget == 0`.
     - **Hidden-body suffix guard check** (optional unit check alongside existing census tests): confirm `sample_body_axis_with` still resolves `scene.bodies.len()` into `scene.hidden[0]` and rejects `scene.bodies.len() + scene.hidden.len()` with `rays == 0`.

## Invariants and Pitfalls

- **Never put `scene.bodies.get(...)` inside `valid_request`**: `sample_body_axis_with` calls `valid_request` at line 781 before resolving `scene.hidden` at lines 787-791; violating this breaks `hidden_shared_cut_is_reported_without_interference` (`hiddenEmptiedByStep:1`).
- **Keep `sample_body_axis_with` liveness semantics identical**: Skipping `step.op != Op::Union` when `scratch.bodies[0].is_empty()` cannot miss any `material == true` mark because `Difference(empty, X)` and `Intersection(empty, X)` always leave `scratch.bodies[0]` empty.
- **Preserved pins**: `prism_scan_control_pin` (body has `[Union]` only), `phase_allowances_carry_over_between_bodies_and_view_pairs`, `stacked_scans_are_bounded_for_pair_and_census`, and `moderate_mesh_analysis_obeys_request_triangle_ceiling` must all pass with exact unmodified assertions.
- **Public signature stability**: `pub fn level0_rays`, `pub fn sample_axis`, and `pub fn sample_body_axis` keep identical signatures.

## Concurrency, Drift, and Progress Tracking

- Read `crates/capture/src/lattice.rs` fresh before editing; record `git hash-object` before and after in `impl-plans/progress/cap-r22-p2-lattice-guards.md`.
- If the file hash changes unexpectedly during execution, stop and record drift in the progress log for serial reconciliation.
- Record date, executed verification commands, exit codes, and complete log paths under `tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/` in `impl-plans/progress/cap-r22-p2-lattice-guards.md`. Never place `*.test.ts` under `tmp/`.

## Acceptance Criteria

1. `valid_request` rejects `NaN` tolerance while preserving hidden suffix body IDs for `sample_body_axis_with`; `sample_axis` and `sample_pair` reject out-of-range visible body IDs with `rays == 0`.
2. `AxisFold::cast` clamps `tolerance = request.tolerance.max(0.0)` for both paired `overlap` and single-body accumulation.
3. Both `AxisFold::cast` and `sample_body_axis_with` short-circuit `op != Op::Union && current.is_empty()` before scanning or charging `BoundaryBudget`.
4. New `lattice::scan_tests` pair and census constrained-budget tests pass, existing `lattice::` pins pass unchanged, and `hidden_shared_cut_is_reported_without_interference` passes unchanged.

## Verification Commands

Run sequentially in the foreground (each must exit 0 and write a complete log):

1. `mkdir -p tmp/cap-r22-s1004/cap-r22-p2-lattice-guards && rustfmt --edition 2021 --check crates/capture/src/lattice.rs > tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/fmt.log 2>&1`
   - Evidence: clean formatting of owned file.
2. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p2 cargo clippy -p nodetto-capture --lib -- -D warnings > tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/clippy.log 2>&1`
   - Evidence: zero clippy warnings on crate library.
3. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p2 cargo test -p nodetto-capture --lib lattice:: > tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/lattice-tests.log 2>&1`
   - Evidence: all existing and new `lattice::scan_tests` (including `prism_scan_control_pin` and constrained-budget short-circuit tests) pass (`0 failed`).
4. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p2 cargo test -p nodetto-capture --lib phase_allowances_carry_over_between_bodies_and_view_pairs > tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/phase-allowances.log 2>&1`
   - Evidence: census and phase-allowance pins pass unchanged (`1 passed; 0 failed`).
5. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p2 cargo test -p nodetto-capture --test census hidden_shared_cut_is_reported_without_interference -- --exact > tmp/cap-r22-s1004/cap-r22-p2-lattice-guards/census-hidden.log 2>&1`
   - Evidence: hidden-body `hiddenEmptiedByStep:1` attribution passes unchanged (`1 passed; 0 failed`).

## Implementation progress

2026-12-01: All four assigned acceptance criteria implemented and plan-local verification passed on the moving shared tree; see `impl-plans/progress/cap-r22-p2-lattice-guards.md` for hashes, command exits, and logs. Formal review and stable integrated verification remain downstream.
