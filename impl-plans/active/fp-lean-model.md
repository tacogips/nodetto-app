# Plan: fp-lean-model

- Wave 1; `dependsOn`: `[]`
- Design baseline: `design-docs/specs/design-formal-verification.md` Sections 3 (B9), 4, 6.10, 7
- Writes: `impl-plans/active/fp-lean-model.md`, `formal/Nodetto/Floorplan/Model.lean`, `formal/Nodetto/Floorplan/Vectors.lean`, `formal/Nodetto/Floorplan.lean`, `formal/lakefile.toml`, `formal/vectors/floorplan.json`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Create the total executable Lean 4.36.0 model (`Nodetto.Floorplan.Model`) and deterministic vector generator (`vectors-floorplan` -> `formal/vectors/floorplan.json`) matching Sections 6.10 and 7 of `design-docs/specs/design-formal-verification.md` byte-for-byte, using core Lean and Std only.

## Non-Goals

- Do not write `Theorems.lean` (owned by `fp-lean-proofs-a` and `fp-lean-proofs-b`).
- Do not edit `formal/Nodetto.lean` or `formal/scripts/audit.ts` yet (deferred to `fp-lean-proofs-b` so audit remains consistent until all 22 theorems exist).
- Never run `lake clean`, never use `sorry`, `admit`, `partial`, `unsafe`, `opaque`, or `native_decide`.

## Target Files & Contracts

1. `formal/Nodetto/Floorplan/Model.lean` (imitate `formal/Nodetto/CadEnclosure/Model.lean`):
   - Define exact structures, functions, and binding predicates matching `design-docs/specs/design-formal-verification.md` Section 6.10 (lines 1185-1248): `PointMm`, `OpeningInput`, `IntervalMm`, `hasPrefix`, `isFloorplanType`, `isCadType`, `pageAccepts`, `pageModeOf`, `mmToCanvasCenti` (`Int.fdiv (mm * 400) ratio`), `clampOpening`, `intervalLe`, `insertInterval`, `sortIntervals`, `mergeSortedIntervals`, `wallCutIntervals`, `cross2`, `shoelaceLoop`, `shoelaceDoubled`, `translatePoint`, `translatePolygon`, `rectPolygon`, `isOpeningOutOfBounds`, `intervalsOverlap`, `openingToInterval`, `hasSortedOverlap`, `hasOpeningOverlap`, `StrictlyDisjointSorted`, `PairwiseDisjoint`.
2. `formal/Nodetto/Floorplan/Vectors.lean` (imitate `formal/Nodetto/CadEnclosure/Vectors.lean` using `Nodetto.Json`):
   - Deterministic `main : IO Unit` printing Section 7 JSON (`{"module":"floorplan","sources":[...],"generator":"formal/Nodetto/Floorplan/Vectors.lean","cases":[...]}`), one case per line, ASCII only, trailing newline, covering all 8 `fn` groups: `pageAccepts`, `pageModeOf`, `mmToCanvasCenti`, `clampOpening`, `wallCutIntervals`, `shoelaceDoubled`, `isOpeningOutOfBounds`, `hasOpeningOverlap` (`>= 20` cases each, `>= 200` total).
   - Include B9 runtime extrema: `±1_000_000` mm points, derived `wallLengthMm = 2_828_427`, `offsetMm = -10_000_000` and `+10_000_000`, `widthMm = 100_000`, non-positive helper inputs (`ratio <= 0`, `widthMm <= 0`, `wallLengthMm <= 0`), scale ratios `[1, 10_000]`, and `512`-vertex shoelace polygon extrema.
3. `formal/Nodetto/Floorplan.lean`:
   - Initially `import Nodetto.Floorplan.Model` (`fp-lean-proofs-b` adds `import Nodetto.Floorplan.Theorems`).
4. `formal/lakefile.toml`:
   - Add `[[lean_exe]] name = "vectors-floorplan" root = "Nodetto.Floorplan.Vectors"`.
5. `formal/vectors/floorplan.json`:
   - Generated directly by `cd formal && mise exec -- lake exe vectors-floorplan > vectors/floorplan.json`.

## Pitfalls & What Not To Do

- Use `Int.fdiv (mm * 400) ratio` in `mmToCanvasCenti` (matching `Math.floor((mm * 400) / ratio)` in TypeScript for all `mm : Int` and `ratio > 0`).
- Every `pageAccepts` case in `Vectors.lean` MUST pair each element type with its true IR registry `isResource` boolean (`false` for `floorplan.*`, `cad.*`, `node.generic`, `pcb.board`; `true` for `design.token`, `design.guide`, `review.comment`), matching `formal/Nodetto/CadEnclosure/Vectors.lean:32-37`, so `floorplan.formal.test.ts` calling 2-arg `pageAcceptsElementType(in.kind, in.type)` agrees on every vector.
- Keep `autoImplicit = false` and `relaxedAutoImplicit = false` clean; no `partial` definitions in `Model.lean`.
- Invoke Lean ONLY via `mise exec -- lake build ...` / `mise exec -- lake exe ...` from `formal/`.

## Test Cases (Verified in `formal/vectors/floorplan.json`)

- `cases.length >= 200` and every one of the 8 required `fn` groups has `>= 20` cases.
- `clampOpening` includes `{wallLengthMm: 2828427, offsetMm: -10000000, widthMm: 900} -> {ok: {startMm: 0, endMm: 900}}`.
- `shoelaceDoubled` includes a 512-vertex polygon, rectangle `(0,0),(4000,0),(4000,3000),(0,3000) -> 24000000`, and reversed winding `-24000000`.
- Re-running `lake exe vectors-floorplan` yields byte-identical JSON.

## Acceptance Criteria

- `Nodetto.Floorplan.Model` and `vectors-floorplan` build cleanly via `mise exec -- lake build`.
- `formal/vectors/floorplan.json` is valid ASCII JSON matching Section 7 format, deterministic, and satisfies all case-count and B9-extrema requirements.

## Verification

- `cd formal && mise exec -- lake build Nodetto.Floorplan.Model vectors-floorplan && mise exec -- lake exe vectors-floorplan > vectors/floorplan.json` (must exit 0).
- `bun -e 'import {readFileSync} from "node:fs"; const d=JSON.parse(readFileSync("formal/vectors/floorplan.json","utf8")); const c=new Map(); for (const x of d.cases) c.set(x.fn,(c.get(x.fn)??0)+1); const fns=["pageAccepts","pageModeOf","mmToCanvasCenti","clampOpening","wallCutIntervals","shoelaceDoubled","isOpeningOutOfBounds","hasOpeningOverlap"]; console.log({total:d.cases.length,counts:Object.fromEntries(c)}); if (d.cases.length<200 || fns.some(f=>(c.get(f)??0)<20)) process.exit(1);'` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
