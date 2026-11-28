# freehand-04a-core-tools — Core Freehand Tool IDs and Shape Catalogue

- Wave: 2 | `dependsOn`: `freehand-01-ir` | Design: `design-docs/specs/design-freehand.md` (Section 5.6)
- Owned source/tests: `packages/core/src/tools.ts`, `packages/core/src/shape-catalogue.ts`, `packages/core/src/freehand-tools.test.ts` (new)
- Plan file: `impl-plans/active/freehand-04a-core-tools.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Define the new freehand tool identifiers (`Tool.FreehandMarker`, `Tool.FreehandHighlighter`, `Tool.FreehandEraser`, `Tool.FreehandBox`), `FREEHAND_TOOLS`, `isFreehandTool`, `creationFor` mapping for `draw.sketch`, and the `"freehand"` shape catalogue entry so CLI `shapes`/`draw` and UI workspaces can consume them.
Non-goals: do not edit `packages/core/src/index.ts` or `packages/ui-solid/src/tools.ts` (re-exports are owned by Wave 3 `freehand-04b-core-sketch`); do not alter existing tool IDs or `creationFor` results for other tools.

## Changes

1. `packages/core/src/tools.ts` (imitate `Tool.Freehand`, `isConnectorTool`, `creationFor`):
   - Add to `Tool` enum/object:
     - `FreehandMarker: "draw.freehand:marker"`
     - `FreehandHighlighter: "draw.freehand:highlighter"`
     - `FreehandEraser: "draw.eraser"`
     - `FreehandBox: "draw.sketch"`
   - Ensure all four are included in `TOOLS`.
   - Export `FREEHAND_TOOLS = [Tool.Freehand, Tool.FreehandMarker, Tool.FreehandHighlighter, Tool.FreehandEraser] as const` and `isFreehandTool(tool: ToolKind): boolean`.
   - Update `creationFor(tool)`: `Tool.FreehandBox` returns `{ type: "draw.sketch" }`; `Tool.FreehandMarker`, `Tool.FreehandHighlighter`, `Tool.FreehandEraser` return `null` (handled by `FreehandInput` alongside `Tool.Freehand`).
2. `packages/core/src/shape-catalogue.ts` (imitate existing `SHAPE_CATEGORIES` / `LISTINGS` entries):
   - Add category `{ id: "freehand", label: "Freehand" }` with listing `[[Tool.FreehandBox, "Freehand write"]]`.
3. `packages/core/src/freehand-tools.test.ts` (new):
   - Verify tool string IDs, `FREEHAND_TOOLS` membership, `isFreehandTool` true/false boundaries (`Tool.FreehandBox` is NOT in `FREEHAND_TOOLS`), `creationFor`, and `SHAPE_CATALOGUE` lookup for `"freehand"`, `"sketch"`, and `"draw.sketch"`.

## Pitfalls

- Do NOT include `Tool.FreehandBox` in `FREEHAND_TOOLS`: `Tool.FreehandBox` is a drag-to-place box creation tool (`creationFor` returns `{ type: "draw.sketch" }`), whereas `FREEHAND_TOOLS` are direct ink/eraser pointer tools handled by `FreehandInput`.
- Do NOT touch `packages/core/src/index.ts` or `packages/ui-solid/src/tools.ts` in this Wave 2 plan.

## Tests (input -> expected)

- `isFreehandTool(Tool.Freehand | FreehandMarker | FreehandHighlighter | FreehandEraser)` -> `true`; `isFreehandTool(Tool.FreehandBox | Select | Rectangle)` -> `false`.
- `creationFor(Tool.FreehandBox)` -> `{ type: "draw.sketch" }`; `creationFor(Tool.FreehandMarker | FreehandHighlighter | FreehandEraser)` -> `null`.
- Catalogue search/entries for category `"freehand"` -> contains `draw.sketch` labeled `"Freehand write"`.

## Acceptance criteria

- Tool definitions, `FREEHAND_TOOLS`, `isFreehandTool`, `creationFor`, and `SHAPE_CATALOGUE` match Section 5.6 and pass `freehand-tools.test.ts` and Biome.

## Verification

- `bunx biome check packages/core/src/tools.ts packages/core/src/shape-catalogue.ts packages/core/src/freehand-tools.test.ts && bun test packages/core/src/freehand-tools.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.

### 2026-11-28 implementation

Implemented the Section 5.6 tool IDs, direct-ink predicate, sketch creation mapping and Freehand catalogue listing. Added focused tests; downstream re-exports remain assigned to freehand-04b.

- `packages/core/src/tools.ts`: before `9cb2b20c00c43c2680ec2320e0cdeb70b9755f73`, after `f5592a43b1024e1fbc425335e17b7ccd61442b3c`.
- `packages/core/src/shape-catalogue.ts`: before `094e4d9dd9a7201abf35221dbced16b65e3706ae`, after `18443f337afdb0072c7802d92d010efff6cc19cc`.
- `packages/core/src/freehand-tools.test.ts`: before `e69de29bb2d1d6434b8b29ae775ad8c2e48c5391`, after `3309bf861fed2d8d94afd577d49e7a79c8a0c9df`.
- Plan file before append: `15bd4774302e3bda1657506079742ff31ca7d783`; after hash is recorded in `tmp/freehand-s983/freehand-04a-core-tools/edit-06-hashes.json` to avoid self-reference. Per-edit snapshots and intentions are in the same evidence directory.
- Focused Biome and Bun gate: exit 0, 3 tests passed, 0 failed (29 assertions); `tmp/freehand-s983/freehand-04a-core-tools/verification-final.log`.
- Scoped strict TypeScript with `noUncheckedIndexedAccess`: exit 0; `tmp/freehand-s983/freehand-04a-core-tools/typecheck.log`. An initial literal-type error and formatting issue were corrected; prior logs are retained in the evidence directory.
- Implementation acceptance criteria met; formal review and integration remain downstream.
