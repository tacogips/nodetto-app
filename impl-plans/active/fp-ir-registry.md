# Plan: fp-ir-registry

- Wave 2; `dependsOn`: `["fp-ir-types"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 2, 3.1, 3.2
- Writes: `impl-plans/active/fp-ir-registry.md`, `packages/ir/src/registry/floorplan.ts`, `packages/ir/src/registry.ts`, `packages/ir/src/validate.ts`, `packages/ir/src/floorplan.test.ts`, `packages/ir/src/registry.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Register all 10 `floorplan.*` element definitions (including integer-mm bounds, deterministic `keyOrder`, `references`, and `onReferenceDeleted: "detach"`) and add `Page.floorplanScale` validation in `@nodetto/ir` without bumping `SCHEMA_VERSION`.

## Non-Goals

- Do not touch `packages/ir/src/floorplan.ts`, `types.ts`, `semantics.ts`, or `index.ts` (owned by `fp-ir-types`).
- Do not change existing `cad.*`, `pcb.*`, or `architecture` validation or `SCHEMA_VERSION`.

## Target Files & Contracts

1. `packages/ir/src/registry/floorplan.ts` (imitate `packages/ir/src/registry/pcb.ts` and `packages/ir/src/registry/cad.ts`):
   - Export `FLOORPLAN_DEFINITIONS: readonly ElementTypeDefinition[]` covering all 10 `floorplan.*` types matching Design Section 3.2:
     - `floorplan.wall`: `category: "node"`, `onReferenceDeleted: "detach"`, `references: (s) => refFields(s, ["startJunctionWallId", "endJunctionWallId"])`, optional non-empty string validation for `startJunctionWallId` / `endJunctionWallId`, zero-length walls permitted so lint reports them.
     - `floorplan.door` & `floorplan.window`: `category: "node"`, `onReferenceDeleted: "detach"`, `references: (s) => refFields(s, ["hostWallId"])`, `offsetMm` integer `[-10_000_000, 10_000_000]`, `widthMm` integer `[1, 100_000]`.
     - `floorplan.room`: `category: "node"`, `polygon` length `0..512`, degenerate/unclosed/crossing rooms permitted by IR so lint reports them.
     - `floorplan.stair`, `floorplan.column`, `floorplan.fixture` (`category: "node"`); `floorplan.dimension`, `floorplan.grid_axis`, `floorplan.annotation` (`category: "annotation"`).
     - All point coordinates validated as integers within `±FLOORPLAN_MAX_COORD_MM`.
2. `packages/ir/src/registry.ts`:
   - Spread `...FLOORPLAN_DEFINITIONS` into `DEFINITIONS`.
3. `packages/ir/src/validate.ts`:
   - Validate optional `page.floorplanScale`: plain object, integer `ratio` in `[1, 10_000]`, optional `unit` in `FLOORPLAN_UNITS`, optional integer `gridMm` in `[1, 10_000]`, warn on unknown keys.
4. `packages/ir/src/registry.test.ts` (line 34):
   - Append `...FLOORPLAN_ELEMENT_TYPES` to the hardcoded expected `ELEMENT_TYPES` array without relaxing or weakening the assertion.
5. `packages/ir/src/floorplan.test.ts`:
   - Registry, `keyOrder`, reference extraction, `floorplanScale` validation, and `cad3d` isolation tests.

## Pitfalls & What Not To Do

- Every `floorplan.*` definition must have `category: "node"` or `"annotation"` (never `"resource"`) so `cad3d` rejects all `floorplan.*` under Rule R.
- Keep zero-length walls and degenerate/self-crossing rooms valid at IR validation level (lint handles them).
- Type all indexed reads for `noUncheckedIndexedAccess`.

## Test Cases (`packages/ir/src/floorplan.test.ts`)

- All 10 `floorplan.*` types resolve via `getElementTypeDefinition`, have `onReferenceDeleted: "detach"`, and reject non-integer or out-of-range coordinates (`> 1_000_000`).
- `floorplan.wall` extracts `startJunctionWallId` and `endJunctionWallId` in `references(semantic)`; `floorplan.door`/`window` extract `hostWallId`.
- `validateDocument` accepts `page.floorplanScale = { ratio: 100, unit: "cm", gridMm: 25 }`, rejects `ratio: 0` or `ratio: 1.5`, and warns on unknown `floorplanScale` keys.
- `pageAcceptsElementType` (`packages/ir/src/page-content.ts:5`) rejects `floorplan.wall` on `cad3d` pages and rejects `cad.sketch` on `floorplan` pages.

## Acceptance Criteria

- All 10 definitions are registered with exact field bounds, `keyOrder`, and `references`; `registry.test.ts` expects `...FLOORPLAN_ELEMENT_TYPES`; `validate.ts` validates `floorplanScale`; `cad3d` isolation holds.

## Verification

- `bun test packages/ir/src/floorplan.test.ts packages/ir/src/registry.test.ts packages/ir/src/validate.test.ts packages/ir/src/cad.test.ts` (must exit 0).
- `bunx biome check packages/ir/src/registry/floorplan.ts packages/ir/src/registry.ts packages/ir/src/validate.ts packages/ir/src/floorplan.test.ts packages/ir/src/registry.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
