# cap-r22-p3-interference-tests: Integration regressions, negative-tolerance bounds, encoder toggle, and 24M-ray timing

- Plan ID: `cap-r22-p3-interference-tests`
- Stage: Wave 2 (after Wave 1 completes)
- `dependsOn`: `["cap-r22-p1-interference-plan", "cap-r22-p2-lattice-guards"]`
- Design source of truth: `design-docs/specs/design-ai-capture.md` Section 33 (33.1, 33.3 MR-3 items 1, 2, 3, 5, 6, 33.4)
- Reference commit (read-only inspiration; do not cherry-pick): `19c1dbf:crates/capture/tests/interference.rs`
- `writePaths`:
  - `crates/capture/tests/interference.rs`
  - `impl-plans/progress/cap-r22-p3-interference-tests.md`
  - `tmp/cap-r22-s1004/cap-r22-p3-interference-tests`
  - `target/cap-r22-p3`
- `sharedPaths`: `[]`
- `artifactRoots`:
  - `target/cap-r22-p3`

## Intent and Context

Wave 1 lands MR-1 (`crates/capture/src/interference.rs`) and MR-2 (`crates/capture/src/lattice.rs`). This plan adds the five remaining integration tests from Section 33.3 MR-3 to `crates/capture/tests/interference.rs` without editing or weakening any of the 29 existing tests, and runs the full `nodetto-capture` debug and release verification gates required by Section 33.4.

## Non-goals

- Do NOT modify any existing test or assertion in `crates/capture/tests/interference.rs` (including `shared_complex_tool_setup_stays_bounded` and `invalid_lattice_inputs_return_without_sampling`).
- Do NOT edit `crates/capture/src/*`, `crates/capture/tests/render.rs`, `crates/capture/tests/overlay.rs`, `crates/capture/tests/census.rs`, or `impl-plans/active/capture-*.md`.
- Do NOT modify or delete `/Users/taco/gits/tacogips/nodetto-app-capture-m10` or `/Users/taco/gits/tacogips/.nodetto-worktree-backup.ok4rv33l`.

## File-Level Changes

### `crates/capture/tests/interference.rs`

Imitate existing test helpers (`scene`, `two`, `run`, `analysed`, `circle`, `box_prism`, `camera`, `PLATE`) in `crates/capture/tests/interference.rs:13-80, 638-785`. Import `nodetto_capture::{render_scene, ImageFormat}` if not already imported. Add these five additive tests:

1. **`single_body_sampling_clips_material_to_the_request_bounds`** (MR-3 item 1):
   - Scene: single analysed body `[Union(0)]` with `box_prism([0.0; 3], 10.0, 20.0, 8.0)`.
   - `LatticeRequest`: `bodies: (0, None)`, `min: [2.0, 4.0, 6.0]`, `max: [7.0, 14.0, 9.0]`, `cell: 1.0`, `tolerance: scene.tolerance`.
   - Call `sample_axis(&request, 2)` -> assert `sample.hit && !sample.capped`, `sample.rays == 256`, `sample.min == [2.0, 4.0, 6.0]`, `sample.max == [7.0, 14.0, 8.0]`, and `(sample.volume - 100.0).abs() <= 100.0 * 1e-12`.
2. **`plan_and_sample_axis_totality_guards`** (MR-3 items 2 & 3a):
   - `plan` with 2 weight-1 candidates, `total = 1`, `target_cell = 0.25`, `budget = 768` -> terminates promptly with `checked == 1` and finite `cell`; with `budget = 10_000_000` still returns `checked == 1` (never 2).
   - `plan` with 1 weight-0 candidate, `total = 1`, `target_cell = 0.25`: `budget = 767` -> `(f64::INFINITY, 0)`; `budget = 768` -> `checked == 1`.
   - `plan` with 1 candidate having `weight = u64::MAX / 768 + 1`, `total = 1`, `target_cell = 0.25`, `budget = u64::MAX` -> `(f64::INFINITY, 0)` (no `u64` saturation false pass).
   - `sample_axis` on a 2-body scene: `tolerance = f64::NAN`, `bodies = (2, None)` (out-of-range `bodies.0`), and `bodies = (0, Some(2))` (out-of-range `bodies.1`) -> each returns `rays == 0` and `!hit`.
3. **`negative_tolerance_preserves_positive_overlap_bounds`** (MR-3 item 3b, CAP-R22-02 exact test name):
   - **Paired fixture**: matching XY footprints (e.g., `[0.0..4.0] x [0.0..4.0]`) sampled along Z (`axis = 2`) over request `min = [0.0, 0.0, 0.0]`, `max = [4.0, 4.0, 4.0]`, `cell = 1.0`. Body 0 = `[Union([0..1]), Union([2..3])]`, Body 1 = `[Union([0..1]), Union([3..4])]` (one positive overlap on `Z = [0, 1]` and a separate touching plane at `Z = 3`). Call `sample_axis` at `tolerance = -0.01` and `tolerance = 0.0`: assert both have `hit == true`, equal `volume`, equal `min`, equal `max`, and `max[2] == 1.0` (fails without MR-2 clamp where unclamped `max[2] == 3.0`).
   - **Single-body fixture**: `bodies: (0, None)` over the same `min = [0.0, 0.0, 0.0]`, `max = [4.0, 4.0, 4.0]`, `cell = 1.0`, `axis = 2` request, with one body built from two matching-XY `Union` slabs at `Z = [0, 1]` and `Z = [4, 5]` (the inclusive `active_step` bounds check admits `Z = [4, 5]` and clipping yields `[4, 4]`; unclamped `tolerance = -0.01` widens `max[2]` to `4.0`). Call `sample_axis` at `tolerance = -0.01` and `tolerance = 0.0`: assert both have `hit == true`, equal `volume`, equal `min`, equal `max`, and `max[2] == 1.0`.
4. **`encoded_capture_reports_analysis_without_changing_either_image_format`** (MR-3 item 5, CAP-R22-04 exact test name):
   - Clone `PLATE` bytes (`crates/capture/src/scene.rs:317-342` header layout): set `bytes[8..12]` (`width`) and `bytes[12..16]` (`height`) to `64_u32.to_le_bytes()`.
   - Create `enabled` with `enabled[28..32]` set to `1_u32.to_le_bytes()` (`analyse = true`, `draw_interference = false`, preserving `PLATE`'s budget in `bytes[32..36]`).
   - Create `disabled` from `enabled` with `disabled[28..36].fill(0)` (`analyse = false`, `draw_interference = false`, `budget = 0`).
   - For `format in [ImageFormat::Png, ImageFormat::Jpeg { quality: 90 }]`:
     - Run `one = render_scene(&enabled, format, 1).unwrap()` and `five = render_scene(&enabled, format, 5).unwrap()`.
     - Assert `one.image == five.image` and `one.report == five.report`.
     - Assert `one.report` contains `r#""analysis":{"cell":0.250,"candidates":1,"checked":1"#` and `r#""pairs":[{"a":0,"b":1,"volume":"#`.
     - Run `off = render_scene(&disabled, format, 1).unwrap()`.
     - Assert `one.image == off.image` and `off.report.ends_with(r#""analysis":null,"pairs":[]}"#)`.
5. **`two_hundred_bodies_sharing_a_twenty_thousand_point_loop_fit_the_time_budget`** (MR-3 item 6, release-only):
   - Annotate with `#[test]` and `#[cfg_attr(debug_assertions, ignore = "release only")]`.
   - Build one circular prism at origin `[100.0, 100.0, 0.0]`, height `5.0`, single loop `circle([0.0, 0.0], 50.0, 20_000)`.
   - 200 analysed bodies each `[Union(0)]`, off-scene camera (`camera([0.0, 0.0, -1.0], [1000.0, 1000.0, 0.0], 5.0)`), default `budget_million_rays == 24`, `draw_interference = false`.
   - Measure `run(&scene, 1)` on 1 thread, print elapsed ms, and assert `elapsed.as_millis() < 5_000`, `(analysis.candidates, analysis.checked, analysis.unchecked_count) == (19_900, 19_900, 0)`, `analysis.cell == 6.25`, and `pairs.len() == 19_900`.
   - If transient host load affects timing, retry up to three attempts alone and log all runs; never relax the 5,000 ms deadline.

## Invariants and Pitfalls

- **Header byte offsets for `PLATE` mutation**: `draw_interference` is bit 1 of `u32` at bytes `28..32`; leaving bit 1 set would draw M17 hatching and make `enabled.image != disabled.image`. Clearing bit 1 (`options = 1`) isolates the `analyse` toggle cleanly while `crates/capture/tests/overlay.rs` continues covering M17 hatching.
- **Exact test names**: `negative_tolerance_preserves_positive_overlap_bounds` and `encoded_capture_reports_analysis_without_changing_either_image_format` must match Section 33.4 `--exact` verification commands verbatim.
- **Single-body negative-tolerance slab**: Use `Z = [4, 5]` (NOT `Z = [5, 6]`), because `active_step` (`lattice.rs:173-177`) uses inclusive bounds `lo <= max && hi >= min` and would cull `[5, 6]` before casting.

## Concurrency, Drift, and Progress Tracking

- Read `crates/capture/tests/interference.rs` fresh before editing; record `git hash-object` before and after in `impl-plans/progress/cap-r22-p3-interference-tests.md`.
- Record date, executed verification commands, exit codes, release timings (including the 200-body 24M-ray elapsed ms), and complete log paths under `tmp/cap-r22-s1004/cap-r22-p3-interference-tests/` in `impl-plans/progress/cap-r22-p3-interference-tests.md`. Never place `*.test.ts` under `tmp/`.

## Acceptance Criteria

1. All five additive tests exist in `crates/capture/tests/interference.rs` with zero edits to existing tests.
2. Targeted debug tests (`negative_tolerance_preserves_positive_overlap_bounds`, `encoded_capture_reports_analysis_without_changing_either_image_format`, `--test overlay`, `--test census hidden_shared_cut_is_reported_without_interference`) and the full `nodetto-capture` debug test suite pass (`0 failed`).
3. Release `--test interference` (including `two_hundred_bodies_sharing_a_twenty_thousand_point_loop_fit_the_time_budget` under 5,000 ms and zero ignored tests) and release `--test render` pass (`0 failed`).
4. Scoped `rustfmt --check` and `cargo clippy --all-targets -D warnings` pass with zero warnings.

## Verification Commands

Run sequentially in the foreground (each must exit 0 and write a complete log):

1. `mkdir -p tmp/cap-r22-s1004/cap-r22-p3-interference-tests && rustfmt --edition 2021 --check crates/capture/tests/interference.rs > tmp/cap-r22-s1004/cap-r22-p3-interference-tests/fmt.log 2>&1`
   - Evidence: clean formatting of owned test file.
2. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p3 cargo clippy -p nodetto-capture --all-targets -- -D warnings > tmp/cap-r22-s1004/cap-r22-p3-interference-tests/clippy.log 2>&1`
   - Evidence: zero clippy warnings across all crate targets.
3. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p3 cargo test -p nodetto-capture --test interference negative_tolerance_preserves_positive_overlap_bounds -- --exact > tmp/cap-r22-s1004/cap-r22-p3-interference-tests/neg-tol.log 2>&1`
   - Evidence: paired and single-body negative-tolerance bounds regression passes (`1 passed; 0 failed`).
4. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p3 cargo test -p nodetto-capture --test interference encoded_capture_reports_analysis_without_changing_either_image_format -- --exact > tmp/cap-r22-s1004/cap-r22-p3-interference-tests/encoded-toggle.log 2>&1`
   - Evidence: PNG and JPEG analysis-toggle byte equality with hatching disabled passes (`1 passed; 0 failed`).
5. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p3 cargo test -p nodetto-capture --test overlay > tmp/cap-r22-s1004/cap-r22-p3-interference-tests/overlay.log 2>&1`
   - Evidence: all M17 overlay tests pass unchanged (`0 failed`).
6. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p3 cargo test -p nodetto-capture --test census hidden_shared_cut_is_reported_without_interference -- --exact > tmp/cap-r22-s1004/cap-r22-p3-interference-tests/census-hidden.log 2>&1`
   - Evidence: hidden-body census attribution passes unchanged (`1 passed; 0 failed`).
7. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p3 cargo test -p nodetto-capture > tmp/cap-r22-s1004/cap-r22-p3-interference-tests/debug-all.log 2>&1`
   - Evidence: full debug `nodetto-capture` crate suite passes (`0 failed`).
8. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p3 cargo test --release -p nodetto-capture --test interference -- --nocapture > tmp/cap-r22-s1004/cap-r22-p3-interference-tests/release-interference.log 2>&1`
   - Evidence: all 34 interference tests pass in release with `0 failed; 0 ignored`, including `two_hundred_bodies_sharing_a_twenty_thousand_point_loop_fit_the_time_budget` under 5,000 ms.
9. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p3 cargo test --release -p nodetto-capture --test render > tmp/cap-r22-s1004/cap-r22-p3-interference-tests/release-render.log 2>&1`
   - Evidence: all render tests (including Plate RGB digest `0x093f_f8ec_cdac_365b` and single-thread budget) pass in release (`0 failed; 0 ignored`).

## Implementation progress (2026-12-01)

All five additive tests and plan-local verification gates are complete; see `impl-plans/progress/cap-r22-p3-interference-tests.md` for source hashes, commands, results, and logs. Formal review and integration remain downstream.
