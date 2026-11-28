# freehand-07-svg-export — Core SVG Export for draw.sketch, Upgraded draw.freehand, and canvasMode

- Wave: 4 | `dependsOn`: `freehand-04b-core-sketch` | Design: `design-docs/specs/design-freehand.md` (Section 5.7, FH-D03, FH-D05, FH-D08, FH-D11)
- Owned source/tests: `packages/core/src/svg-export/theme.ts`, `packages/core/src/svg-export/shapes.ts`, `packages/core/src/svg-export/document.ts`, `packages/core/src/svg-export/freehand-sketch.test.ts` (new)
- Plan file: `impl-plans/active/freehand-07-svg-export.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Add optional `canvasMode?: "light" | "dark"` to `SvgExportOptions`, render upgraded `draw.freehand` (brush-aware ink/opacity) while keeping legacy `draw.freehand` 100% byte-identical, and implement `draw.sketch` SVG export with O(1) `<pattern>` pads, clipping, and a single sketch-scoped `<g opacity=...>` layer-opacity wrapper (`FH-D11`).
Non-goals: do not modify `elementGroup` (`document.ts:74-100`), do not alter SVG output for any existing shape or legacy `draw.freehand` (`semantic.brush === undefined`), and do not touch UI/desktop/CLI export callers (owned by Wave 5 plans).

## Changes

1. `packages/core/src/svg-export/theme.ts`:
   - Add `readonly canvasMode?: "light" | "dark"` to `SvgExportOptions` (defaults to `"light"`).
2. `packages/core/src/svg-export/document.ts` (imitate how `theme` and `defs` are threaded to `renderShape`):
   - Pass `canvasMode = options.canvasMode ?? "light"` into `renderShape` / shape defs collectors so `draw.sketch` `<clipPath>` / `<pattern>` defs are registered cleanly in `<defs>`.
   - Keep `elementGroup` (`lines 74-100`) completely unchanged.
3. `packages/core/src/svg-export/shapes.ts` (imitate `draw.freehand` pressureOutline group wrapper at lines 153-160 and `<pattern>` in `paint.ts:100`):
   - `draw.freehand`:
     - **Legacy boundary (`semantic.brush === undefined`)**: 100% unchanged!
     - **Upgraded (`semantic.brush !== undefined`)**: resolve omitted stroke color from `FREEHAND_CANVAS_THEMES[canvasMode].ink` (`#1d2a2e` light / `#f8fafc` dark; explicit `stroke`/`strokeGradient` always wins); for `highlighter`, default `opacity` to `0.38` when `visual.style?.opacity === undefined` (respecting explicit `0` and `1`!) and render uniform round-cap/join `<path>`.
   - `draw.sketch` (`FH-D11`):
     - Resolve `palette = FREEHAND_CANVAS_THEMES[canvasMode]`.
     - Derive `visualWithoutOpacity` (shallow copy with `style: { ...style, opacity: undefined }`) for container background/border (`styled`, `rectStrokeParts`/`rectStrokeMarkup`) and header label (`textStyled`) so layer opacity is NEVER emitted twice on background/border/label.
     - Register `<clipPath id="nd-sketch-clip-<hexId>" clipPathUnits="userSpaceOnUse">` and (for `ruled`/`grid`/`dots`) ONE 24x24 `<pattern id="nd-sketch-pad-<hexId>" patternUnits="userSpaceOnUse" x={box.x} y={box.y} width="24" height="24">` in `<defs>` (`palette.line` at `opacity="0.45"`).
     - Emit container background/border, O(1) pad `<rect fill="url(#nd-sketch-pad-<hexId>)" />` inside clip, optional header `<text>` (`y = box.y + 16`) + divider `<line>` (`y = box.y + 24`), and clipped strokes `<g clip-path="url(#...)" transform="translate(box.x box.y)">` where each stroke retains its own per-stroke `opacity` and optional `mix-blend-mode`.
     - Wrap ALL four parts inside ONE sketch-scoped `<g opacity={element.visual.style?.opacity}>` (omitting `opacity` when `undefined`).

## Pitfalls

- Do NOT rely on `elementGroup` for `draw.sketch` layer opacity (`elementGroup` emits rotation/filter/blendMode only, NOT `opacity`; `FH-D11`).
- Do NOT emit `visual.style.opacity` on both the outer `<g>` and container `<rect>`/`<text>`.
- Do NOT expand dots/lines per tile in SVG (`FH-D03`): a `1e9 x 1e9` dotted sketch must produce `< 4 KB` of SVG via ONE `<pattern>` + ONE `<rect>`.
- Keep ALL new parameters on `renderShape` (`packages/core/src/svg-export/shapes.ts:61`) optional (defaulting `canvasMode = "light"`) so 3-argument callers like `packages/core/src/svg-export/pcb-shapes.test.ts:131` keep compiling and passing (`FH-P06`).
- NEVER write `data-nodetto-theme`, `nodetto-canvas-dark`, `canvasBackground`, `matchMedia`, `getComputedStyle`, or `settings/appearance` anywhere inside `packages/core/src/svg-export/` (including comments or test descriptions in `freehand-sketch.test.ts`): `apps/desktop/src/styles/theme-tokens.test.ts:631-651` scans every `.ts` file under `packages/core/src/svg-export/` and fails on those tokens (`FH-P06`).
- Keep SVG strictly `resvg`-compatible (`patternUnits="userSpaceOnUse"`, `clipPathUnits="userSpaceOnUse"`, standard attributes).

## Tests (input -> expected) in `packages/core/src/svg-export/freehand-sketch.test.ts`

- Upgraded `draw.freehand` (no explicit stroke) in `canvasMode: "light"` vs `"dark"` -> `#1d2a2e` vs `#f8fafc`; explicit color `#dc2626` -> `#dc2626` in both modes.
- Legacy `draw.freehand` (no `semantic.brush`, no explicit stroke) in `canvasMode: "dark"` -> unchanged `#1d2a2e`.
- Highlighter with explicit `opacity: 0`, `0.38`, `1`, and omitted -> exports `0`, `0.38`, `1`, and `0.38` respectively.
- `draw.sketch` with `visual.style.opacity: 0` (labeled, dotted, with ink) -> single sketch-scoped `<g opacity="0">` wraps background, border, pad rect, label, divider, and strokes; zero `opacity="0"` duplicated on container rect/label.
- `draw.sketch` with `visual.style.opacity: 0.5` + stroke `opacity: 0.38` -> single `<g opacity="0.5">` outer wrapper, no opacity on container rect, inner stroke retains `opacity="0.38"`.
- `draw.sketch` at `1e9 x 1e9` with `padStyle: "dots"` / `"grid"` / `"ruled"` -> SVG `< 4 KB` with one `<pattern>` and one pad `<rect>`.
- Clipped strokes, `blendMode`, and `rotation` export cleanly.

## Acceptance criteria

- All `freehand-sketch.test.ts` cases and Biome pass; legacy SVG exports are untouched.

## Verification

- `bunx biome check packages/core/src/svg-export/theme.ts packages/core/src/svg-export/shapes.ts packages/core/src/svg-export/document.ts packages/core/src/svg-export/freehand-sketch.test.ts && bun test packages/core/src/svg-export/freehand-sketch.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.

### 2026-11-28 implementation

- Implemented canvas-mode ink, legacy preservation, bounded sketch pads, clipped ink, and one layer-opacity group. Formal review and integration remain downstream.
- Fresh-read git blob hashes (before → after):
  - `packages/core/src/svg-export/theme.ts`: `940bf02a4f1a10a68d9509c9820fdfed658bd5e3` → `14ec2641f984e49a59190ca74a5b662170f990e0`
  - `packages/core/src/svg-export/document.ts`: `8b9b9433c4dddfe0bba33265a75abb43fc0232af` → `2d4f2e9403d7f131c2c02bcfd12459bd45261507`
  - `packages/core/src/svg-export/shapes.ts`: `d4fe61a6339f3927e76b7dfac5f1ef406c50fd06` → `6158bf7b37acb65690d834c24fd35cf5b178555b`
  - `packages/core/src/svg-export/freehand-sketch.test.ts`: `e69de29bb2d1d6434b8b29ae775ad8c2e48c5391` → `12e045cd1bbea619f0b502c94ab3f315a68021ee`
- Plan fresh-read before hash: `1dd4e3ee571728112fa282801a4fce34d340c2c1`; after hash recorded in `tmp/freehand-s983/freehand-07-svg-export/plan-after.json` (self-referential hash cannot be embedded).
- Focused Biome and Bun gate: exit 0, 4 tests passed, 0 failed; `tmp/freehand-s983/freehand-07-svg-export/gate-final.log`.
- Scoped strict TypeScript with `noUncheckedIndexedAccess`: exit 0; `tmp/freehand-s983/freehand-07-svg-export/typecheck-final.log`.
