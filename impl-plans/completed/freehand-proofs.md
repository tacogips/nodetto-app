# freehand-proofs

- planId: `freehand-proofs`
- planPath: `impl-plans/active/freehand-proofs.md`
- progressPath: `impl-plans/progress/freehand-proofs.md`
- evidenceDir: `tmp/fv-freehand-s990/freehand-proofs`
- wave: 3
- dependsOn: `freehand-vectors-audit`
- Design: `design-docs/specs/design-formal-verification.md` Sections 3, 6.10, 8, 10.1
- writePaths: `formal/Nodetto/Freehand/Theorems.lean`, `formal/Nodetto/Freehand.lean`, `impl-plans/active/freehand-proofs.md`, `impl-plans/progress/freehand-proofs.md`, `tmp/fv-freehand-s990/freehand-proofs`, `target`, `tmp/cad3d`, `formal/.lake`
- sharedPaths: none
- artifactRoots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent and context

Prove all 24 required theorems of `Nodetto.Freehand` in `formal/Nodetto/Freehand/Theorems.lean` with zero open statements, zero forbidden tokens, and only the allowed axioms (`propext`, `Classical.choice`, `Quot.sound`), then import `Nodetto.Freehand.Theorems` from `formal/Nodetto/Freehand.lean`. Imitate `formal/Nodetto/CadEnclosure/Theorems.lean` and `formal/Nodetto/CadEnclosure.lean`. Runs in parallel with `freehand-conformance` (strictly disjoint `writePaths`).

## Non-goals

- Do not alter any theorem statement in `design-docs/specs/design-formal-verification.md` Section 6.10.
- Do not modify `formal/Nodetto/Freehand/Model.lean`, `formal/Nodetto/Freehand/Vectors.lean`, `formal/Nodetto.lean`, `formal/scripts/audit.ts`, `docs/formal.md`, or any TypeScript file.
- Do not touch `Nodetto.Nmesh` or `Nodetto.Overlap` (Option A boundary).

## Changes (file-level)

Read `formal/Nodetto/Freehand/Model.lean` and `formal/Nodetto/Freehand.lean` fresh and record pre/post `git hash-object` in the progress log.

1. `formal/Nodetto/Freehand/Theorems.lean` (new; `import Nodetto.Freehand.Model`, `namespace Nodetto.Freehand`):
   - Prove all 24 Section 6.10 theorems verbatim (exact names, binders, and conclusions):
     - Page mode & accepts (7): `pageModeOf_freehand_default`, `pageModeOf_freehand_selectable`, `pageModeOf_cad3d_locked`, `pageModeOf_non_cad3d_never_cad3d`, `freehand_shapes_accepted_non_cad3d`, `freehand_shapes_rejected_on_cad3d`, `freehand_page_rejects_cad`.
     - Sketch point runs & rejoining (5): `strokePointRuns_flatten`, `strokePointRuns_total_points`, `strokePointRuns_nonempty`, `strokePointRuns_joinRuns`, `joinRuns_no_leading_break`.
     - Dash phase preservation (4): `phasePreservedDashOffset_bounds`, `phasePreservedDashOffset_compose`, `phasePreservedDashOffset_zero_shift`, `phasePreservedDashOffset_cycle_multiple`.
     - Eraser decisions (8): `sketchErase_wholeStroke_always_allowed`, `sketchErase_split_succeeds_iff`, `sketchErase_split_rejects_atomic`, `freehandErase_zero_runs_deletes`, `freehandErase_one_run_updates_in_place`, `freehandErase_multi_run_refs_rejects_atomic`, `freehandErase_multi_run_no_refs_splits`, `freehandErase_split_run_slots`.
2. `formal/Nodetto/Freehand.lean`: add `import Nodetto.Freehand.Theorems` below `import Nodetto.Freehand.Model`.

## Invariants and pitfalls

- **Proof strategy hints**:
  - Page mode/accepts: small finite `cases` splits + `simp`/`decide` on literal type names (`"draw.sketch"`, `"draw.freehand"`). Never use `decide` over unbounded or large finite spaces.
  - Sketch runs: prove accumulator helpers for `strokePointRuns` generalizing `(cur acc)` by induction on `points`; derive `strokePointRuns_total_points` from `strokePointRuns_flatten` + `List.length_flatten`/`List.length_map`; for `strokePointRuns_joinRuns`, prove the accumulator lemma on `joinRuns` by induction on `runs`.
  - Dash phase (`Int.tmod`): prove ONE private bridge theorem `phasePreservedDashOffset_eq_emod (x c : Int) (hc : 0 < c) : Int.tmod (Int.tmod x c + c) c = x % c` (splitting on `0 ≤ x` vs `x < 0` and `c ∣ x` / `Int.tmod_eq_emod_of_nonneg` + `Int.emod_def`/`omega`); all four `phasePreservedDashOffset_*` theorems then reduce in 1-4 lines to standard `Int.emod` lemmas.
  - Eraser decisions: `unfold` + `simp` + `omega`.
- **Proof integrity**: core Lean 4.36.0 has no `lemma` keyword (`private theorem` for helpers). Zero forbidden tokens (`sorry`, `admit`, `axiom`, `native_decide`, `unsafe`, `partial`, `opaque`, `implemented_by`, `extern`, `skipKernelTC`, `#exit`) even in comments. No `maxHeartbeats` above 400000 (prefer no `set_option maxHeartbeats` at all).
- **Counterexample rule**: if any statement proves false, stop, record a Lean counterexample and matching TS input in the progress log, and report `needs_design_revision`.
- Retry Lake builds up to 3 times on build-lock errors; never run `lake clean`.

## Acceptance criteria

- `Nodetto.Freehand` builds cleanly via `mise exec -- lake build Nodetto.Freehand`.
- `formal/scripts/audit --module Freehand --theorem <all 24 names>` exits 0 with `token scan: ok`, `build: ok`, `statements Freehand: ok`, `audit: ok` (verifying exact signature match against design Section 6.10 and allowed axioms only).

## Verification (each must exit 0)

1. `mkdir -p tmp/fv-freehand-s990/freehand-proofs`
2. `cd formal && mise exec -- lake build Nodetto.Freehand > ../tmp/fv-freehand-s990/freehand-proofs/build.log 2>&1`
3. `formal/scripts/audit --module Freehand --theorem pageModeOf_freehand_default pageModeOf_freehand_selectable pageModeOf_cad3d_locked pageModeOf_non_cad3d_never_cad3d freehand_shapes_accepted_non_cad3d freehand_shapes_rejected_on_cad3d freehand_page_rejects_cad strokePointRuns_flatten strokePointRuns_total_points strokePointRuns_nonempty strokePointRuns_joinRuns joinRuns_no_leading_break phasePreservedDashOffset_bounds phasePreservedDashOffset_compose phasePreservedDashOffset_zero_shift phasePreservedDashOffset_cycle_multiple sketchErase_wholeStroke_always_allowed sketchErase_split_succeeds_iff sketchErase_split_rejects_atomic freehandErase_zero_runs_deletes freehandErase_one_run_updates_in_place freehandErase_multi_run_refs_rejects_atomic freehandErase_multi_run_no_refs_splits freehandErase_split_run_slots > tmp/fv-freehand-s990/freehand-proofs/audit-theorems.log 2>&1 && grep -q 'audit: ok' tmp/fv-freehand-s990/freehand-proofs/audit-theorems.log`

## Progress log

Record pre/post `git hash-object` for each edited file, verification exit codes, and full log paths under `tmp/fv-freehand-s990/freehand-proofs/` in `impl-plans/progress/freehand-proofs.md`. Update `## Implementation status` below when finished.

## Implementation status

Implementation complete: all 24 theorems are proved and imported; the focused build and theorem audit pass. Formal review and downstream integration remain pending. See `impl-plans/progress/freehand-proofs.md` for evidence.
