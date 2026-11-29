# Plan: fp-lean-proofs-a

- Wave 2; `dependsOn`: `["fp-lean-model"]`
- Design baseline: `design-docs/specs/design-formal-verification.md` Section 6.10 (lines 1251-1302)
- Writes: `impl-plans/active/fp-lean-proofs-a.md`, `formal/Nodetto/Floorplan/Theorems.lean`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Prove the first 14 of the 22 required `Nodetto.Floorplan` theorems in `formal/Nodetto/Floorplan/Theorems.lean` (page-mode/CAD isolation [6], scale monotonicity [3], and opening clamping & wall-cut intervals [5]) matching Section 6.10 of `design-docs/specs/design-formal-verification.md` verbatim.

## Non-Goals

- Do not prove the remaining 8 shoelace/lint theorems or edit `formal/Nodetto.lean` / `formal/scripts/audit.ts` (owned by `fp-lean-proofs-b`).
- Never use `sorry`, `admit`, new `axiom`, `native_decide`, `unsafe`, or `maxHeartbeats > 400000`.

## Target Files & Contracts

1. `formal/Nodetto/Floorplan/Theorems.lean` (imitate `formal/Nodetto/CadEnclosure/Theorems.lean` and `formal/Nodetto/Overlap/Theorems.lean`):
   - `import Nodetto.Floorplan.Model`, `namespace Nodetto.Floorplan`.
   - Prove with EXACT theorem names, binders, and conclusions from `design-docs/specs/design-formal-verification.md` Section 6.10:
     1. `floorplan_page_mode`
     2. `floorplan_distinct_from_architecture`
     3. `floorplan_type_not_cad`
     4. `cad3d_rejects_floorplan`
     5. `floorplan_rejects_cad`
     6. `floorplan_accepts_floorplan`
     7. `mmToCanvasCenti_zero`
     8. `mmToCanvasCenti_mono_mm`
     9. `mmToCanvasCenti_anti_ratio`
     10. `clampOpening_bounds`
     11. `clampOpening_width`
     12. `clampOpening_idempotent`
     13. `wallCutIntervals_within_wall`
     14. `wallCutIntervals_disjoint_sorted`

## Pitfalls & What Not To Do

- Match every theorem signature character-for-character against the fenced ```` ```lean Nodetto.Floorplan ```` block in `design-docs/specs/design-formal-verification.md` Section 6.10 (`audit.ts` verifies `example : <binders>, <conclusion> := @<name>`).
- Prove `wallCutIntervals_disjoint_sorted` inductively over `insertInterval`, `sortIntervals`, and `mergeSortedIntervals` (preserving sortedness by `intervalLe` and non-emptiness `iv.startMm < iv.endMm`); avoid `decide` over large spaces.
- Invoke Lean ONLY via `cd formal && mise exec -- lake build Nodetto.Floorplan.Theorems`.

## Test Cases

- `Nodetto.Floorplan.Theorems` compiles cleanly under Lean 4.36.0 with `autoImplicit = false`, zero warnings, zero `sorry`, and only standard axioms (`propext`, `Classical.choice`, `Quot.sound`).

## Acceptance Criteria

- All 14 Part-A theorems compile cleanly in `formal/Nodetto/Floorplan/Theorems.lean` with exact Section 6.10 signatures, zero `sorry`, and `maxHeartbeats <= 400000`.

## Verification

- `cd formal && mise exec -- lake build Nodetto.Floorplan.Theorems` (must exit 0).
- `bun -e 'import {readFileSync} from "node:fs"; const t=readFileSync("formal/Nodetto/Floorplan/Theorems.lean","utf8"); const bad=/\b(sorry|admit|axiom|native_decide|unsafe)\b/.test(t); const req=["floorplan_page_mode","floorplan_distinct_from_architecture","floorplan_type_not_cad","cad3d_rejects_floorplan","floorplan_rejects_cad","floorplan_accepts_floorplan","mmToCanvasCenti_zero","mmToCanvasCenti_mono_mm","mmToCanvasCenti_anti_ratio","clampOpening_bounds","clampOpening_width","clampOpening_idempotent","wallCutIntervals_within_wall","wallCutIntervals_disjoint_sorted"]; const miss=req.filter(n=>!t.includes("theorem "+n)); console.log({bad,missing:miss}); if (bad || miss.length) process.exit(1);'` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
