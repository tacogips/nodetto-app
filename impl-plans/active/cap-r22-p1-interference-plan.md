# cap-r22-p1-interference-plan: Public `plan` totality, `u128` work accounting, and thread guard

- Plan ID: `cap-r22-p1-interference-plan`
- Stage: Wave 1 (parallel with `cap-r22-p2-lattice-guards`)
- `dependsOn`: `[]`
- Design source of truth: `design-docs/specs/design-ai-capture.md` Section 33 (33.1, 33.3 MR-1, 33.4)
- Reference commit (read-only inspiration; do not cherry-pick): `19c1dbf:crates/capture/src/interference.rs`
- `writePaths`:
  - `crates/capture/src/interference.rs`
  - `impl-plans/progress/cap-r22-p1-interference-plan.md`
  - `tmp/cap-r22-s1004/cap-r22-p1-interference-plan`
  - `target/cap-r22-p1`
- `sharedPaths`: `[]`
- `artifactRoots`:
  - `target/cap-r22-p1`

## Intent and Context

During reconciliation of unmerged `feat/ai-capture-m10` commits `6280745` and `19c1dbf` against `main` (`de9e084`), `crates/capture/src/interference.rs` was confirmed to supersede most of `19c1dbf` (sweep-and-prune candidate search, `ViewCache`, triangle ceilings, `capped_without_hit`, `incomplete`, `add_view_pairs_with`), but three totality guards from `19c1dbf` are missing on `main`:

1. `pub fn plan` (`crates/capture/src/interference.rs:175-204`) iterates all `candidates` in the cell-doubling loop and returns `(cell, candidates.len())` instead of slicing `&candidates[..checked]` for `checked = total as usize`. When a caller supplies `total < candidates.len()` and `budget` fits only `total` candidates, `plan` loops forever; when `budget` fits more, it over-reports `checked > total`.
2. `Candidate::work` (`:24-26`) and `plan` (`:183, 198`) omit `.max(1)` on `weight` (inconsistent with `sample` at `:266`) and accumulate work in saturating `u64`, allowing a saturated `u64::MAX` to falsely satisfy `work <= budget` when `budget == u64::MAX`.
3. `analyse_scene_with` (`:354`) checks `checked < 2 || threads == 1`; if an internal caller passes `threads == 0`, `checked.div_ceil(threads)` divides by zero.

## Non-goals

- Do not edit `collect_candidates`, `collect_candidates_impl`, `sample`, `add_view_pairs_with`, or `ViewCache`.
- Do not edit `crates/capture/src/lattice.rs`, `crates/capture/src/report.rs`, `crates/capture/src/lib.rs`, `crates/capture/tests/interference.rs`, or `crates/capture/tests/render.rs`.
- Do not change report JSON fields, candidate ordering, or work-budget values for valid scenes.
- Do not modify or delete `/Users/taco/gits/tacogips/nodetto-app-capture-m10` or `/Users/taco/gits/tacogips/.nodetto-worktree-backup.ok4rv33l`.
- Do not run workspace-wide formatters or git commands that alter branches, worktrees, or commits.

## File-Level Changes

### `crates/capture/src/interference.rs`

Follow the existing module style (`crates/capture/src/interference.rs:23-27, 175-204, 305-382`) and `#![forbid(unsafe_code)]` / basic-arithmetic-only rules (`+ - * /`, `sqrt`; no trig, `mul_add`, `powf`, `powi`).

1. **`Candidate::work(&self, cell: f64) -> u128`** (`interference.rs:23-27`):
   - Compute `u128::from(lattice::level0_rays(self.min, self.max, cell)) * u128::from(self.weight.max(1))`.
2. **`pub fn plan(candidates: &[Candidate], total: u64, target_cell: f64, budget: u64) -> (f64, usize)`** (`interference.rs:175-204`):
   - Preserve the existing invalid-target guard: if `!target_cell.is_finite() || target_cell <= 0.0`, return `(target_cell, 0)`.
   - Compute `limit = usize::try_from(total).unwrap_or(usize::MAX).min(candidates.len())`.
   - Count `minimum_fits` across `&candidates[..limit]` by accumulating `u128::from(MIN_RAYS) * u128::from(candidate.weight.max(1))` against `u128::from(budget)`.
   - If `(minimum_fits as u64) < total`, return `(f64::INFINITY, minimum_fits)`.
   - Otherwise `checked = total as usize` (guaranteed `<= limit <= candidates.len()`). In the cell-doubling loop, sum `pair.work(cell)` in `u128` over `&candidates[..checked]` until `work <= u128::from(budget)` and return `(cell, checked)`.
3. **`allocate` and `analyse_scene_with`** (`interference.rs:305-382`):
   - Update `fn allocate(budget: u64, work: u128, total_work: u128) -> u64` using `(u128::from(budget) * work / total_work) as u64`.
   - In `analyse_scene_with`, compute `work: u128` over `&candidates[..checked]` (guard `total_work` is always `>= 768` whenever `checked > 0` because of `weight.max(1)`).
   - Guard single-threaded execution with `if checked < 2 || threads <= 1` (`:354`) so `threads == 0` executes single-threaded instead of panicking in `checked.div_ceil(threads)`.
4. **Unit tests in `crates/capture/src/interference.rs` (`mod tests`)**:
   - Update `weighted_refinement_spends_no_more_than_its_proportional_allowances` (`:456-500`) for `Candidate::work`'s `u128` return type without weakening any assertion.
   - Add unit tests:
     - `plan_respects_total_below_slice_len_zero_weight_and_u64_max_overflow`:
       - 2 weight-1 candidates, `total = 1`, `budget = 768` -> terminates promptly with `(cell, 1)` (`cell` finite); with large budget still returns `checked == 1` (not 2).
       - 1 candidate with `weight = 0`, `total = 1`, `budget = 767` -> `(f64::INFINITY, 0)`; `budget = 768` -> `checked == 1`.
       - 1 candidate with `weight = u64::MAX / 768 + 1`, `total = 1`, `budget = u64::MAX` -> `(f64::INFINITY, 0)` (no `u64` saturation false pass).
     - `analyse_scene_with_zero_threads_matches_single_thread`:
       - Calls `analyse_scene_with` on `plate-iso.ncs1` with `threads = 0` and asserts exact equality with `threads = 1`.

## Invariants and Pitfalls

- **Termination proof for `plan`**: When `(minimum_fits as u64) >= total`, `checked == total as usize <= candidates.len()`, and the minimum `u128` work across `&candidates[..checked]` at `cell = f64::INFINITY` (16 cells per side = `MIN_RAYS = 768`) is already proven `<= u128::from(budget)`. Therefore doubling `cell *= 2.0` always terminates.
- **No `total > candidates.len()` underflow/OOB**: Because `minimum_fits <= limit <= candidates.len()`, if `total > candidates.len() as u64`, then `(minimum_fits as u64) < total` is always true and returns `(f64::INFINITY, minimum_fits)` before slicing `&candidates[..checked]`.
- **No `u128` overflow in `allocate`**: `budget <= 256_000_000`, `work <= u128::from(budget)` for valid scenes, and even for `u64::MAX` `u128::from(budget) * work` cannot overflow `u128` when `work <= u128::from(budget)`.
- **Public signature stability**: `pub struct Candidate`, `pub fn candidates`, `pub fn plan`, `pub fn analyse_pair`, `pub fn add_view_pairs`, and `pub fn add_view_pairs_with` keep identical public signatures.

## Concurrency, Drift, and Progress Tracking

- Read `crates/capture/src/interference.rs` fresh before editing; record `git hash-object` before and after in `impl-plans/progress/cap-r22-p1-interference-plan.md`.
- If the file hash changes unexpectedly during execution, stop and record drift in the progress log for serial reconciliation.
- Record date, executed verification commands, exit codes, and complete log paths under `tmp/cap-r22-s1004/cap-r22-p1-interference-plan/` in `impl-plans/progress/cap-r22-p1-interference-plan.md`. Never place `*.test.ts` under `tmp/`.

## Acceptance Criteria

1. `Candidate::work` returns `u128` with `weight.max(1)`; `plan` slices `&candidates[..limit]` / `&candidates[..checked]` and accumulates in `u128`; `analyse_scene_with` handles `threads <= 1` without panicking.
2. All existing and new unit tests in `crates/capture/src/interference.rs` pass.
3. Scoped `rustfmt --check`, `cargo clippy --lib -D warnings`, and `cargo test --lib interference::` all exit 0 with `CARGO_TERM_QUIET=true` and `CARGO_TARGET_DIR=target/cap-r22-p1`.

## Verification Commands

Run sequentially in the foreground (each must exit 0 and write a complete log):

1. `mkdir -p tmp/cap-r22-s1004/cap-r22-p1-interference-plan && rustfmt --edition 2021 --check crates/capture/src/interference.rs > tmp/cap-r22-s1004/cap-r22-p1-interference-plan/fmt.log 2>&1`
   - Evidence: clean formatting of owned file.
2. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p1 cargo clippy -p nodetto-capture --lib -- -D warnings > tmp/cap-r22-s1004/cap-r22-p1-interference-plan/clippy.log 2>&1`
   - Evidence: zero clippy warnings on crate library.
3. `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/cap-r22-p1 cargo test -p nodetto-capture --lib interference:: > tmp/cap-r22-s1004/cap-r22-p1-interference-plan/test.log 2>&1`
   - Evidence: all existing and new `interference::` unit tests pass (`0 failed`, at least 6 tests run).
