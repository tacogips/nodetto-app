# Plan: fp-core-lint

- Wave 3; `dependsOn`: `["fp-ir-registry", "fp-core-scale-room", "fp-core-walls-openings"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 2, 4.5
- Writes: `impl-plans/active/fp-core-lint.md`, `packages/core/src/floorplan/lint.ts`, `packages/core/src/floorplan/lint.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Implement pure linear/log-linear architectural lint analysis (`lintFloorplanPage`) and Lean-mirrored predicates (`isOpeningOutOfBounds`, `hasOpeningOverlap`) for `floorplan` pages, consumed identically by CLI `lint` and the UI Problems panel.

## Non-Goals

- Do not touch `packages/core/src/index.ts` (owned by `fp-core-commands-barrel`) or `apps/cli/src/commands.ts` (owned by `fp-cli-lint-capture`).
- Do not add a lint rule for `startJunctionWallId`/`endJunctionWallId` (those are non-lint authoring warnings in `shape-warnings.ts`).

## Target Files & Contracts

1. `packages/core/src/floorplan/lint.ts` (imitate `packages/core/src/bpmn/lint.ts` and `packages/core/src/breadboard/lint.ts`):
   - Export `FLOORPLAN_MIN_WALL_LENGTH_MM = 50`, `FLOORPLAN_MIN_DOOR_WIDTH_MM = 800`, `FloorplanLintSeverity = "error" | "warning"`, `FloorplanLintRuleId` (all 7 rule IDs), `FloorplanLintFinding` (`{ readonly ruleId: FloorplanLintRuleId; readonly severity: FloorplanLintSeverity; readonly elementId: ElementId; readonly message: string }`).
   - Export `isOpeningOutOfBounds(wallLengthMm: number, op: OpeningInput): boolean`: `wallLengthMm <= 0 || op.offsetMm < 0 || op.widthMm <= 0 || op.offsetMm + op.widthMm > wallLengthMm`.
   - Export `hasOpeningOverlap(openings: readonly OpeningInput[]): boolean`: filters `widthMm > 0`, sorts by `(offsetMm, offsetMm + widthMm)`, checks adjacent pairs for `next.startMm < prev.endMm` (touching allowed).
   - Export `lintFloorplanPage(document: Document, pageId: PageId): readonly FloorplanLintFinding[]`: single `O(N log N)` pass emitting all 7 rules from Design Section 4.5 sorted deterministically by `(elementId, ruleId)`: `floorplan.wall-degenerate` (`error`), `floorplan.opening-host-missing` (`error`), `floorplan.opening-out-of-bounds` (`error`), `floorplan.opening-overlap` (`error`), `floorplan.room-degenerate` (`error` using `roomValidity(room)`), `floorplan.door-narrow` (`warning`, `< 800`), `floorplan.grid-axis-duplicate` (`warning`, trimmed uppercased non-empty duplicate).
2. `packages/core/src/floorplan/lint.test.ts`: exhaustive unit tests for all 7 rules and edge cases.

## Pitfalls & What Not To Do

- Use `roomValidity(room)` from `./room.ts` (never raw `shoelaceDoubled !== 0`) so self-crossing rooms with nonzero algebraic area emit `floorplan.room-degenerate`.
- Keep touching openings (`endMm === next.startMm`) non-overlapping; treat cross-page or non-wall `hostWallId` as `floorplan.opening-host-missing`.
- Type all indexed reads for `noUncheckedIndexedAccess`; avoid regexes in hot loops.

## Test Cases (`packages/core/src/floorplan/lint.test.ts`)

- Clean floorplan page -> `[]`.
- Wall length `49 mm` -> `floorplan.wall-degenerate` (`error`); `50 mm` -> clean.
- Door with missing/cross-page `hostWallId` -> `floorplan.opening-host-missing`; `offsetMm: -10` or `offsetMm + widthMm > wallLengthMm` -> `floorplan.opening-out-of-bounds`.
- Two openings `[500, 1400]` and `[1400, 2300]` -> clean; `[500, 1400]` and `[1399, 2300]` -> `floorplan.opening-overlap`.
- Self-crossing bowtie `(0,0),(4000,4000),(0,4000),(2000,0)`, unclosed room, `< 3` vertices, zero-area room -> `floorplan.room-degenerate`; valid concave room -> clean.
- Door `widthMm: 799` -> `floorplan.door-narrow` (`warning`); `800` -> clean.
- Grid axes `" a "` and `"A"` -> `floorplan.grid-axis-duplicate` (`warning`); empty labels ignored; findings deterministically sorted by `(elementId, ruleId)`.

## Acceptance Criteria

- All 7 lint rules and Lean-mirrored helpers match Design Section 4.5 and pass focused tests.

## Verification

- `bun test packages/core/src/floorplan/lint.test.ts` (must exit 0).
- `bunx biome check packages/core/src/floorplan/lint.ts packages/core/src/floorplan/lint.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
