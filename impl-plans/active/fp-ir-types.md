# Plan: fp-ir-types

- Wave 1; `dependsOn`: `[]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 2, 3.1, 3.2
- Writes: `impl-plans/active/fp-ir-types.md`, `packages/ir/src/floorplan.ts`, `packages/ir/src/types.ts`, `packages/ir/src/semantics.ts`, `packages/ir/src/index.ts`, `packages/ir/src/floorplan-types.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Establish the `@nodetto/ir` type foundation for the additive `floorplan` page kind, dedicated page mode, optional `Page.floorplanScale` metadata, and all 10 integer-mm `floorplan.*` semantic interfaces so downstream IR registry, IO, Collab, and Core plans can run in parallel.

## Non-Goals

- Do not register element definitions in `packages/ir/src/registry.ts` or edit `packages/ir/src/validate.ts` (owned by `fp-ir-registry`).
- Do not bump `SCHEMA_VERSION`, alter existing `architecture` / `cad3d` behavior, or add dependencies / DOM / Node APIs.

## Target Files & Contracts

1. `packages/ir/src/floorplan.ts` (imitate `packages/ir/src/pcb.ts` and `packages/ir/src/cad.ts`):
   - Export constants: `FLOORPLAN_PAGE_KIND = "floorplan"`, `FLOORPLAN_MAX_COORD_MM = 1_000_000`, `FLOORPLAN_SCALE_RATIOS = [20, 25, 50, 100, 200, 500] as const`, `FLOORPLAN_UNITS = ["mm", "cm", "m"] as const`, `FLOORPLAN_DEFAULT_SCALE: FloorplanScale = { ratio: 50, unit: "mm", gridMm: 50 }`, and `FLOORPLAN_ELEMENT_TYPES` (all 10 `floorplan.*` literals).
   - Export types: `FloorplanUnit`, `FloorplanScale` (`{ readonly ratio: number; readonly unit?: FloorplanUnit; readonly gridMm?: number }`), `FloorplanPointMm` (`{ readonly x: number; readonly y: number }`), `FloorplanElementType`, and all 10 semantic interfaces matching Design Section 3.2, including optional `startJunctionWallId?: ElementId` and `endJunctionWallId?: ElementId` on `FloorplanWallSemantic`.
   - Export guards: `isFloorplanElementType(type: string): type is FloorplanElementType` and `isFloorplanTypeName(type: string): boolean`.
2. `packages/ir/src/types.ts` (imitate `"pcb"` / `"cad3d"` entries in `PAGE_KINDS`, `PAGE_MODES`, `DEDICATED_PAGE_MODES`, `Page`):
   - Add `FLOORPLAN_PAGE_KIND` to `PAGE_KINDS`, `"floorplan"` to `PAGE_MODES` and `DEDICATED_PAGE_MODES`, and optional `readonly floorplanScale?: FloorplanScale` to `Page`.
3. `packages/ir/src/semantics.ts`:
   - Map all 10 `floorplan.*` keys in `SemanticByType` to their `Floorplan*Semantic` interfaces.
4. `packages/ir/src/index.ts`:
   - Re-export all constants, guards, and types from `./floorplan.ts`.
5. `packages/ir/src/floorplan-types.test.ts`:
   - Unit tests for `pageModeOf`, `isFloorplanElementType`, `isFloorplanTypeName`, `FLOORPLAN_DEFAULT_SCALE`, and `pageAcceptsElementType` isolation against `cad3d`.

## Pitfalls & What Not To Do

- Ensure `pageModeOf({ kind: "floorplan", mode: undefined }) === "floorplan"` while `pageModeOf({ kind: "architecture", mode: undefined })` stays `undefined`.
- All indexed reads in `packages/ir` must type-check under `noUncheckedIndexedAccess`.
- Do not modify `packages/ir/src/page-content.ts` unless a concrete isolation bug is found; Rule R already isolates `cad3d` from non-`cad.*` nodes/annotations.

## Test Cases (`packages/ir/src/floorplan-types.test.ts`)

- `pageModeOf({ kind: "floorplan" })` -> `"floorplan"`; `pageModeOf({ kind: "architecture" })` -> `undefined`.
- `isFloorplanElementType("floorplan.wall")` -> `true`; `isFloorplanElementType("architecture.node")` -> `false`; `isFloorplanTypeName("floorplan.future")` -> `true`.
- `FLOORPLAN_ELEMENT_TYPES` has length 10 matching Design Section 3.2; `FLOORPLAN_DEFAULT_SCALE` equals `{ ratio: 50, unit: "mm", gridMm: 50 }`.

## Acceptance Criteria

- All 10 `Floorplan*Semantic` interfaces (including `startJunctionWallId?`/`endJunctionWallId?` on `FloorplanWallSemantic`), `Page.floorplanScale`, and `floorplan` page kind/mode are exported from `@nodetto/ir`.
- Focused tests and Biome check pass with zero warnings; no `SCHEMA_VERSION` change.

## Verification

- `bun test packages/ir/src/floorplan-types.test.ts packages/ir/src/page-content.test.ts` (must exit 0 with >= 1 passing test and 0 failures).
- `bunx biome check packages/ir/src/floorplan.ts packages/ir/src/types.ts packages/ir/src/semantics.ts packages/ir/src/index.ts packages/ir/src/floorplan-types.test.ts` (must exit 0).

## Progress & Drift Protocol

- Before editing any file, read it fresh and record `git hash-object` before and after edit; stop on unexpected drift.
- Record completed checks and command exit codes under `## Progress` below only; do not run git commits, branches, or worktrees.

## Progress

Pending implementation.
