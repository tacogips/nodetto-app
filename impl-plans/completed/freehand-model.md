# freehand-model

- planId: `freehand-model`
- planPath: `impl-plans/active/freehand-model.md`
- progressPath: `impl-plans/progress/freehand-model.md`
- evidenceDir: `tmp/fv-freehand-s990/freehand-model`
- wave: 1
- dependsOn: none
- Design: `design-docs/specs/design-formal-verification.md` Sections 2, 3 (B9, B10), 4, 6.10, 7, 10.1
- writePaths: `formal/Nodetto/Freehand/Model.lean`, `formal/Nodetto/Freehand/Vectors.lean`, `formal/Nodetto/Freehand.lean`, `formal/lakefile.toml`, `impl-plans/active/freehand-model.md`, `impl-plans/progress/freehand-model.md`, `tmp/fv-freehand-s990/freehand-model`, `target`, `tmp/cad3d`, `formal/.lake`
- sharedPaths: none
- artifactRoots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent and context

Create the executable Lean 4.36.0 model and deterministic vector generator for `Nodetto.Freehand` under `formal/`, plus register the `vectors-freehand` executable in `formal/lakefile.toml`. Follow the exact module structure and JSON rendering style of `formal/Nodetto/CadEnclosure/Model.lean`, `formal/Nodetto/CadEnclosure/Vectors.lean`, `formal/Nodetto/CadEnclosure.lean`, and `formal/Nodetto/Json.lean:document`.

## Non-goals

- Do not prove theorems yet (owned by `freehand-proofs`).
- Do not edit `formal/scripts/audit.ts`, `formal/vectors/freehand.json`, `formal/Nodetto.lean`, `docs/formal.md`, or any TypeScript file.
- Do not touch `Nodetto.Nmesh`, `Nodetto.Overlap`, or any other existing Lean module.
- Do not add Lake dependencies (core Lean + Std only) and never run `lake clean`.

## Changes (file-level)

Read `formal/lakefile.toml` fresh and record pre/post `git hash-object` in the progress log.

1. `formal/Nodetto/Freehand/Model.lean` (new; namespace `Nodetto.Freehand`; imports nothing):
   - Implement every binding type and total executable function from design Section 6.10 verbatim:
     `PageKind` (12 constructors), `PageMode` (16 constructors, using `umlClass` for `"class"`), `dedicatedPageMode`, `kindPageMode`, `pageModeOf`, `isCadType`, `pageAccepts`, `SketchPt`, `strokePointRuns`, `joinRuns`, `phasePreservedDashOffset`, `maxSketchPoints := 20000`, `maxPathPoints := 20000`, `EraserMode` (`| stroke | split`), `EraseRejection` (`| capacity | hasReferences`), `SketchEraseDecision` + `.commandCount`, `decideSketchErase`, `FreehandEraseDecision` + `.commandCount` + `.erasedCount` + `RunIdSlot` + `.runSlots`, `decideFreehandErase`.
   - Every definition mirroring TypeScript MUST have a doc comment naming source path and function (e.g. `/-- Mirrors packages/ir/src/types.ts pageModeOf. -/`).
   - Keep `strokePointRuns` and `joinRuns` structurally faithful to `packages/core/src/shapes/sketch.ts:strokePointRuns` and D8 `joinSketchPointRuns` (`isBreak := false` on first emitted point, `true` on first point of each subsequent non-empty run, `false` on interior points; skip empty runs).
2. `formal/Nodetto/Freehand/Vectors.lean` (new; imports `Nodetto.Freehand.Model` and `Nodetto.Json`):
   - Emit deterministic JSON (`Nodetto.Json.document "freehand"` with the 4 source paths from design Section 4, generator `"formal/Nodetto/Freehand/Vectors.lean"`) with >= 260 total cases (every function >= 20) using enumerations + `Nodetto.Json.lcg`:
     - `pageModeOf` (>= 60 cases): all 12 `PageKind` x `{null, "freehand", "cad3d", "flow", "bpmn", "all"}` (+ `"class"` -> `umlClass`).
     - `pageAccepts` (>= 60 cases): all 12 `PageKind` x `{"draw.sketch", "draw.freehand", "cad.sketch", "cad.extrude", "design.token" (isResource=true), "node.generic"}`.
     - `strokePointRuns` (>= 24 cases): empty, single, leading/trailing/consecutive breaks, no breaks, LCG cases.
     - `joinRuns` (>= 24 cases): empty, single, multi-run, runs containing empty sub-runs (including leading empty run for D8), LCG cases.
     - `phasePreservedDashOffset` (>= 40 cases, `scale: 1024`): strictly inside B10 single-call bounds (`|oldOffsetScaled| < 2^53`, `|sStartScaled| < 2^53`, `0 < cycleScaled <= 2^52`, `|oldOffsetScaled + sStartScaled| < 2^53`), including zero, negative offsets/shifts, exact negative cycle multiples, dyadic fractions, and boundaries near `2^53 - 1` and `2^52`.
     - `decideSketchErase` (>= 24 realizable cases): `{splitMode, changed, currentTotal, nextTotal, erased}` -> `{kind, commandCount, erased, rejected}` (`rejected` is `null` or `"capacity"`). Realizability contract for `freehand-conformance`: `currentTotal >= 2`; when `!changed`, `nextTotal = currentTotal` and `erased = 0`; when `!splitMode && changed`, `erased >= 1` and `nextTotal = currentTotal - 2 * erased` (including `currentTotal > 20000`); when `splitMode && changed`, `erased = 1` and `nextTotal - currentTotal` in `{-2, 0, +2}` spanning `<`, `=`, `>` `max 20000 currentTotal`.
     - `decideFreehandErase` (>= 28 realizable cases): `{splitMode, hit, survivingRuns, hasCascadingReferrers, maxRunPoints}` -> `{kind, commandCount, erased, createdCount, runSlots, rejected}` (`rejected` is `null`, `"capacity"`, or `"has-references"`; `runSlots` is `[]`, `["original"]`, or `["original", "fresh:0", ..., "fresh:<K-2>"]`; `createdCount` is `0` unless `splitKeepOriginal`). Realizability contract: `survivingRuns` in `{0, 1, 2, 3, 4, 5}`; when `hit && survivingRuns >= 1`, `maxRunPoints >= 2` (spanning `<= 20000` and `> 20000`, e.g. `20001`), covering misses, stroke-mode erases, 0-run delete, 1-run update-in-place with/without referrers, multi-run `has-references` precedence over `capacity`, and multi-run splits.
3. `formal/Nodetto/Freehand.lean` (new): single line `import Nodetto.Freehand.Model`.
4. `formal/lakefile.toml`: append `[[lean_exe]]` entry `name = "vectors-freehand"` with `root = "Nodetto.Freehand.Vectors"`.

## Invariants and pitfalls

- **Audit token scan**: NEVER write the standalone words `sorry`, `admit`, `axiom`, `native_decide`, `unsafe`, `partial`, `opaque`, `implemented_by`, `extern`, `skipKernelTC`, or `#exit` anywhere in `formal/Nodetto/Freehand/*.lean` or `formal/Nodetto/Freehand.lean` (comments and string literals included). Use `split` / `"splitMode"` / "segment-splitting" instead of `partial`.
- `lakefile.toml` sets `autoImplicit = false` and `relaxedAutoImplicit = false`: bind all parameters explicitly.
- Serialize `PageMode.umlClass` as JSON `"class"` in `Vectors.lean` to match TypeScript `PAGE_MODES`.
- Retry `lake build` up to 3 times on build-lock errors; never run `lake clean`. No `*.test.ts` under `target/` or `tmp/`.

## Acceptance criteria

- `Nodetto.Freehand` and `vectors-freehand` build cleanly with zero errors under `mise exec -- lake build`.
- `vectors-freehand` outputs valid JSON with >= 260 cases and >= 20 cases for each of the 7 function groups, with zero forbidden tokens in `formal/Nodetto/Freehand.lean` and `formal/Nodetto/Freehand/*.lean`.

## Verification (each must exit 0)

1. `mkdir -p tmp/fv-freehand-s990/freehand-model`
2. `cd formal && mise exec -- lake build Nodetto.Freehand vectors-freehand > ../tmp/fv-freehand-s990/freehand-model/build.log 2>&1`
3. `cd formal && mise exec -- lake exe vectors-freehand > ../tmp/fv-freehand-s990/freehand-model/vectors-preview.json`
4. `bun -e 'const d=JSON.parse(require("fs").readFileSync("tmp/fv-freehand-s990/freehand-model/vectors-preview.json","utf8")); const c=new Map(); for (const x of d.cases) c.set(x.fn,(c.get(x.fn)||0)+1); console.log(d.cases.length, Object.fromEntries(c)); if (d.cases.length<260) process.exit(1); for (const fn of ["pageModeOf","pageAccepts","strokePointRuns","joinRuns","phasePreservedDashOffset","decideSketchErase","decideFreehandErase"]) if ((c.get(fn)||0)<20) process.exit(1);' > tmp/fv-freehand-s990/freehand-model/counts.log 2>&1`
5. `sh -c '! grep -rnE "\b(sorry|admit|axiom|native_decide|unsafe|partial|opaque|implemented_by|extern|skipKernelTC)\b|#exit" formal/Nodetto/Freehand.lean formal/Nodetto/Freehand'`

## Progress log

Record pre/post `git hash-object` for each edited file, all verification command exit codes and log paths under `tmp/fv-freehand-s990/freehand-model/`, and the per-function vector counts in `impl-plans/progress/freehand-model.md`. Update `## Implementation status` below when finished.

## Implementation status

Implemented; focused verification passed. Review and dependent plans remain pending.
