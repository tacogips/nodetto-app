# Plan: fp-collab-scale

- Wave 2; `dependsOn`: `["fp-ir-types"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Section 5 (Shared Yjs persistence)
- Writes: `impl-plans/active/fp-collab-scale.md`, `packages/collab/src/ydoc.ts`, `packages/collab/src/ydoc.test.ts`, `packages/collab/src/binding.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Preserve `Page.floorplanScale` across shared Yjs documents during initial load, incremental peer updates via `syncPageToY`, and defensive decoding of malformed wire data without adding server/auth code.

## Non-Goals

- Do not edit `packages/collab/src/diff.ts` (`syncPageToY` already diffs `pageFields(previous)` against `pageFields(next)`).
- Do not add server, auth, or deployment code or change existing page fields / absent-field defaults.

## Target Files & Contracts

1. `packages/collab/src/ydoc.ts` (imitate existing optional page fields in `pageFields:88` and `pageFromY:214`):
   - In `pageFields(page)`: include `...(page.floorplanScale === undefined ? {} : { floorplanScale: page.floorplanScale })`.
   - In `pageFromY(id, value)`: defensively decode `record.floorplanScale` without throwing: require a plain object with integer `ratio` in `[1, 10_000]`; copy optional `unit` only when `"mm" | "cm" | "m"` and optional `gridMm` only when integer in `[1, 10_000]`; omit `floorplanScale` when absent or invalid so callers fall back to default `1:50`.
2. `packages/collab/src/ydoc.test.ts`:
   - Test `irToYDoc` -> `pageFromY` roundtrip for custom `floorplanScale`, omitted `floorplanScale`, and malformed wire values (`null`, string, `ratio: 0`, `ratio: 1.5`, unknown `unit`, out-of-range `gridMm`).
3. `packages/collab/src/binding.test.ts`:
   - Test incremental peer update (setting, editing, and clearing `floorplanScale` on a `floorplan` page) through two bound Yjs docs via `syncPageToY`.

## Pitfalls & What Not To Do

- Never throw in `pageFromY` on malformed wire `floorplanScale`; drop only invalid optional subfields or the whole scale object when `ratio` is invalid.
- Type all indexed reads for `noUncheckedIndexedAccess`.

## Test Cases

- `{ ratio: 100, unit: "cm", gridMm: 25 }` survives `irToYDoc` -> `pageFromY` verbatim.
- Absent `floorplanScale` remains `undefined` on decoded `Page`.
- Malformed `{ ratio: -5 }` or `"bad"` decodes cleanly with `floorplanScale: undefined` (no throw); `{ ratio: 100, unit: "bogus", gridMm: 25 }` preserves `{ ratio: 100, gridMm: 25 }`.
- Updating `floorplanScale` on peer A propagates via `syncPageToY` to peer B, and clearing it removes the field on peer B.

## Acceptance Criteria

- Custom `floorplanScale` survives Yjs load and live peer sync; malformed wire data never throws; existing collab tests remain green.

## Verification

- `bun test packages/collab/src/ydoc.test.ts packages/collab/src/binding.test.ts` (must exit 0).
- `bunx biome check packages/collab/src/ydoc.ts packages/collab/src/ydoc.test.ts packages/collab/src/binding.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
