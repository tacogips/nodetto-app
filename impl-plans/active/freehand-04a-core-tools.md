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
