# freehand-docs

- planId: `freehand-docs`
- planPath: `impl-plans/active/freehand-docs.md`
- progressPath: `impl-plans/progress/freehand-docs.md`
- evidenceDir: `tmp/fv-freehand-s990/freehand-docs`
- wave: 4
- dependsOn: `freehand-proofs`, `freehand-conformance`
- Design: `design-docs/specs/design-formal-verification.md` Sections 3 (B9, B10), 5 (D8), 6.10, 9, 10.1
- writePaths: `formal/Nodetto.lean`, `docs/formal.md`, `impl-plans/active/freehand-docs.md`, `impl-plans/progress/freehand-docs.md`, `tmp/fv-freehand-s990/freehand-docs`, `target`, `tmp/cad3d`, `formal/.lake`
- sharedPaths: none
- artifactRoots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent and context

Wire `Nodetto.Freehand` into the umbrella module `formal/Nodetto.lean` and update `docs/formal.md` to document all 24 `Nodetto.Freehand` proved theorems, bridging assumptions B9 and B10 (including B10 single-call and composite-shift preconditions), finding D8 with its regression test, and what lies outside the Freehand model. Imitate the existing `CadEnclosure` rows and prose style in `formal/Nodetto.lean` and `docs/formal.md`.

## Non-goals

- Do not run workspace-wide `mise run prove`, `bun run typecheck`, `bun run lint`, `mise run verify`, or `mise run test-cli` in this per-plan gate (reserved for integration per design Section 10.1 / FH-DESIGN-001-GATE-01).
- Do not touch `Nodetto.Nmesh` or `Nodetto.Overlap`, and do not edit or remove the three pre-existing entries under `## Open` in `docs/formal.md` (`decodeNmesh_encodeNmesh`, `treeSearch_visits_overlaps`, `overlappingPairs_visits_overlaps`).
- Do not modify any `.lean` file other than `formal/Nodetto.lean`, and do not edit any TypeScript file.

## Changes (file-level)

Read `formal/Nodetto.lean` and `docs/formal.md` fresh and record pre/post `git hash-object` in the progress log.

1. `formal/Nodetto.lean`:
   - Append `import Nodetto.Freehand` after `import Nodetto.CadEnclosure` (imports only; no comments containing audit-forbidden words).
2. `docs/formal.md`:
   - Under `## Statements`: append all 24 `Nodetto.Freehand` theorem rows (section `[6.10](../design-docs/specs/design-formal-verification.md) (Freehand)`, exact theorem name from `formal/scripts/audit --list`, corresponding source function, status `proved`), bringing total statement table rows to 102 (99 required + 3 baseline open).
   - Under `## Trust assumptions`: add `B9` (Freehand page content, sketch runs, and post-hit eraser decision model) and `B10` (dyadic integer scaling `n / 2^k` with `0 <= k <= 512`, `scale = 1024`, single-call exactness bounds `|oldOffsetScaled| < 2^53`, `|sStartScaled| < 2^53`, `0 < cycleScaled <= 2^52`, `|oldOffsetScaled + sStartScaled| < 2^53`, `+0` semantics, and composite-shift transfer preconditions for `phasePreservedDashOffset_compose` and `phasePreservedDashOffset_cycle_multiple`).
   - Under `## Findings and decisions`: add `D8` (`joinSketchPointRuns` extraction in `packages/core/src/freehand/eraser.ts` using `joined.length === 0`, regression test in `packages/core/src/freehand/eraser.test.ts`).
   - Under `## Open`: keep the three baseline entries unchanged (`decodeNmesh_encodeNmesh`, `treeSearch_visits_overlaps`, `overlappingPairs_visits_overlaps`) with no other `##` headings inside that section and zero `Freehand` entries.
   - Under `## What is not proved`: add Freehand out-of-model items (eraser geometry `splitRunByEraser`, hit detection, pressure outlines, dash-segment enumeration, container `memberIds` updates, smoothing/simplification, non-dyadic IEEE-754 rounding, operands/intermediates outside B10 bounds, non-finite sums, `cycle <= 0`, `NaN`, and `±Infinity`).

## Invariants and pitfalls

- `formal/scripts/audit.ts` parses `## Open` up to the next `## ` heading: keep `## Open` strictly listing only the 3 pre-existing baseline open statements.
- Never place `lean Nodetto.` fenced blocks inside `docs/formal.md`.
- English only, no emojis. Leave no `*.test.ts` under `target/` or `tmp/`.

## Acceptance criteria

- `formal/Nodetto.lean` imports `Nodetto.Freehand` alongside the existing 9 modules (10 imports total).
- `docs/formal.md` lists all 24 `Nodetto.Freehand` theorems (`>= 102` statement table rows total), B9, B10, D8, Freehand out-of-model items, and retains the exact 3 baseline entries under `## Open`.
- `formal/scripts/audit --list` exits 0 with 24 `Freehand required`, 0 `Freehand open`, and `required 99, open 3` (only the 3 named baseline open statements).
- `bun test packages/core/src/freehand/freehand.formal.test.ts` exits 0.

## Verification (each must exit 0)

1. `mkdir -p tmp/fv-freehand-s990/freehand-docs`
2. `formal/scripts/audit --list > tmp/fv-freehand-s990/freehand-docs/audit-list.log 2>&1`
3. `test "$(grep -c '^Freehand required ' tmp/fv-freehand-s990/freehand-docs/audit-list.log)" -eq 24 && test "$(grep -c '^Freehand open ' tmp/fv-freehand-s990/freehand-docs/audit-list.log)" -eq 0 && grep -q '^required 99, open 3$' tmp/fv-freehand-s990/freehand-docs/audit-list.log`
4. `bun test packages/core/src/freehand/freehand.formal.test.ts > tmp/fv-freehand-s990/freehand-docs/conformance.log 2>&1`
5. `grep -q '^import Nodetto.Freehand$' formal/Nodetto.lean && test "$(grep -c '^| `' docs/formal.md)" -ge 102`
6. `sh -c 'for t in B9 B10 D8 joinSketchPointRuns phasePreservedDashOffset_compose freehandErase_split_run_slots decodeNmesh_encodeNmesh treeSearch_visits_overlaps overlappingPairs_visits_overlaps; do grep -q "$t" docs/formal.md || exit 1; done'`

## Progress log

Record pre/post `git hash-object` for `formal/Nodetto.lean` and `docs/formal.md`, all verification exit codes, and full log paths under `tmp/fv-freehand-s990/freehand-docs/` in `impl-plans/progress/freehand-docs.md`. Update `## Implementation status` below when finished.

## Implementation status

Implemented and focused verification passed. Formal review and workspace integration remain downstream.
