# Plan: fp-cli-edit-types

- Wave 6; `dependsOn`: `["fp-core-commands-barrel", "fp-io-jsonl"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Sections 4.2, 5, 9 (`fp-cli-commands`)
- Writes: `impl-plans/active/fp-cli-edit-types.md`, `apps/cli/src/types-command.ts`, `apps/cli/src/edit/operation-fields.ts`, `apps/cli/src/edit/operations/pages.ts`, `apps/cli/src/edit/batch.ts`, `apps/cli/src/edit/operation-fields.test.ts`, `apps/cli/src/edit/apply-batch.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Wire CLI `types --kind floorplan`, strict `OPERATION_FIELDS` allowlisting for `add-page` (`floorplanScale`) and `set-floorplan-scale`, strict validation & batch rollback, and test same-batch `@ref` alias resolution + full-ID assignment + `null` clearing for `floorplan.wall` `startJunctionWallId`/`endJunctionWallId`.

## Non-Goals

- Do not touch `apps/cli/src/commands.ts` or `capture-artwork.ts` (owned by `fp-cli-lint-capture`).
- Do not relax strict unknown-field rejection or change the `@ref` alias grammar in `apps/cli/src/edit/batch.ts`.

## Target Files & Contracts

1. `apps/cli/src/types-command.ts`:
   - Add `floorplan: [...FLOORPLAN_ELEMENT_TYPES, "text.note"]` to `TYPICAL`.
2. `apps/cli/src/edit/operation-fields.ts` (`OPERATION_FIELDS:4`):
   - Add `"floorplanScale"` to `OPERATION_FIELDS["add-page"]`.
   - Add `"set-floorplan-scale": ["op", "id", "ratio", "unit", "gridMm"]`.
3. `apps/cli/src/edit/operations/pages.ts` & `apps/cli/src/edit/batch.ts`:
   - In `add-page`: validate optional `floorplanScale` strictly (plain object, only keys `ratio`/`unit`/`gridMm`, integer `ratio` in `[1, 10_000]`, optional `unit` in `FLOORPLAN_UNITS`, optional integer `gridMm` in `[1, 10_000]`; unknown nested keys or invalid values throw `OperationError` and roll back the batch).
   - Dispatch `"set-floorplan-scale"` in `batch.ts` to `setFloorplanScale` in `pages.ts` (`ratio: null` with no `unit`/`gridMm` clears `floorplanScale` back to default `1:50`; otherwise validates and applies via `editor.setPageFloorplanScale`).
4. `apps/cli/src/edit/operation-fields.test.ts` & `apps/cli/src/edit/apply-batch.test.ts`:
   - Verify allowlist coverage (including unknown-field rejection), `add-page` with `floorplanScale`, `set-floorplan-scale` set & clear (`ratio: null`), `move` on a `1:100` wall updating semantic mm, and same-batch trunk-and-branch `@ref` alias resolution: add trunk with `ref: "trunk"`, add branch with `startJunctionWallId: "@trunk"` (persists generated trunk ID), assign full ID directly, and `update` with `startJunctionWallId: null` (removes optional field).

## Pitfalls & What Not To Do

- Ensure `operation-fields.test.ts` `"handler operation reads"` and `"unknown fields are rejected for every operation"` pass for `set-floorplan-scale` and `add-page`.
- Do not promise or implement ID-prefix substitution for node semantic fields; `Batch.resolveReferences` supports `@ref` and full element IDs.

## Test Cases (`operation-fields.test.ts`, `apply-batch.test.ts`)

- `{ op: "add-page", name: "Main", kind: "floorplan", floorplanScale: { ratio: 100, unit: "cm", gridMm: 25 } }` succeeds; unknown nested key throws `OperationError` and rolls back batch.
- `{ op: "set-floorplan-scale", id, ratio: 50, unit: "mm", gridMm: 50 }` updates scale; `{ op: "set-floorplan-scale", id, ratio: null }` clears it.
- Same batch: add trunk (`ref: "trunk"`) + add branch (`startJunctionWallId: "@trunk"`) -> branch stores exact generated trunk ID; full-ID assignment persists exact ID; `update` with `startJunctionWallId: null` removes key.
- CLI `move` on `floorplan.wall` at `1:100` updates semantic mm endpoints.

## Acceptance Criteria

- CLI `types`, `add-page` with `floorplanScale`, `set-floorplan-scale`, wall `@ref`/full-ID/`null` junction refs, and semantic `move` all pass focused CLI tests.

## Verification

- `bun test apps/cli/src/edit/operation-fields.test.ts apps/cli/src/edit/apply-batch.test.ts` (must exit 0).
- `bunx biome check apps/cli/src/types-command.ts apps/cli/src/edit/operation-fields.ts apps/cli/src/edit/operations/pages.ts apps/cli/src/edit/batch.ts apps/cli/src/edit/operation-fields.test.ts apps/cli/src/edit/apply-batch.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
