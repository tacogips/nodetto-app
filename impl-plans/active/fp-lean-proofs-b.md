# Plan: fp-lean-proofs-b

- Wave 3; `dependsOn`: `["fp-lean-proofs-a"]`
- Design baseline: `design-docs/specs/design-formal-verification.md` Sections 4, 6.10 (lines 1303-1329), 7
- Writes: `impl-plans/active/fp-lean-proofs-b.md`, `formal/Nodetto/Floorplan/Theorems.lean`, `formal/Nodetto/Floorplan.lean`, `formal/Nodetto.lean`, `formal/scripts/audit.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Prove the remaining 8 of 22 required `Nodetto.Floorplan` theorems in `formal/Nodetto/Floorplan/Theorems.lean` (shoelace doubled-area [4] and lint soundness/completeness [4]), wire umbrella imports (`Nodetto/Floorplan.lean` and `Nodetto.lean`), and register `Floorplan` in `formal/scripts/audit.ts` so `audit --module Floorplan --vectors` passes with 0 open statements and standard axioms only.

## Non-Goals

- Do not touch `Model.lean`, `Vectors.lean`, `lakefile.toml`, or `floorplan.json` (owned by `fp-lean-model`).
- Do not write `packages/core/src/floorplan/floorplan.formal.test.ts` (owned by `fp-formal-conformance`).
- Never use `sorry`, `admit`, new `axiom`, `native_decide`, `unsafe`, or `maxHeartbeats > 400000`.

## Target Files & Contracts

1. `formal/Nodetto/Floorplan/Theorems.lean`:
   - Append proofs for the remaining 8 theorems with EXACT Section 6.10 signatures:
     15. `shoelaceDoubled_translate`
     16. `shoelaceDoubled_reverse`
     17. `shoelaceDoubled_rect`
     18. `shoelaceDoubled_lt_three`
     19. `opening_out_of_bounds_iff`
     20. `in_bounds_opening_unclamped`
     21. `hasOpeningOverlap_sound`
     22. `hasOpeningOverlap_complete`
2. `formal/Nodetto/Floorplan.lean`:
   - Export both `import Nodetto.Floorplan.Model` and `import Nodetto.Floorplan.Theorems`.
3. `formal/Nodetto.lean`:
   - Add `import Nodetto.Floorplan`.
4. `formal/scripts/audit.ts` (imitate `CadEnclosure` entries in `modules` and `requiredCases`):
   - Add `Floorplan: "floorplan"` to `modules`.
   - Add `Floorplan: ["pageAccepts", "pageModeOf", "mmToCanvasCenti", "clampOpening", "wallCutIntervals", "shoelaceDoubled", "isOpeningOutOfBounds", "hasOpeningOverlap"]` to `requiredCases`.

## Pitfalls & What Not To Do

- For `shoelaceDoubled_translate` and `shoelaceDoubled_reverse`, prove a telescoping helper on `shoelaceLoop first prev rest` first so the induction closes cleanly within `< 400000` heartbeats.
- For `hasOpeningOverlap_sound` and `hasOpeningOverlap_complete`, prove permutation membership of `sortIntervals` plus monotonicity of `intervalLe` so sorted adjacent non-overlap implies `PairwiseDisjoint`.
- Because `formal/scripts/audit.ts:257` skips Step 3 (statement signatures and `#print axioms`) when `--vectors` is passed, run BOTH focused modes: `--module Floorplan --theorem <all 22 theorem names>` (Steps 1-3: statement signatures + standard axioms) AND `--module Floorplan --vectors` (Steps 1, 2, 4: vector byte-equality + case counts). Do NOT run workspace-wide `mise run prove` inside this per-plan check.

## Test Cases

- `bun run formal/scripts/audit.ts --module Floorplan --theorem <all 22 names>` prints `audit: ok` (verifying all 22/22 Section 6.10 signatures, 0 open, and only standard axioms `propext`, `Classical.choice`, `Quot.sound`).
- `bun run formal/scripts/audit.ts --module Floorplan --vectors` prints `audit: ok` (verifying regenerated `floorplan.json` is byte-equal to committed `formal/vectors/floorplan.json` with `>= 200` cases and `>= 20` per `fn`).

## Acceptance Criteria

- All 22 `Nodetto.Floorplan` theorems compile cleanly and pass BOTH theorem-mode (`--theorem <22 names>`) and vector-mode (`--vectors`) focused audits with exit 0.

## Verification

- `cd formal && mise exec -- lake build Nodetto.Floorplan` (must exit 0).
- `bun run formal/scripts/audit.ts --module Floorplan --theorem floorplan_page_mode floorplan_distinct_from_architecture floorplan_type_not_cad cad3d_rejects_floorplan floorplan_rejects_cad floorplan_accepts_floorplan mmToCanvasCenti_zero mmToCanvasCenti_mono_mm mmToCanvasCenti_anti_ratio clampOpening_bounds clampOpening_width clampOpening_idempotent wallCutIntervals_within_wall wallCutIntervals_disjoint_sorted shoelaceDoubled_translate shoelaceDoubled_reverse shoelaceDoubled_rect shoelaceDoubled_lt_three opening_out_of_bounds_iff in_bounds_opening_unclamped hasOpeningOverlap_sound hasOpeningOverlap_complete` (must exit 0 and print `audit: ok`).
- `bun run formal/scripts/audit.ts --module Floorplan --vectors` (must exit 0 and print `audit: ok`).
- `bunx biome check formal/scripts/audit.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
