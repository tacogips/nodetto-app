# Plan: fp-io-jsonl

- Wave 3; `dependsOn`: `["fp-ir-registry"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 3.1, 3.2, 5 (JSONL persistence)
- Writes: `impl-plans/active/fp-io-jsonl.md`, `packages/io/src/jsonl/records.ts`, `packages/io/src/jsonl/parse.ts`, `packages/io/src/jsonl/floorplan.test.ts`, `packages/io/src/__fixtures__/floorplan.jsonl`, `packages/io/src/jsonl/golden.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Support deterministic, lossless JSONL serialization and parsing of `Page.floorplanScale` and all 10 `floorplan.*` element types (including optional wall `startJunctionWallId` / `endJunctionWallId`) in `@nodetto/io` without bumping `SCHEMA_VERSION` or importing `@nodetto/core`.

## Non-Goals

- Do not import `@nodetto/core` or use DOM/Node APIs in `packages/io` runtime code.
- Do not touch `packages/collab` (`fp-collab-scale`) or `SCHEMA_VERSION`.

## Target Files & Contracts

1. `packages/io/src/jsonl/records.ts` (imitate existing optional page fields such as `pageFlow` / `slideArea` in `PAGE_RECORD_KEYS` and `PAGE_RECORD_ORDER`):
   - Add `"floorplanScale"` to `PAGE_RECORD_KEYS` and `PAGE_RECORD_ORDER` with `children.floorplanScale = { keys: ["ratio", "unit", "gridMm"] }`.
2. `packages/io/src/jsonl/parse.ts`:
   - Parse optional `floorplanScale` on page records and preserve it losslessly on `Page` (omitting the property when absent).
3. `packages/io/src/__fixtures__/floorplan.jsonl` & `packages/io/src/jsonl/golden.test.ts` (lines 20-43, 90-102):
   - Author canonical golden fixture `packages/io/src/__fixtures__/floorplan.jsonl` containing a `floorplan` page with `floorplanScale` and all 10 `floorplan.*` element types (including a wall with `endJunctionWallId` and hosted door/window), and append `"floorplan"` to `GOLDEN` in `golden.test.ts` so the `ELEMENT_TYPES` golden-coverage test passes with 0 missing types.
4. `packages/io/src/jsonl/floorplan.test.ts` (imitate `packages/io/src/jsonl/cad-format.test.ts` / `table-sheet.test.ts`):
   - Roundtrip tests for `floorplan` pages with and without `floorplanScale`, all 10 `floorplan.*` element types (including `startJunctionWallId` / `endJunctionWallId`, hosted doors/windows, degenerate/crossing rooms), canonical key ordering, and zero geometric rescan on load.

## Pitfalls & What Not To Do

- Never import `@nodetto/core` in `packages/io/src/` runtime files.
- Never relax `golden.test.ts` coverage checks or alter existing golden fixtures.
- Preserve existing JSONL output byte-for-byte for pages that omit `floorplanScale`.
- Type all indexed reads for `noUncheckedIndexedAccess`.

## Test Cases (`packages/io/src/jsonl/floorplan.test.ts`, `golden.test.ts`)

- Document with `floorplan` page (`floorplanScale: { ratio: 100, unit: "cm", gridMm: 25 }`) + all 10 element types (including a wall with `endJunctionWallId` and a self-crossing room) serializes and parses back deeply equal.
- `floorplan` page without `floorplanScale` omits the key in JSONL output and roundtrips cleanly.
- Canonical key order for `floorplanScale` is `["ratio", "unit", "gridMm"]`; `golden.test.ts` reports 0 missing `ELEMENT_TYPES` and byte-stable canonical output for `floorplan.jsonl`.

## Acceptance Criteria

- Lossless JSONL roundtrip and canonical golden fixture coverage for `floorplan` pages, scale metadata, and all 10 `floorplan.*` element types; `SCHEMA_VERSION` unchanged; zero `@nodetto/core` imports in `packages/io`.

## Verification

- `bun test packages/io/src/jsonl/floorplan.test.ts packages/io/src/jsonl/roundtrip.test.ts packages/io/src/jsonl/golden.test.ts` (must exit 0).
- `bunx biome check packages/io/src/jsonl/records.ts packages/io/src/jsonl/parse.ts packages/io/src/jsonl/floorplan.test.ts packages/io/src/jsonl/golden.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
