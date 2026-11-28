# Freehand Mode, Drawing Tools, and Multi-Stroke Freehand-Write Shape

Status: design specification for branch `feat/freehand-mode` (revised after Step 3 design reviews `comm-025322`, `comm-025324`, `comm-025326`, `comm-025328`, and `comm-025330`, addressing `FH-D01` through `FH-D11`).
Issue: "Freehand mode, upgraded freehand drawing tools, and multi-stroke freehand-write shape across all non-cad3d modes" (workflow intake `comm-025320`; no external GitHub issue number).

## 1. Context and baseline

- Baseline check: no freehand design document existed under `design-docs/` prior to this branch. Existing specs only mention `draw.freehand` in passing (`design-docs/specs/design-cad3d.md`, `design-docs/specs/design-text-layout-lint.md`, `design-docs/specs/design-shape-lateral-consistency.md`). This document establishes the dedicated baseline for the feature, following the structure of `design-docs/specs/design-bpmn.md`.
- Observed repository facts that constrain the design:
  - `PAGE_KINDS` (`packages/ir/src/types.ts:27-39`) has 11 kinds (`freeform`, `erd`, `uml`, `sequence`, `state`, `flowchart`, `architecture`, `bpmn`, `breadboard`, `pcb`, `cad3d`). `PAGE_MODES` (`packages/ir/src/types.ts:48-64`) has 15 modes (`flow`, `app`, `web`, `erd`, `class`, `component`, `usecase`, `sequence`, `state`, `flowchart`, `bpmn`, `breadboard`, `pcb`, `cad3d`, `all`).
  - `pageAcceptsElementType(kind, type)` (`packages/ir/src/page-content.ts:5-9`) allows any non-CAD element type on every page kind except `cad3d`, and restricts `cad3d` pages to `cad.*` elements plus `category: "resource"` elements.
  - `pageModeOf(page)` (`packages/ir/src/types.ts:89-97`) currently gives `DEDICATED_PAGE_MODES` (`bpmn`, `breadboard`, `pcb`, `cad3d`) unconditional precedence over `page.mode`. `selectWorkspacePage` (`apps/desktop/src/shell/workspace.ts:21-46`) mirrors that via `DEDICATED_WORKSPACES` (`apps/desktop/src/page-workspace.ts:4-11`).
  - `SCHEMA_VERSION = 1` (`packages/ir/src/migrations.ts`). Additive page kinds, page modes, element types, and optional semantic fields do not bump `SCHEMA_VERSION`.
  - `draw.freehand` (`packages/ir/src/registry/drawing.ts:27-78`, `packages/ir/src/semantics/drawing.ts:65-77`) stores `{ points: FreehandPoint[], closed?: boolean }` where `FreehandPoint` carries `{ x, y, pressure?, controlIn?, controlOut? }`.
  - Core already owns reusable stroke geometry helpers: `strokePath` / `flattenStroke` / `splitStrokeSegment` (`packages/core/src/stroke-path.ts`), `strokeBounds` (`packages/core/src/stroke-bounds.ts`), `pressureStrokeOutline` / `pressureStrokeContains` (`packages/core/src/pressure-stroke.ts`), `freehandGeometry` / `freehandShapeUtil` (`packages/core/src/shapes/freehand.ts`), `FreehandGesture` (`packages/core/src/freehand-gesture.ts`), and `convertElement` (`packages/core/src/commands.ts:798-838`, which converts an element in place under the same `ElementId` without cascading deletes).
  - `packages/io/src/jsonl/serialize.ts` and `packages/io/src/jsonl/canonical.ts:46-61` drive deterministic key order and `COORDINATE_PRECISION = 0.01` coordinate rounding directly from each `ElementTypeDefinition.keyOrder` in `@nodetto/ir`. `packages/io` must never import `@nodetto/core`.
  - `packages/collab/src/diff.ts:90-214` reconciles `Y.Array` entries carrying `id: string` by `id` (calling `diffObject` in place for matching `id`s) and writes `id`-less arrays/scalars as single atomic LWW `Y.Map.set` writes. `packages/collab/src/ydoc.ts` mirrors the IR JSON directly to keep server parity (`workers/sync/src/ydoc-ir.ts`).
  - `apps/desktop/src/styles/canvas.css:33-46` and `:126-138` set canvas-level tokens on `.nodetto-canvas.nodetto-canvas-dark` (`--nodetto-canvas-bg: #15191b`, `--nodetto-canvas-ruler-surface: #1f2427`, `--nodetto-canvas-ruler-line: #3a4245`, `--nodetto-canvas-ruler-text: #a3adb1`, `--nodetto-canvas-crop-line: #f8fafc`), while pinning `--nodetto-ink: #1d2a2e`, `--nodetto-surface: #fffdf8`, and `--nodetto-line: #d8d2c3` inside `.nodetto-shape-layer` so regular paper-backed diagram shapes stay light. `apps/desktop/src/styles/theme-tokens.test.ts` pins those token contracts and forbids raw color literals in UI chrome CSS files.
  - `packages/ui-solid/src/shape-palette.ts:556-558` currently gates `Tool.Freehand` behind `workspaceById(id).design`. `packages/ui-solid/src/Toolbar.tsx:213-218`, `:253-255`, and `:559` filter `draw.freehand` out of `DIAGRAM_TOOLS` and render `DIAGRAM_TOOLS` only in `flow` and `all`.
  - `packages/core/src/svg-export/` is a pure-TS renderer shared by browser export, Bun CLI, and the native Rust CLI (`apps/cli/native/`, which runs the TypeScript core inside Boa — 40-100x slower than V8/JSC — and rasterizes SVG with `resvg`). `packages/core/src/svg-export/paint.ts:100` already uses SVG `<pattern patternUnits="userSpaceOnUse">` with verified `resvg` parity.
  - Existing tests with pinned exact lists or exhaustive loops that must stay green and be extended in the slices owning their modules:
    - `packages/ir/src/registry.test.ts` (pinned `ELEMENT_TYPES` list)
    - `packages/ir/src/page-content.test.ts` (loops `PAGE_KINDS`)
    - `packages/io/src/jsonl/golden.test.ts` (asserts every element type in `ELEMENT_TYPES` appears in `GOLDEN`)
    - `packages/core/src/semantic-field-audit.test.ts` (checks all fixtures and default semantics have zero `semantic.unknownField` warnings)
    - `packages/ui-solid/src/workspaces.test.ts` (checks `WORKSPACES[0] === "flow"`, `usecase` after `component`, non-design workspace tools, and duplicate-free `shapePaletteGroups`)
    - `packages/ui-solid/src/cad-palette.test.ts` (checks `cad3d` exclusivity and absence of CAD tools in other workspaces)
    - `packages/ui-solid/src/Toolbar.test.ts` and `packages/ui-solid/src/bpmn-palette.test.ts` (pin `TOOL_MENUS` exact entries and order; `TOOL_MENUS` must stay untouched)
    - `packages/ui-solid/src/interaction-creation.test.ts` (loops `TOOLS` asserting every tool is either in `gestures` or returns a creation from `creationFor`; must include `Tool.FreehandMarker`, `Tool.FreehandHighlighter`, and `Tool.FreehandEraser` in `gestures`)
    - `apps/cli/src/capture-command.test.ts` (loops `PAGE_KINDS`)
    - `apps/cli/src/edit/label-field.test.ts` (loops `ELEMENT_TYPES`)

## 2. Goals and non-goals

Goals:
- Dedicated `freehand` `PageKind` (defaulting to `freehand` mode) and `freehand` `PageMode` workspace usable on any non-`cad3d` page.
- Multi-stroke freehand-write shape `draw.sketch` usable across all 15 non-`cad3d` modes (`freehand`, `flow`, `app`, `web`, `erd`, `class`, `component`, `usecase`, `sequence`, `state`, `flowchart`, `bpmn`, `breadboard`, `pcb`, `all`) and all non-`cad3d` page kinds, and rejected on `cad3d`.
- Upgraded freehand drawing tools (Pen, Marker, Highlighter, Eraser, plus brush/color/width/opacity/blend/smoothing presets) reachable from `Toolbar`, `ShapePalette`, search, and keyboard in all 15 non-`cad3d` modes, working smoothly on both standalone `draw.freehand` strokes and strokes inside `draw.sketch`, with 100% backwards compatibility for existing `draw.freehand` documents.
- Core geometry, bounds, picking, proportional resizing on an immutable coordinate basis, rotation, connector docking, strictly linear O(N) smoothing/simplification, rendered-metric whole-stroke and partial-split erasing with atomic capacity handling, lossless/preflighted clear/convert/flatten actions, collaborative CRDT convergence, and light/dark-aware SVG export.
- JSONL deterministic roundtrip, CLI (`types`, `shapes`, `draw`, `edit`, `export`, `capture`), and Bun vs. native CLI parity.
- User documentation in `docs/freehand.md` and a feature entry in `README.md`.

Non-goals:
- Raster bitmap painting, pixel-buffer brushes, smudge/airbrush shaders, or WebGL canvas layers.
- Handwriting OCR / shape recognition.
- Allowing `draw.freehand`, `draw.sketch`, or `freehand` mode on `cad3d` pages.
- Bumping `SCHEMA_VERSION`, changing global `COORDINATE_PRECISION`, modifying the Yjs sync protocol or server code, adding runtime npm/Cargo dependencies, or adding auth/deployment config.

## 3. Design decisions (resolved defaults)

No `design-docs/user-qa/` document is created. Every open design question is resolved here with rationale:

| Decision | Choice | Rationale |
|---|---|---|
| Canonical multi-stroke shape type | `draw.sketch` (category `"node"`, UI label `"Freehand write"`) | Matches `draw.freehand` / `draw.path` namespace and kebab/single-word conventions (no underscores in Nodetto IR types). Palette label `"Freehand write"` plus ID `"draw.sketch"` match searches for `"freehand"`, `"write"`, `"sketch"`, and `"draw"` without extra search machinery. |
| Immutable viewBox coordinate basis & rounding alignment (`FH-D01`) | `viewBoxWidth` and `viewBoxHeight` default to the immutable constants `DEFAULT_SKETCH_WIDTH = 320` and `DEFAULT_SKETCH_HEIGHT = 220` whenever omitted (NEVER reading mutable `visual.width`/`visual.height`), and `defaultSemantic()` always emits `320` and `220`. Validator enforces `min: 1` (`MIN_SKETCH_VIEWBOX = 1`). | Guaranteeing an immutable fallback ensures resizing from `320x220` to `640x440` scales ink consistently whether `viewBoxWidth`/`viewBoxHeight` are explicit or omitted, across CLI add, JSONL load, ink input, resize, undo, and reload. Requiring `>= 1` aligns IR validation, geometry clamping (`>= 1`), and `roundCoordinate` (`0.01` precision), so every valid value survives canonical JSONL roundtrip (`roundCoordinate(x) >= 1` for all finite `x >= 1`). |
| Rendered-metric eraser & shared outline coverage (`FH-D02`) | Support both `"stroke"` (whole-stroke/subpath deletion, default) and `"partial"` (segment splitting with pressure-preserving boundary interpolation). Perform ALL hit-testing and splitting in the element's unrotated box-rendered space `[0..box.width] x [0..box.height]`. For variable-width pressure strokes (matching `freehandGeometry`/`sketchGeometry` rendered dispatch: `brush !== "highlighter" && hasPressure && !dashed`, including undashed legacy brushless `draw.freehand` strokes), derive hit and cut coverage directly from the **renderer-equivalent outline geometry** shared with `packages/core/src/pressure-stroke.ts` (smoothed radii, adjacent-sample normals, ribbon quads `Q_i`, exterior-only semicircular end arcs on open ends — never full endpoint disks — plus an O(N) `fill-rule="evenodd"` painted-region gate over `P_left`/`P_right` or `P_open` + exterior half-disks so canceled even-odd holes never trigger erasure); for uniform solid/highlighter strokes, use the exact constant-radius capsule fast path on closed strokes and `"round"`-capped open strokes (default) and exact cap-aware oriented-strip endpoint coverage for open `"butt"`/`"square"` strokes; for dashed strokes (`resolvedStrokeDashArray` from `packages/core/src/stroke-dash.ts`), bound enumeration strictly on the actual cap-specific `[enumLo, enumHi]` window (`<= (MAX_DASH_ENUM_CYCLES + 2) * (pattern.length / 2)` checks per segment even for dense tangent patterns), cut ONLY the eraser's intersection with each hit painted dash (never the full dash), and preserve downstream dash phase on every surviving run via `strokeDashOffset = ((oldOffset + s_start) % cycle + cycle) % cycle`. Use identical coverage for both `"stroke"` hits and `"partial"` split intervals in strictly O(N) per stroke, then map surviving runs back to storage. | Unrotated box-rendered space is isometric to page space, eliminating anisotropic X/Y radius distortion on stretched sketches and resized/rotated standalone `draw.freehand` strokes. Sharing rendered pressure dispatch (including brushless legacy strokes), smoothed radii, adjacent-sample normals, exterior-only half-caps, even-odd outline parity, cap-aware open solid endpoint bounds (`butt`/`square`/`round`), exact bounded painted-dash intersection, and per-survivor dash-phase preservation eliminates tapered-edge false misses (`(5, 6.1)`), full-disk/unsmoothed-corner false hits (`(5, 6.4)`, `(20, -7)`), butt-cap empty-space false hits (`(-2, 0)`), dash-gap false hits (`(25, 0)`), even-odd hole false hits (`(50, 50)`), downstream dash rephasing on partial cuts, and dense-pattern tangent blowups (`[0.000001, 0.000001]`). |
| Strictly linear simplifier & O(1) pad rendering (`FH-D03`) | Single-pass perpendicular-strip linear simplifier (`<= N` candidate checks; no Douglas-Peucker range re-scans) + O(N) Catmull-Rom Bézier fitter. Render `ruled`/`grid`/`dots` pads via a 24x24 element-scoped SVG `<pattern patternUnits="userSpaceOnUse">` painted onto one `<rect>`. | Eliminates O(N^2) worst-case zigzag blowup in Boa and O(area) dot/line blowup on arbitrarily large boxes (e.g. `1e9 x 1e9`), keeping commit and SVG export strictly bounded. |
| Additive `draw.freehand` fields & legacy rendering boundary (`FH-D05`) | Optional `brush?: "pen" \| "marker" \| "highlighter"`, `smoothing?: number`, `streamline?: number`. Records without `semantic.brush` retain 100% of existing `FreehandView` (`#1d2a2e`) and `svg-export` paint/pressure branches untouched. | Preserves byte-for-byte compatibility and visual appearance for all existing `draw.freehand` documents across light/dark hosts. |
| Theme-ink paint resolution in desktop, export, and CLI (`FH-D05`) | Pass `canvasMode: "light" \| "dark"` through `ShapeView`, `FreehandInput`, `SvgExportOptions`, desktop export (`App.tsx` -> `ExportDialog.tsx` -> `AssetExportSection.tsx` -> `rasterExportSnapshot`), CLI `export --theme light\|dark`, and CLI `capture --theme light\|dark`. New theme-ink strokes (omitted explicit color) and default `draw.sketch` surfaces read existing `.nodetto-canvas` / `.nodetto-canvas-dark` tokens (`--nodetto-canvas-ruler-surface`, `--nodetto-canvas-ruler-line`, `--nodetto-canvas-ruler-text`, `--nodetto-canvas-crop-line`) rather than `.nodetto-shape-layer`-pinned `--nodetto-ink`. | `.nodetto-shape-layer` intentionally pins `--nodetto-ink: #1d2a2e` for light-paper diagram nodes. Forwarding the target page's effective canvas mode through desktop export and CLI `export`/`capture` ensures light and dark SVG/PNG outputs match the desktop canvas 1:1 while keeping default CLI export and legacy strokes unchanged. |
| Highlighter default compositing & opacity persistence (`FH-D08`) | Default `opacity: 0.38`, `blendMode: undefined` (`"normal"`), warm yellow `#fde047`, uniform stroke width (`18`); user-selectable blend mode (`normal`, `multiply`, `screen`) in presets. Persist explicit `opacity` whenever `opacity !== defaultOpacityOf(brush)` (so explicit `opacity: 1` and `opacity: 0` are always persisted on `highlighter`, whereas `0.38` may be omitted). | Forcing `mix-blend-mode: multiply` makes yellow highlights nearly invisible on dark canvases (`#15191b` / `#1f2427`). Persisting `opacity` relative to the brush's own default prevents an opaque (`1`) highlighter stroke from snapping back to `0.38` on commit or reload. |
| Universal non-`cad3d` Toolbar entry (`FH-D04`) | Render a keyboard-reachable `"Freehand"` menu trigger directly in `Toolbar`'s primary bar whenever `shapeEntriesEnabled() && workspace().id !== "cad3d"`, exposing Pen, Marker, Highlighter, Eraser, and Freehand write from `Select` in all 15 eligible workspaces (independent of `workspace.design`, `comprehensive()`, or preset-bar visibility). | Guarantees keyboard and pointer reachability from `Select` in ERD, PCB, BPMN, Breadboard, UML, Sequence, State, Flowchart, App, Web, General, Freehand, and All without leaving the current workspace, while excluding `cad3d`. |
| Conversion paint & reference preservation (`FH-D06`) | All conversion helpers return `FreehandActionResult<T>`, run atomic preflight before any mutation, use `convertElement` in place for 1-to-1 conversions (preserving element ID and attached connectors), reject mixed-paint or pressured sketches on `flattenSketchToPath` (`"incompatible-paint"`), reject standalone strokes with unsupported paint (`strokeGradient`, dash/dashArray, closed fills, non-round cap/join, enabled effects) on `convertFreehandToSketch` (`"incompatible-paint"`), and reject 1-to-N / N-to-1 conversions that would cascade-delete attached connectors (`"has-references"`). | Prevents silent paint loss in both directions (`flattenSketchToPath` and `convertFreehandToSketch`) and prevents silent cascade-deletion of `edge.generic` connectors. |
| Collaborative stroke identity, concurrent splits, and merged capacity (`FH-D07`) | Every newly created `SketchStroke` and replacement standalone `draw.freehand` uses a globally unique ULID (`newElementId()`). Partial cuts on a `draw.sketch` stroke update that stroke's `points` array **in place under its existing `id`** using optional `SketchPoint.break?: boolean`. Capacity limits (`MAX_SKETCH_STROKES = 512`, `MAX_SKETCH_POINTS = 20000`) are enforced as local authoring preflight caps, while persisted IR validation emits a `warning` (`"sketch.capacityExceeded"`, not an `error`) when exceeded after concurrent collaborative merges. | Works directly with existing `packages/collab/src/diff.ts` (`reconcileArray` by `id` + single atomic LWW `Y.Map.set("points", ...)`), with zero sync protocol or server changes: independent appends commute without losing ink, competing cuts on the same stroke converge cleanly via LWW with unique IDs and zero doubled ink, and boundary concurrent appends (e.g. 511 + 1 + 1 = 513 strokes or >20,000 points) converge identically, save, reload cleanly with a visible warning, and block further local appends until trimmed. |
| Sketch edit-mode exit & Escape precedence (`FH-D09`) | Switching explicitly to `Tool.Select` or any non-ink tool (`!isFreehandTool(nextTool)`, except temporary Space-held `Tool.Hand` pan) clears `activeSketchId(null)` and releases `FreehandInput`. `Escape` follows strict consumed precedence: (1) cancel in-flight stroke/eraser gesture and stay in sketch edit mode; (2) clear `activeSketchId(null)` and keep the sketch selected (consuming Escape without falling through to deselect); (3) normal `pressEscape` deselects. | Ensures pressing `V` immediately restores normal drag/move/resize inside a sketch and pressing `Escape` once cleanly exits ink entry without unexpectedly clearing selection. |
| Standalone partial-erase reference safety (`FH-D10`) | On partial erasure of a standalone `draw.freehand`: (1) if `1` run survives, commit **in place** via `updateSemantic`/`updateVisual` keeping the original `element.id` (no `deleteElement`); (2) if `>= 2` runs survive, preflight cascading referrers (`onReferenceDeleted === "cascade"`, e.g. `edge.generic`) and reject atomically (`rejected: "has-references"`) if any exist, otherwise keep original `element.id` on the first run and insert `K - 1` runs with globally unique ULIDs (`newElementId()`). Whole-stroke deletion (`"stroke"` mode or 0 survivors) retains standard `deleteElement` cascade semantics. | `edge.generic` uses `onReferenceDeleted: "cascade"` (`packages/ir/src/registry/generic.ts:213-214`). Updating single-run survivors in place preserves attached edges when trimming a connected stroke's end, and rejecting multi-run splits on connected strokes prevents silent edge cascade deletion. |
| Single group-level layer opacity for `draw.sketch` SVG export (`FH-D11`) | Wrap all `draw.sketch` SVG content (container background/border, `<defs>`-referenced pad `<rect>`, optional header label/divider, and clipped ink strokes `<g>`) in ONE sketch-scoped `<g opacity={element.visual.style?.opacity}>` (omitted when `undefined`), stripping `opacity` from container background/border and label attributes while preserving per-stroke `opacity` inside the group. | `elementGroup` (`packages/core/src/svg-export/document.ts:74-100`) applies rotation, `filter`, and `mix-blend-mode`, NOT `opacity`. A single sketch-scoped opacity wrapper matches `ShapeView.tsx:151` and `draw.freehand`'s pressure-outline wrapper (`svg-export/shapes.ts:153-160`), ensuring `visual.style.opacity: 0` hides the whole sketch and intermediate layer opacity never doubles on background/border. |
| `freehand` mode on dedicated pages (`bpmn`, `breadboard`, `pcb`) | `pageModeOf` honors `page.mode === "freehand"` on every page except `cad3d`; `selectWorkspacePage` stays on the current non-`cad3d` page instead of switching away. | Satisfies the requirement that any non-`cad3d` page can switch to `freehand` editing mode and reload while preserving dedicated-page isolation for `cad3d` and all other modes. |

## 4. Data model (`packages/ir`)

### 4.1 Page kinds and page modes (`packages/ir/src/types.ts`)

1. Append `"freehand"` to `PAGE_KINDS` (before `CAD_PAGE_KIND`).
2. Add `"freehand"` to `PAGE_MODES` (immediately after `"flow"`).
3. Add `freehand: "freehand"` to `KIND_PAGE_MODES` (NOT `DEDICATED_PAGE_MODES`).
4. Update `pageModeOf(page)`:
   ```ts
   export function pageModeOf(
     page: Pick<Page, "kind" | "mode">,
   ): PageMode | undefined {
     if (page.kind === CAD_PAGE_KIND) return "cad3d";
     if (page.mode === "freehand") return "freehand";
     return (
       DEDICATED_PAGE_MODES[page.kind] ??
       (page.mode === "cad3d" ? undefined : page.mode) ??
       KIND_PAGE_MODES[page.kind]
     );
   }
   ```
   Consequences:
   - A `freehand` page with no explicit `mode` opens in `"freehand"` mode and can also switch to any non-`cad3d` mode (`flow`, `flowchart`, `all`, etc.).
   - Any non-`cad3d` page (`freeform`, `erd`, `uml`, `sequence`, `state`, `flowchart`, `architecture`, `bpmn`, `breadboard`, `pcb`, `freehand`) can switch to `mode: "freehand"` and remembers it on save/reload.
   - A `cad3d` page always resolves to `"cad3d"` even if `mode: "freehand"` were manually written in JSONL.

### 4.2 Page content acceptance (`packages/ir/src/page-content.ts`)

`pageAcceptsElementType(kind, type)` already satisfies the required rule without special-casing:
- `draw.freehand` (`category: "annotation"`) and `draw.sketch` (`category: "node"`) are accepted on all 11 non-`cad3d` page kinds (`freeform`, `freehand`, `erd`, `uml`, `sequence`, `state`, `flowchart`, `architecture`, `bpmn`, `breadboard`, `pcb`).
- Both return `false` when `kind === "cad3d"`.
- `packages/ir/src/page-content.test.ts` adds explicit assertions for `draw.freehand` and `draw.sketch` across every entry in `PAGE_KINDS`.

### 4.3 Semantic types (`packages/ir/src/semantics/drawing.ts`, `packages/ir/src/semantics.ts`)

Additive constants and types:

```ts
export const FREEHAND_BRUSHES = ["pen", "marker", "highlighter"] as const;
export type FreehandBrush = (typeof FREEHAND_BRUSHES)[number];

export const SKETCH_PAD_STYLES = ["plain", "ruled", "grid", "dots"] as const;
export type SketchPadStyle = (typeof SKETCH_PAD_STYLES)[number];

export const MAX_SKETCH_STROKES = 512;
export const MAX_SKETCH_POINTS = 20000;
export const MIN_SKETCH_VIEWBOX = 1;
export const DEFAULT_SKETCH_VIEWBOX_WIDTH = 320;
export const DEFAULT_SKETCH_VIEWBOX_HEIGHT = 220;
export const MIN_SKETCH_STROKE_WIDTH = 0.1;
```

Extended `FreehandSemantic` (strictly additive; omitted fields preserve legacy semantics and rendering):

```ts
export interface FreehandSemantic {
  readonly points: readonly FreehandPoint[];
  readonly closed?: boolean;
  readonly brush?: FreehandBrush;
  readonly smoothing?: number;
  readonly streamline?: number;
}
```

New `SketchPoint`, `SketchStroke`, and `SketchSemantic`:

```ts
/** Point inside a `draw.sketch` stroke. `break: true` begins a disconnected subpath. */
export interface SketchPoint extends FreehandPoint {
  readonly break?: boolean;
}

export interface SketchStroke {
  readonly id: string;
  readonly points: readonly SketchPoint[];
  readonly closed?: boolean;
  readonly brush?: FreehandBrush;
  readonly color?: string;
  readonly width?: number;
  readonly opacity?: number;
  readonly blendMode?: BlendMode;
  readonly smoothing?: number;
  readonly streamline?: number;
}

export interface SketchSemantic {
  readonly label?: string;
  readonly viewBoxWidth?: number;
  readonly viewBoxHeight?: number;
  readonly padStyle?: SketchPadStyle;
  readonly strokes: readonly SketchStroke[];
}
```

Add `"draw.sketch": SketchSemantic` to `SemanticByType` in `packages/ir/src/semantics.ts` and re-export all new constants/types from `packages/ir/src/index.ts`.

### 4.4 Registry definitions and validation (`packages/ir/src/registry/drawing.ts`, `packages/ir/src/registry.ts`)

1. **`DRAW_FREEHAND` updates**:
   - `keyOrder.keys`: `["points", "closed", "brush", "smoothing", "streamline"]` (preserving `"points"` and `"closed"` first so existing fixtures serialize identically).
   - `validateSemantic`: add optional checks:
     - `brush`: `checkEnum(out, semantic["brush"], `${path}.brush`, FREEHAND_BRUSHES, { optional: true })`
     - `smoothing`: `checkNumber(out, semantic["smoothing"], `${path}.smoothing`, { optional: true, min: 0 })` plus `<= 1` (`value.max`)
     - `streamline`: `checkNumber(out, semantic["streamline"], `${path}.streamline`, { optional: true, min: 0 })` plus `<= 1` (`value.max`)
   - Extract a shared internal `validateFreehandPoint(out, point, at)` helper in `packages/ir/src/registry/drawing.ts` reused by `DRAW_FREEHAND`, `DRAW_PATH`, and `DRAW_SKETCH`.

2. **`DRAW_SKETCH` definition** (registered right after `DRAW_FREEHAND` in `packages/ir/src/registry.ts`):
   - `type`: `"draw.sketch"`
   - `category`: `"node"`
   - `onReferenceDeleted`: `"detach"`
   - `references`: `noReferences`
   - `keyOrder`:
     ```ts
     {
       keys: ["label", "viewBoxWidth", "viewBoxHeight", "padStyle", "strokes"],
       coordinates: ["viewBoxWidth", "viewBoxHeight"],
       children: {
         strokes: {
           keys: [
             "id",
             "points",
             "closed",
             "brush",
             "color",
             "width",
             "opacity",
             "blendMode",
             "smoothing",
             "streamline",
           ],
           children: {
             points: {
               keys: ["x", "y", "pressure", "controlIn", "controlOut", "break"],
               coordinates: ["x", "y"],
               children: {
                 controlIn: { keys: ["x", "y"], coordinates: ["x", "y"] },
                 controlOut: { keys: ["x", "y"], coordinates: ["x", "y"] },
               },
             },
           },
         },
       },
     }
     ```
   - `validateSemantic(semantic, path)`:
     - `label`: optional string (`allowEmpty: true`)
     - `viewBoxWidth`, `viewBoxHeight`: optional finite numbers with `min: MIN_SKETCH_VIEWBOX` (`>= 1`). Because `packages/io/src/jsonl/canonical.ts:46-61` rounds `coordinates` fields to `COORDINATE_PRECISION = 0.01`, every value `>= 1` rounds to a value `>= 1` and is guaranteed to pass validation on reload (for example `1.004 -> 1`, while `0.004` is rejected up front as `< 1`).
     - `padStyle`: optional enum in `SKETCH_PAD_STYLES`
     - `strokes`: required array; empty `strokes: []` is valid (blank sketchpad ready to draw into). If `strokes.length > MAX_SKETCH_STROKES`, emit `warning("sketch.capacityExceeded", `${path}.strokes`, ...)` (severity `"warning"`, NOT `"error"`, following the `DRAW_FREEHAND` precedent where authoring caps live in core gestures/actions so concurrent collaborative merges above the local authoring cap never block save/reload or lose ink).
     - Per stroke `strokes[i]`:
       - `id`: required non-empty string; must be unique within `strokes` (error `"sketch.strokeDuplicate"` on duplicate)
       - `points`: required non-empty array (`points.length >= 1`, error `"sketch.points"` if empty); each point validated via `validateFreehandPoint` plus `checkBoolean(out, point["break"], `${at}.break`, { optional: true })`; accumulate total point count across all strokes and emit `warning("sketch.capacityExceeded", `${path}.strokes`, ...)` if total exceeds `MAX_SKETCH_POINTS`.
       - `closed`: optional boolean
       - `brush`: optional enum in `FREEHAND_BRUSHES`
       - `color`: optional non-empty string
       - `width`: optional finite number with `min: MIN_SKETCH_STROKE_WIDTH` (`>= 0.1`)
       - `opacity`: optional finite number in `[0, 1]`
       - `blendMode`: optional enum in `BLEND_MODES`
       - `smoothing`, `streamline`: optional finite numbers in `[0, 1]`

### 4.5 Schema version, collab, and compatibility

- `SCHEMA_VERSION` remains `1`.
- Existing golden fixtures remain byte-for-byte unchanged.
- **Collaborative convergence and capacity contract (`FH-D07`)**:
  - `packages/collab` requires no wire-format or server changes: `packages/collab/src/diff.ts` already reconciles `strokes` by unique `SketchStroke.id` (`newElementId()`) and writes `points` as a single atomic LWW `Y.Map` field.
  - Independent appends commute and preserve all unique ULIDs.
  - Competing partial erases on the same stroke update `points` in place under the existing `SketchStroke.id` using `SketchPoint.break` and therefore converge cleanly via Yjs LWW to one valid cut with unique IDs and zero doubled ink.
  - **Boundary concurrent appends (e.g. 511 + 1 + 1 = 513 strokes, or 19,995 + 10 + 10 = 20,015 points)**:
    - Local authoring preflight (`appendSketchStroke`, `convertFreehandToSketch`, partial eraser splits) enforces `MAX_SKETCH_STROKES = 512` and `MAX_SKETCH_POINTS = 20000` before mutating.
    - When two peers independently pass local preflight and Yjs merges both insertions into 513 strokes (or >20,000 points), **neither peer silently drops ink**: both peers converge to the identical merged stroke list with unique IDs.
    - `DRAW_SKETCH.validateSemantic` reports `warning("sketch.capacityExceeded", ...)` (not an `error`), so `serializeDocument` (`assertValidDocument`) and `parseDocument` / `parseDocumentResult` succeed cleanly on save and reload!
    - Overflow UX: `shapeAuthoringWarnings` and `SketchSection` display the capacity warning (`"Exceeds recommended limit (512 strokes / 20,000 points); erase strokes or start a new box"`), local appends/packs reject further additions with `"capacity-exceeded"` until trimmed, while whole-stroke erasing, moving, resizing, rotating, exporting, saving, and reloading continue working normally.
    - Verified by a two-client Yjs regression in `packages/collab/src/diff.test.ts` covering ordinary appends, competing same-stroke cuts, boundary stroke-cap appends (511+1+1 -> 513), boundary point-cap appends (>20,000), save/reload roundtrip, and post-merge local preflight rejection.
- `packages/io/src/__fixtures__/freehand.jsonl` is added and appended to `GOLDEN` in `packages/io/src/jsonl/golden.test.ts`; it contains one `freehand` page with an upgraded `draw.freehand` (highlighter) and a multi-stroke `draw.sketch` (pen + highlighter strokes, ruled pad, label, explicit `viewBoxWidth`/`viewBoxHeight`).

## 5. Core geometry, editing, and export (`packages/core`)

All core code is pure TypeScript with no DOM/Node APIs and strictly `noUncheckedIndexedAccess`-safe. Every per-point and per-stroke hot path is O(N) linear so the embedded native CLI interpreter stays fast.

### 5.1 Brush presets and theme ink palette (`packages/core/src/freehand/presets.ts`)

```ts
export interface FreehandBrushPreset {
  readonly brush: FreehandBrush;
  readonly width: number;
  readonly opacity: number;
  readonly blendMode?: BlendMode;
  readonly smoothing: number;
  readonly streamline: number;
  /** Omitted color means theme-adaptive ink for the active canvas mode. */
  readonly defaultColor?: string;
}

export interface FreehandCanvasTheme {
  readonly ink: string;
  readonly surface: string;
  readonly line: string;
  readonly muted: string;
}
```

Canvas-mode theme palette (mirroring `.nodetto-canvas` and `.nodetto-canvas.nodetto-canvas-dark` in `apps/desktop/src/styles/canvas.css:8-46` and `CAPTURE_THEMES` in `packages/core/src/capture/theme.ts`):
- `light`: `{ ink: "#1d2a2e", surface: "#fffdf8", line: "#d8d2c3", muted: "#596366" }`
- `dark`: `{ ink: "#f8fafc", surface: "#1f2427", line: "#3a4245", muted: "#a3adb1" }`

Brush defaults:
- `pen`: `{ brush: "pen", width: 2, opacity: 1, smoothing: 0.4, streamline: 0.35 }` (`defaultColor: undefined` -> canvas-mode theme ink)
- `marker`: `{ brush: "marker", width: 6, opacity: 1, smoothing: 0.45, streamline: 0.4 }` (`defaultColor: undefined` -> canvas-mode theme ink)
- `highlighter`: `{ brush: "highlighter", width: 18, opacity: 0.38, smoothing: 0.5, streamline: 0.45, defaultColor: "#fde047" }`

Curated color swatches (visible in both light and dark themes, plus an explicit `"Theme ink"` entry with `value: undefined`):
- Theme ink (`undefined`), Slate (`#1d2a2e`), Red (`#dc2626`), Orange (`#ea580c`), Amber/Yellow (`#fde047`), Green (`#16a34a`), Blue (`#2563eb`), Purple (`#9333ea`).

Pressure radius helpers (`packages/core/src/pressure-stroke.ts` and `presets.ts`):
- `pen` (or omitted): existing `pressureStrokeOutline` radius formula `strokeWidth * (0.2 + 1.6 * clamp01(pressure)) / 2` when any point has `pressure !== undefined` and not dashed.
- `marker`: gentle pressure modulation via optional `pressureRange` parameter on `pressureStrokeOutline` (`minFactor = 0.82, maxFactor = 1.18`, so `radius = strokeWidth * (0.82 + 0.36 * clamp01(pressure)) / 2`).
- `highlighter`: uniform stroke path (no variable pressure taper), default opacity `0.38` when explicit opacity is omitted.
- Export `effectiveInkRadius(brush, strokeWidth, pressure, hasPressure, dashed)` and a shared pure geometry helper `pressureStrokeGeometry(points, closed, strokeWidth, pressureRange?, tolerance?)` in `packages/core/src/pressure-stroke.ts` returning `{ samples: readonly (PressureStrokeSample & { readonly pressure: number })[], left: readonly Vec[], right: readonly Vec[], closed: boolean }` (using the exact same flattened samples, smoothed interior/closed radii `(before + 2*r + after) / 4`, and adjacent-sample `normalAt(i)` vectors). Have `pressureStrokeOutline(...)` build its SVG `path` and `bounds` directly from `pressureStrokeGeometry(...)` so rendering and eraser hit/cut coverage share the exact same outline geometry (`FH-D02`).

### 5.2 Strictly linear smoothing and simplification (`packages/core/src/freehand/smooth.ts`)

Used once at stroke commit (never on render or export). Every pass is strictly O(N) linear with zero range re-scans:

1. `decimatePoints(points, minDistance)`: single O(N) pass dropping interior points closer than `minDistance` to the previous kept point, always preserving exact first and last points and `pressure`.
2. `streamlinePoints(points, streamline)`: single O(N) exponential moving average (`alpha = 1 - clamp01(streamline) * 0.75`) preserving exact start and end coordinates and smoothing `pressure` when present.
3. `simplifyPoints(points, tolerance, stats?)`: **single-pass perpendicular-strip linear simplifier** (Reumann-Witkam corridor pass — replaces Douglas-Peucker completely so even adversarial zigzag inputs like `x = 10*i, y = (-1)^i * (N - i)` perform at most `N` candidate distance checks):
   - Anchor starts at `anchor = 0`, emitting `points[0]`.
   - Maintain the corridor ray from `points[anchor]` through `points[anchor + 1]` and advance a single monotonic cursor `j = anchor + 2 .. N - 1`:
     - Test perpendicular distance from `points[j]` to the anchor ray AND verify forward projection along the ray is monotonic (direction does not reverse).
     - Each `points[j]` is tested **at most once**. When `perpDist > tolerance` or direction reverses, emit `points[j - 1]`, set `anchor = j - 1`, and advance monotonically.
   - Always emit exact `points[N - 1]`, preserving `pressure` on every kept point.
   - Optional `stats?: { candidateChecks: number }` counter lets unit tests assert the load-independent linear bound `candidateChecks <= points.length` directly.
4. `fitSmoothBeziers(points, smoothing)`: when `smoothing > 0` and `points.length >= 3`, single O(N) pass computing Catmull-Rom cubic Bézier handles `controlIn`/`controlOut` clamped to `<= 1/3` of adjacent segment lengths so sharp turns never overshoot or self-loop.
5. `processFreehandInput(rawPoints, { smoothing, streamline, minDistance })`: composes steps 1-4 (`tolerance = 0.4 + clamp01(smoothing) * 1.4`). If `rawPoints.length <= 2` or both `smoothing === 0` and `streamline === 0`, returns decimated points without cubic handles.

### 5.3 Multi-stroke shape util, immutable viewBox, and bounded pad geometry (`packages/core/src/shapes/sketch.ts`)

- Constants: `DEFAULT_SKETCH_WIDTH = 320`, `DEFAULT_SKETCH_HEIGHT = 220`, `SKETCH_HEADER_HEIGHT = 24` (only rendered when `semantic.label` is non-empty), `SKETCH_PAD_STEP = 24`.
- **Immutable coordinate basis (`sketchViewBox(element)`)**:
  - Returns `{ width: Math.max(MIN_SKETCH_VIEWBOX, semantic.viewBoxWidth ?? DEFAULT_SKETCH_VIEWBOX_WIDTH), height: Math.max(MIN_SKETCH_VIEWBOX, semantic.viewBoxHeight ?? DEFAULT_SKETCH_VIEWBOX_HEIGHT) }`.
  - **NEVER reads `element.visual.width` or `element.visual.height`** as a fallback! Thus omitted viewBox dimensions use the immutable constant `(320, 220)` basis across JSONL load, CLI `add`/`draw`, ink input, resize, undo, and reload — resizing a `320x220` omitted-viewBox sketch to `640x440` scales point `(160, 110)` cleanly to `(320, 220)` and restores `(160, 110)` on undo.
- **Coordinate mapping helpers**:
  - `sketchPageToLocal(element, box, pagePoint)`: un-rotates `pagePoint` around `boxCenter(box)` by `-(element.visual.rotation ?? 0)`, translates by `(-box.x, -box.y)`, then scales by `(viewBox.width / box.width, viewBox.height / box.height)`.
  - `sketchLocalToPage(element, box, localPoint)`: exact inverse (scales by `(box.width / viewBox.width, box.height / viewBox.height)`, translates by `(+box.x, +box.y)`, rotates by `+(element.visual.rotation ?? 0)`).
- **Subpath splitting helper (`strokePointRuns(points)`)**:
  - Single O(N) pass splitting `SketchPoint[]` into contiguous `FreehandPoint[][]` runs wherever `index > 0 && point.break === true`.
- **`sketchGeometry(element, box)`** (WeakMap-cached on `semantic.strokes` + `(box.width, box.height, viewBoxWidth, viewBoxHeight)`):
  - Scales every stroke's points and optional `controlIn`/`controlOut` from `viewBox` into local unrotated rendered coordinates `[0..box.width] x [0..box.height]`.
  - Computes effective `renderedWidth = Math.max(0.5, (stroke.width ?? preset.width) * Math.sqrt(scaleX * scaleY))`.
  - For each subpath run in `strokePointRuns(mappedPoints)`: computes `path = strokePath(run, runClosed)` (where `runClosed = stroke.closed === true && runs.length === 1`) and optional `pressureOutline` using `pressureStrokeOutline` per brush rule (section 5.1).
  - **Bounded O(1) pad representation**: NO per-line or per-dot enumeration! `sketchPadPatternSpec(padStyle)` returns a constant-size descriptor for a `24 x 24` SVG `<pattern>` tile (`"plain"` -> `null`, `"ruled"` -> 1 horizontal line at `y = 23.5`, `"grid"` -> 1 path `"M24 0 H0 V24"`, `"dots"` -> 1 circle at `(12, 12, r = 1.2)`). Work and SVG output are strictly **O(1)** even for a `1e9 x 1e9` box.
- **`sketchShapeUtil: ShapeUtil`**:
  - `type: "draw.sketch"`
  - `canResize: true`
  - `getBounds(element)`: `{ x: visual.x ?? 0, y: visual.y ?? 0, width: Math.max(24, visual.width ?? DEFAULT_SKETCH_WIDTH), height: Math.max(24, visual.height ?? DEFAULT_SKETCH_HEIGHT) }`
  - `hitTest(element, point, context)`: rounded-rect / box containment (the entire bounded box is selectable, movable, and connectable even when empty or transparent).
  - `resize(_element, box)`: returns `{ visual: { ...box } }` (non-destructive proportional scaling against the immutable `sketchViewBox` basis).
  - `defaultSemantic()`: `{ strokes: [], viewBoxWidth: 320, viewBoxHeight: 220, padStyle: "plain" }`.
  - `defaultVisual()`: `{ x: 0, y: 0, width: 320, height: 220, style: { cornerRadius: 8 } }` (omits literal fill/stroke so canvas-mode defaults apply automatically).
- Registration & integration:
  - Register `sketchShapeUtil` in `packages/core/src/shapes/index.ts`.
  - Add `"draw.sketch"` to `ROTATABLE_LEAF_TYPES` in `packages/core/src/rotation.ts`.
  - Add `"draw.sketch": "label"` in `editableFieldOf` (`packages/core/src/editor/style-text.ts`) so CLI `--label` and title editing work consistently.
  - Connector boundaries (`packages/core/src/shapes/outline.ts` and `packages/core/src/shapes/connector/boundary.ts`) automatically use `roundedRectPolygon` when `cornerRadius`/`cornerRadii` is set and `rectBoundaryIntersection` otherwise, with full rotation support.
  - Exclude `"draw.sketch"` from `text-layout-lint` body-overlap warnings when it has no `label`.

### 5.4 Rendered-metric eraser hit-testing, pressure-preserving splits, and atomic capacity policy (`packages/core/src/freehand/eraser.ts`)

```ts
export type EraserMode = "stroke" | "partial";

export interface EraserStrokeSegment {
  readonly from: Vec;
  readonly to: Vec;
  readonly radius: number;
}

export interface ErasePlanResult {
  readonly commands: readonly Command[];
  readonly erasedCount: number;
  readonly rejected?: "capacity" | "has-references";
  readonly message?: string;
}
```

Algorithm (linear O(N) per stroke, pure TypeScript):
1. **Shared rendered ink metric (fixes anisotropic scaling and rotated standalone ink)**:
   - NEVER transform the eraser radius into unscaled viewBox or source coordinates.
   - Perform ALL hit-testing and splitting in the element's **unrotated box-rendered space** `[0..box.width] x [0..box.height]` (which is isometric to page space — pure translation + `-rotation`, so the eraser disk stays an exact circle of radius `eraser.radius` in both X and Y!).
   - Transform `(eraser.from, eraser.to)` into box-rendered space:
     `localFrom = rotatePoint(from, boxCenter(box), -rotation) - (box.x, box.y)`
     `localTo   = rotatePoint(to,   boxCenter(box), -rotation) - (box.x, box.y)`
   - Read the stroke's mapped rendered points in `[0..box.width] x [0..box.height]` directly from `freehandGeometry(element)` (for `draw.freehand`) or `sketchGeometry(element, box)` (for `draw.sketch`).
2. **AABB early reject**:
   - Compute each candidate stroke's conservative painted-ink AABB expanded by `eraser.radius + maxInkRadius` before early rejection, where `maxInkRadius` covers the widest rendered extent from the centerline: `renderedWidth * 0.9` for pressured legacy/omitted or `pen`, `renderedWidth * 0.59` for pressured `marker`, `renderedWidth * 0.5 * Math.SQRT2` (`r * sqrt(2)`, or tighter bounds that include the rendered square-cap corners) for uniform solid or dashed strokes with `style?.strokeCap === "square"` so oblique square-cap corners are never culled, and `renderedWidth * 0.5` for uniform `"round"`/`"butt"`/highlighter strokes. Skip immediately if disjoint from the eraser segment's AABB.
3. **Renderer-equivalent flattening & outline preparation (`FH-D02`)**:
   - Only for AABB-overlapping candidates:
     - **Variable-width pressure strokes** (matching `freehandGeometry` at `packages/core/src/shapes/freehand.ts:95-106` and `sketchGeometry`: `brush !== "highlighter" && hasPressure && !dashed`, covering omitted/legacy `brush === undefined`, `"pen"`, and `"marker"` with `pressureRangeForBrush(brush)`): compute `geometry = pressureStrokeGeometry(run, closed, renderedWidth, pressureRange, 0.5)` from `packages/core/src/pressure-stroke.ts`, yielding the **exact** rendered `samples` (with linearly interpolated `pressure` and smoothed `radius`), `left[i]`, and `right[i]` outline vertices used by `pressureStrokeOutline`.
     - **Uniform / dashed / highlighter strokes**: flatten cubic Bézier segments with a pressure-preserving de Casteljau flattener (`flattenStrokeWithPressure`, `tolerance = 0.5`) returning `Array<FreehandPoint>` (preserving `pressure` when present, `undefined` when absent), with constant rendered half-width `r = renderedWidth / 2`.
4. **Renderer-equivalent segment coverage test (`FH-D02`, strictly O(N) per stroke)**:
   - Let `E = seg(localFrom, localTo)` and `R = eraser.radius`.
   - **One-point strokes** (`samples.length === 1`, effective cap `cap = style?.strokeCap ?? "round"`): for `cap === "butt"` on an open uniform stroke, zero-length butt ink is empty -> MISS; for `cap === "square"`, test distance from `E` to the `[x - r_0, x + r_0] x [y - r_0, y + r_0]` square `<= R`; otherwise (`cap === "round"`, default, or pressured dot), hit iff `pointToSegDist(samples[0], E) <= R + r_0`. On hit, removed (0 surviving runs) in both modes; on miss, left untouched.
   - **Uniform solid / highlighter segments** (`resolvedStrokeDashArray(style).length === 0`, constant half-width `r = renderedWidth / 2`, effective rendered cap `cap = style?.strokeCap ?? "round"`):
     - **Closed strokes or `cap === "round"` (default fast path)**: exact rendered ink is the uniform capsule around `A = samples[i] -> B = samples[j]` of radius `r`; covered parameter interval `[t_lo, t_hi] <= [0, 1]` is the exact closed-form quadratic solution of `dist(E, A + t(B - A)) <= r + R` (non-empty iff `segToSegDist(E, seg(A, B)) <= r + R`).
     - **Open strokes with `cap === "butt"` or `cap === "square"`**: at open endpoints (`i === 0` near `A`, `i === samples.length - 2` near `B`), rendered ink is bounded by the effective rendered cap (`butt`: oriented strip `|perp| <= r` clipped flush to `[0, L]` with zero axial overhang past the open end; `square`: oriented strip extended axially by `r` past the open end), while interior polyline joints (`i > 0` at `t = 0`, `i < samples.length - 2` at `t = 1`) retain capsule coverage around the joint. Reuse the O(1) cap-aware oriented-strip interval solver so BOTH `"stroke"` and `"partial"` modes reject empty-space passes past a butt cap (e.g. open unpressured undashed `(0,0)->(100,0), w = 4, strokeCap: "butt"`, stationary eraser `(-2, 0), R = 1` is distance `2 > 1` from painted `x >= 0` -> MISS with 0 commands and unchanged undo history in both modes, whereas the matching `"round"`-cap control hits in both modes).
   - **Dashed uniform segments** (`pattern = resolvedStrokeDashArray(style)` from `packages/core/src/stroke-dash.ts` is non-empty; constant half-width `r = renderedWidth / 2`, `cap = style?.strokeCap ?? "round"`, `offset = style?.strokeDashOffset ?? 0`, `MAX_DASH_ENUM_CYCLES = 64`):
     - Track cumulative arc length `s_0` in a single O(N) pass across the flattened polyline (`s_1 = s_0 + L`, where `L = ||B - A||`). Let `cycle = sum(pattern)` and normalize `phaseOffset = ((offset % cycle) + cycle) % cycle`. If `cycle <= 0` or every even-indexed (painted) dash entry in `pattern` is `<= 0`, no ink is painted -> MISS.
     - First compute the **cap-specific continuous axial hit window** `[t_lo, t_hi] <= [0, 1]` on `A -> B` in O(1):
       - `cap === "round"`: exact quadratic solution of `dist(E, A + t(B - A)) <= r + R`.
       - `cap === "butt"`: exact axial span on `A -> B` where the oriented strip `|perp| <= r` comes within `R` of `E` (axial half-width `dx = |perp| <= r ? R : sqrt(max(0, R^2 - (|perp| - r)^2))`, e.g. `[3, 7]` for `(5, 0), R = 2, r = 2` and `[50, 50]` for tangent `(50, 3), R = 1, r = 2`).
       - `cap === "square"`: oriented strip extended axially by `r` on each end.
       - If `[t_lo, t_hi]` is empty -> immediate O(1) MISS (`0` dash checks).
     - Let `[s_lo, s_hi] = [s_0 + t_lo * L, s_0 + t_hi * L]` and define the **actual enumeration window** `[enumLo, enumHi]` BEFORE checking the cycle cap:
       - For `cap === "round"` and `cap === "butt"`: `[enumLo, enumHi] = [s_lo, s_hi]` (by the triangle inequality, no painted dash outside `[s_lo, s_hi]` can touch `(E, R)` — zero `r + R` expansion needed!).
       - For `cap === "square"`: `[enumLo, enumHi] = [Math.max(s_0, s_lo - r), Math.min(s_1, s_hi + r)]`.
     - Compute `enumCycles = (enumHi - enumLo) / cycle` on the **actual** `[enumLo, enumHi]` window, enforcing a strict per-segment bound of at most `(MAX_DASH_ENUM_CYCLES + 2) * (pattern.length / 2)` dash candidate checks (exposed via optional `stats?: { dashChecks: number }` for load-independent tests):
       - **Subcase A (`(s_hi - s_lo) >= cycle`)**: `[s_lo, s_hi]` itself spans at least one complete cycle, so painted ink is mathematically guaranteed inside `[s_lo, s_hi]`. If `enumCycles <= MAX_DASH_ENUM_CYCLES`, enumerate `[enumLo, enumHi]` and take each hit dash's **exact eraser intersection** `[max(t_lo, u_a), min(t_hi, u_b)]` (joining contiguous erased spans inside `[t_lo, t_hi]`, leaving untouched dashes outside `[t_lo, t_hi]` intact); if `enumCycles > MAX_DASH_ENUM_CYCLES` (sub-pixel dense dashing), emit `[t_lo, t_hi]` directly in O(1) with `<= 1` check!
       - **Subcase B (`(s_hi - s_lo) < cycle`)**:
         - If `enumCycles <= MAX_DASH_ENUM_CYCLES` (always true for `round` and `butt`, where `enumCycles < 1` -> at most 2 cycles checked!): compute `kStart = Math.floor((enumLo + phaseOffset) / cycle)` through `kEnd = Math.floor((enumHi + phaseOffset) / cycle)` via modular arithmetic (ZERO walking from `s = 0`). For each painted dash `[d_a, d_b]` clipped to `[s_0, s_1]`, test exact hit against that rendered dash (respecting `cap`) and when hit, record ONLY the **eraser's intersection with that painted dash** (`[max(t_lo, u_a), min(t_hi, u_b)]`, or for a cap-only touch past `u_a`/`u_b` trim only the cap-overlapping end of `[u_a, u_b]`) — NEVER cutting the whole untouched dash!
         - If `enumCycles > MAX_DASH_ENUM_CYCLES` (only possible for `square` cap on ultra-dense tangent patterns like `[0.000001, 0.000001]`): test ONLY the 3 cycles nearest `(s_lo + s_hi) / 2` (`k_mid - 1 .. k_mid + 1`, at most `3 * (pattern.length / 2)` checks) in O(1); if no hit is established within those nearest cycles, preserve the stroke untouched!
     - Both `"stroke"` and `"partial"` modes use this exact bounded painted-dash coverage:
       - Butt-capped legacy `draw.freehand` `(0,0) -> (100,0)`, `width = 4`, `strokeDashArray: [10, 30]`: eraser at `(25, 0), R = 2` (in the `[10, 40]` gap) misses in both modes leaving document & undo history unchanged; eraser at `(5, 0), R = 2` intersects painted dash `[0, 10]` on ONLY `[3, 7]` (`[0.03, 0.07]`), leaving `[0, 3]` and `[7, 100]` with phase-preserved `strokeDashOffset` (`0` and `7`, keeping `[7, 10]`, `[40, 50]`, `[80, 90]` identical!).
       - Dense tangent pattern `strokeDashArray: [0.000001, 0.000001]`, `width = 4`, stationary eraser at `(50, 3), R = 1`: `enumCycles = 0` for `round`/`butt` (`<= 2` checks) and nearest-3-cycles check for `square` (`<= 6` checks) — strictly bounded in all cap modes!
   - **Variable-width pressure strokes** (matching `freehandGeometry`/`sketchGeometry` rendered dispatch: `brush !== "highlighter" && hasPressure && !dashed`, covering omitted/legacy `brush === undefined`, `"pen"`, and `"marker"` with `pressureRangeForBrush(brush)`, using shared `pressureStrokeGeometry` with `samples`, `left`, `right`, `closed`):
     - Define the **exact rendered outline boundary `∂O`** matching `pressureStrokeOutline` (`packages/core/src/pressure-stroke.ts:189-191`) and `fill-rule="evenodd"` (`packages/core/src/svg-export/shapes.ts:144`):
       - **Closed strokes**: two closed polygons `P_left = [left[0..n-1]]` and `P_right = [right[n-1..0]]` (no end caps); outline edges are `L_i = seg(left[i], left[j])` and `R_i = seg(right[i], right[j])` for `i = 0 .. n - 1, j = (i + 1) % n`.
       - **Open strokes**: closed outline polygon `P_open = [left[0..n-1], right[n-1..0]]` plus ONLY the two **actual rendered exterior semicircular end caps** (NEVER full endpoint disks!):
         - `H_start = { Q : ||Q - samples[0]|| <= r_0 && (Q - samples[0]) . u_start >= 0 }` (`u_start = unit(samples[0] - samples[1])`), with exterior semicircular boundary arc `arc_start`;
         - `H_end = { Q : ||Q - samples[n-1]|| <= r_{n-1} && (Q - samples[n-1]) . u_end >= 0 }` (`u_end = unit(samples[n-1] - samples[n-2])`), with exterior semicircular boundary arc `arc_end`.
         - Exact O(1) distance from `E` to exterior semicircular arc `arc(O, r, u, left_end, right_end)`: clip `E` to the exterior half-plane `(X - O) . u >= 0` yielding `E_ext` (possibly empty); then `dist(E, arc) = min(pointToSegDist(left_end, E), pointToSegDist(right_end, E), E_ext ? Math.max(0, pointToSegDist(O, E_ext) - r) : Infinity)`. (Interior half-plane points never false-hit the missing interior semicircle or phantom interior diameter!)
     - **Even-odd painted-region gate (strictly O(N) total per AABB-overlapping stroke)**:
       - Define `isInPaintedOutline(P)`:
         - For closed strokes: `evenOddRayCast(P, P_left) !== evenOddRayCast(P, P_right)` (exact `fill-rule="evenodd"` parity of the compound path in one O(N) pass!).
         - For open strokes: `evenOddRayCast(P, P_open) !== inHalfDisk(P, H_start) !== inHalfDisk(P, H_end)` (exact `fill-rule="evenodd"` parity replacing the straight end diameters of `P_open` with the exterior semicircular arcs `H_start`/`H_end` in one O(N) pass!).
       - Compute `paintedFrom = isInPaintedOutline(localFrom)` and `paintedTo = isInPaintedOutline(localTo)` (2 O(N) passes total).
       - In one O(N) pass over the rendered outline edges (`L_i`, `R_i`, plus `arc_start` at `i === 0` and `arc_end` at `i === n - 2` on open strokes), record whether any boundary edge comes within `R` of `E` (`hitsBoundary`), tracking the closest hit boundary point `closest*` and its unit normal `n*`; if `hitsBoundary`, verify it is not a self-canceling duplicate edge via `isInPaintedOutline(closest* + eps * n*) || isInPaintedOutline(closest* - eps * n*)` (at most 2 O(N) passes total -> strictly O(N) overall!).
       - **If `!paintedFrom && !paintedTo && !hitsPaintedBoundary`**: the eraser lies entirely in an unpainted region (exterior OR canceled `fill-rule="evenodd"` hole!). Return **MISS (0 commands)** identically in BOTH `"stroke"` and `"partial"` modes — leaving the document and undo history completely unchanged!
     - **Per-segment coverage interval `[t_lo, t_hi] <= [0, 1]`** (only reached when the stroke-level painted gate passed; O(1) per segment `i -> j`):
       - Each ribbon segment `i -> j` has quad `Q_i = (left[i], left[j], right[j], right[i])` (triangulated into `(left[i], left[j], right[j])` and `(left[i], right[j], right[i])` for O(1) point-in-quad tests) with cross-section slices `S_i(t) = seg(L_i(t), R_i(t))`.
       - Segment `i -> j` is **painted-hit** iff `(paintedFrom && localFrom in Q_i) || (paintedTo && localTo in Q_i) || (segToSegDist(E, L_i) <= R) || (segToSegDist(E, R_i) <= R) || (open && i === 0 && dist(E, arc_start) <= R) || (open && i === n - 2 && dist(E, arc_end) <= R) || (paintedFrom && paintedTo && (segIntersectsSeg(E, S_i(0)) || segIntersectsSeg(E, S_i(1))))`.
       - When painted-hit, compute `[t_lo, t_hi] <= [0, 1]` in O(1) from the hull of:
         1. Closed-form quadratic intersections of capsule `(E, R)` with rendered outline edges `L_i(t)` and `R_i(t)` (`dist(E, edge(t)) <= R`),
         2. Start cross-section `S_i(0)` (when `Q_i` is painted-hit and `segToSegDist(E, S_i(0)) <= R`) or `arc_start` (when `open && i === 0 && dist(E, arc_start) <= R`) -> includes `t = 0`,
         3. End cross-section `S_i(1)` (when `Q_i` is painted-hit and `segToSegDist(E, S_i(1)) <= R`) or `arc_end` (when `open && i === n - 2 && dist(E, arc_end) <= R`) -> includes `t = 1`,
         4. Painted endpoints `localFrom`/`localTo` inside `Q_i` (or `E` crossing `L_i`/`R_i`): exact bilinear slice parameter `t in [0, 1]` solving `(P - L_i(t)) x (R_i(t) - L_i(t)) = 0`, expanded by `R / Math.max(1e-6, ||samples[j] - samples[i]||)` clamped to `[0, 1]`.
   - Both `"stroke"` and `"partial"` modes use this **exact same** coverage contract across all concrete regressions:
     - Two-point tapered stroke `(0,0,p=0) -> (10,0,p=1)`, `width = 10` (`r_0 = 1, r_1 = 9`), tested for BOTH `brush: "pen"` AND brushless legacy `draw.freehand` (`brush === undefined`, no dash): stationary eraser `(5, 6.1), R = 1` (0.859 units from upper edge `(0,1)-(10,9)`) hits in both modes and cuts cleanly around `[0.514, 0.594]`; stationary eraser `(5, 6.4), R = 1` (1.093 units from `(0,1)-(10,9)` and outside exterior arc `arc_end` at distance `5.636`) misses in both modes and leaves the stroke untouched!
     - Cap-aware open solid stroke `(0,0) -> (100,0)`, `width = 4`, unpressured, undashed: with `strokeCap: "butt"`, stationary eraser `(-2, 0), R = 1` (distance `2 > 1` from painted `x >= 0`) misses with 0 commands and unchanged undo history in both `"stroke"` and `"partial"` modes; with `strokeCap: "round"` (positive control), the exact same probe hits in both modes.
     - Oblique square-cap open solid stroke `(0,0) -> (100,100)`, `width = 4`, unpressured, undashed, `strokeCap: "square"`: stationary eraser `(0, -2.6), R = 0.1` lies inside the oblique square cap (`axial ≈ -1.838`, `normal ≈ -1.838` within `[-2, 2]`) and must NOT be early-rejected by the AABB (`r * sqrt(2) + R ≈ 2.928 > 2.6`); `planEraseSegment` hits in both `"stroke"` and `"partial"` modes.
     - Interior-joint 3-point pen `(0,0,p=0) -> (20,0,p=1) -> (20,20,p=0)`, `width = 10`: smoothed interior radius `(1 + 2*9 + 1)/4 = 5` and mitered adjacent-sample normal from `(20,20) - (0,0)` match `pressureStrokeOutline` 1:1 (miss outside the smoothed mitered corner at `(20, -7), R = 1` stays untouched while a hit on the smoothed mitered edge hits in both modes).
     - Closed self-intersecting figure-8 pressure stroke `(0,0), (100,100), (0,100), (100,0)`, `pressure = 0.5`, `width = 20`: stationary eraser `(50, 50), R = 1` inside the canceled `fill-rule="evenodd"` hole (`isInPaintedOutline = false`, nearest outline edge `7.071 > 1`) misses in both modes leaving the document and undo history unchanged, while adjacent painted witnesses `(25, 25), R = 1` (painted arm) and `(60, 50), R = 1` (painted wall next to hole) hit and erase cleanly in both modes!
   - **Untouched misses**: if a stroke (or subpath) has no hit segments, it is NEVER flattened, rewritten, or re-serialized — original points, Bézier handles, pressure, and `id` stay untouched.
5. **Mode `"stroke"` (default)**:
   - On standalone `draw.freehand`: emit `{ type: "deleteElement", id }` (intentional whole-stroke deletion keeps standard cascade semantics for dangling connectors).
   - On `draw.sketch`: remove each hit subpath run from `stroke.points` (clearing any leading `break` on the new first point). If 0 subpaths remain on `stroke`, remove `stroke` from `semantic.strokes`; otherwise keep `stroke.id` and update `stroke.points` in place (clearing `closed` if opened).
6. **Mode `"partial"` (pressure-preserving segment split, dash-phase preservation `FH-D02`, & reference safety `FH-D10`)**:
   - `splitRunByEraser(run, closed, localFrom, localTo, eraserRadius, strokeStyle, stats?)`:
     - Uses the exact flattened samples and coverage interval `[t_lo, t_hi]` from steps 3-4 on every segment, interpolates `(x, y)` AND `pressure` linearly at exact boundary parameters `t_lo` and `t_hi`, records each surviving run's starting cumulative rendered arc length `s_start` along the parent polyline, and collects contiguous surviving runs with `>= 2` points.
     - **Closed strokes cut once**: for non-dashed strokes (or dashed strokes with `totalLength % cycle <= 1e-6`), wraps seamlessly from exit to entry into one `closed: false` run starting at `s_start = s_exit`. For **closed dashed strokes** with `totalLength % cycle > 1e-6` (where wrapping across `s = 0` would rephase the wrapped tail), preserves exact dash phase by emitting the two non-wrapping open runs `[0, s_entry]` (`s_start = 0`) and `[s_exit, totalLength]` (`s_start = s_exit`), subject to the `FH-D10` reference preflight below (atomic `rejected: "has-references"` if connected to a cascading referrer). Cut `k >= 2` times splits into `k` open runs.
   - **Mapping surviving geometry back to storage**:
     - On `draw.sketch`: map each surviving rendered point back to viewBox storage via `(x * viewBox.width / box.width, y * viewBox.height / box.height)` (preserving interpolated `pressure`). Join surviving runs into `stroke.points` with `break: true` on the first point of each run after the first, **keeping the exact existing `stroke.id`** (or dropping `stroke` if 0 runs survive). Stroke count never increases!
     - On standalone `draw.freehand` (`FH-D02` dash phase + `FH-D10` reference safety):
       - **Per-survivor dash-phase helper**: when `pattern = resolvedStrokeDashArray(element.visual.style)` is non-empty (`cycle = sum(pattern) > 0`, `oldOffset = element.visual.style?.strokeDashOffset ?? 0`), compute each surviving run's phase-preserved style as `{ ...element.visual.style, strokeDashOffset: ((oldOffset + run.s_start) % cycle + cycle) % cycle }` (since rendered `geometry.path` coordinates in `newBox` match box-rendered SVG user-space arc length 1:1, every untouched downstream dash remains at its exact original coordinates!).
       - **`0` surviving runs**: emit `{ type: "deleteElement", id }` (intentional full erasure retains standard cascade semantics).
       - **`1` surviving run** (e.g. trimming one end or opening a closed stroke once): compute `subBox` in the original unrotated frame, rotate `boxCenter(subBox)` around `boxCenter(oldBox)` by `+rotation` to obtain `newBox` (exact identity preserving rendered position and `rotation`!), normalize the surviving run's points into `newBox`, and commit **in place** via `updateSemantic` + `updateVisual` on the **original `element.id`** (clearing `closed` if opened, keeping `brush`, `smoothing`, `streamline`, updating `visual.style` with the phase-preserved `strokeDashOffset` when dashed, and NEVER calling `deleteElement`). All attached connectors (`edge.generic`, etc.) and container memberships stay intact!
       - **`K >= 2` surviving runs** (splitting into multiple disconnected pieces): preflight all page elements for cascading referrers (`onReferenceDeleted === "cascade"`, e.g. `edge.generic` with `fromId`/`toId === element.id`, sharing the same reference-field helper as `packages/core/src/freehand/actions.ts` and `commands.ts`).
         - If any cascading referrer exists: **reject that stroke's multi-run split atomically** (`rejected: "has-references"`, `message: "Disconnect edges attached to this stroke before splitting it into multiple pieces."`) leaving the stroke and all attached edges completely untouched!
         - If no cascading referrer exists: update the **original `element.id`** in place with the first surviving run (`updateSemantic` + `updateVisual` with its phase-preserved `strokeDashOffset` when dashed), and insert the remaining `K - 1` surviving runs as new `draw.freehand` elements with globally unique ULIDs (`newElementId()`, NEVER a snapshot-local suffix!), inheriting `visual.style` (each with its own phase-preserved `strokeDashOffset` when dashed), `brush`, `smoothing`, `streamline`, and adjacent fractional `index` keys (updating any detaching container `frame`/`group` `memberIds` to include the newly inserted IDs if applicable) in one undo batch.
7. **Atomic capacity policy**:
   - Before emitting commands for a partial split on a `draw.sketch`, check `nextTotalPoints <= Math.max(MAX_SKETCH_POINTS, currentTotalPoints)` (so a split never pushes a sketch over `MAX_SKETCH_POINTS` [20000] and never increases points on an already-overflowed collaborative sketch). If exceeded, reject that stroke's cut atomically (`rejected: "capacity"`, clear message) without mutating the sketch or emitting invalid commands. Whole-stroke erase (`mode === "stroke"`) is always allowed because it strictly reduces stroke and point count.
   - Before emitting commands for a standalone `draw.freehand`, check each fragment has `<= MAX_PATH_POINTS` (20000) points; reject atomically if exceeded.
8. **Interactive gesture (`FreehandEraserGesture` in `packages/core/src/freehand-gesture.ts`)**:
   - Opens ONE `editor.beginBatch()` on `start`, applies incremental `planEraseSegment(...)` commands on `move` (skipping locked/hidden elements and surfacing any `"capacity"` or `"has-references"` rejection notice without throwing or corrupting the batch), and closes with `editor.endBatch()` on `finish` (one Cmd/Ctrl+Z restores the entire swipe) or `editor.abortBatch()` on `cancel()` / Escape (full rollback).
   - Supports optional `targetSketchId?: ElementId` (restricting erasing to that entered `draw.sketch`), or page-wide erasing across all unlocked `draw.freehand` and `draw.sketch` elements on the current page.

### 5.5 Freehand gesture and conversion actions (`packages/core/src/freehand-gesture.ts`, `packages/core/src/freehand/actions.ts`)

1. **`FreehandGesture` upgrade**:
   - Accepts optional `options: () => FreehandGestureOptions` specifying `{ brush, color, width, opacity, blendMode, smoothing, streamline, targetSketchId }`.
   - Backwards compatible: calling `new FreehandGesture(editor, changed)` with no third argument works identically to before.
   - On `finish`:
     - Runs `processFreehandInput` on the sampled points.
     - If `targetSketchId` resolves to an unlocked `draw.sketch` on the current page: transforms points into the sketch's immutable `sketchViewBox` via `sketchPageToLocal`, generates a globally unique stroke ID via `newElementId()`, checks `MAX_SKETCH_STROKES` and `MAX_SKETCH_POINTS` atomically before committing, persists `opacity` whenever `opacity !== defaultOpacityOf(brush)` (`0.38` for `highlighter`, `1` for `pen`/`marker`, so explicit `0` and `1` on highlighter are always preserved), and calls `appendSketchStroke(editor, targetSketchId, stroke)` in one undoable command (leaving `targetSketchId` selected).
     - Otherwise: creates a `draw.freehand` element with `semantic: { points, brush, smoothing, streamline }` and `visual.style` populated with `{ ...(color ? { stroke: color } : {}), strokeWidth: width, ...(opacity !== defaultOpacityOf(brush) ? { opacity } : {}), ...(blendMode && blendMode !== "normal" ? { blendMode } : {}) }` (`FH-D08`: explicit `opacity: 1` or `opacity: 0` on a `highlighter` stroke is ALWAYS persisted so it never reverts to `0.38` on commit or reload!).

2. **Preflighted, reference-safe conversion actions (`packages/core/src/freehand/actions.ts`)**:

   ```ts
   export type FreehandActionResult<T = ElementId> =
     | { readonly ok: true; readonly result: T }
     | {
         readonly ok: false;
         readonly code:
           | "not-found"
           | "locked"
           | "empty"
           | "unsupported-page"
           | "incompatible-paint"
           | "has-references"
           | "capacity-exceeded";
         readonly message: string;
       };
   ```

   Every action runs full atomic preflight BEFORE issuing any command and commits in ONE undoable step:
   - `appendSketchStroke(editor, sketchId, stroke): FreehandActionResult<string>`: checks existence, unlocked, `strokes.length + 1 <= MAX_SKETCH_STROKES`, and `totalPoints <= MAX_SKETCH_POINTS`.
   - `clearSketchStrokes(editor, sketchId): FreehandActionResult<ElementId>`: sets `semantic.strokes = []` in one command.
   - **`flattenSketchToPath(editor, sketchId): FreehandActionResult<ElementId>`** (1-to-1 `draw.sketch` -> `draw.path`):
     - Preflight checks:
       1. Sketch exists, unlocked, `canCreateOn(page, "draw.path")`, `strokes.length >= 1`.
       2. Expand strokes via `strokePointRuns` into contours mapped to page coordinates; verify `1 <= contours.length <= MAX_PATH_CONTOURS` (1024), total points `<= MAX_PATH_POINTS` (20000), and every contour satisfies `points.length >= (closed ? 3 : 2)`.
       3. **Paint-compatibility preflight**: `draw.path` renders all contours with ONE shared `visual.style` and uniform stroke width (no per-contour paint or variable-width pressure outline). Compute each stroke's effective paint `(color ?? "", renderedWidth, opacity, blendMode ?? "normal", usesPressureOutline)`. If strokes differ in effective paint OR any stroke uses a variable-width `pressureOutline`, reject atomically with `code: "incompatible-paint"` (`"Cannot flatten mixed-style or pressure-sensitive strokes into one vector path; explode to individual strokes first."`).
     - Commit: emit a single `{ type: "convertElement", id: sketchId, elementType: "draw.path", semantic: { contours, fillRule: "nonzero" }, visual: { ...mappedBox, rotation, style: unifiedStrokeStyle } }`. Because `convertElement` preserves `sketchId`, all attached edges (`edge.generic`), frame/group memberships, and comments survive intact, and one Cmd/Ctrl+Z restores the original `draw.sketch`.
     - Export pure helper `canFlattenSketchToPath(editor, sketchId)` so `SketchSection` disables the button with the exact rejection reason when preflight would fail.
   - **`convertSketchToFreehand(editor, sketchId): FreehandActionResult<readonly ElementId[]>`** ("Explode to strokes", 1-to-N `draw.sketch` -> `draw.freehand[]`):
     - Preflight checks: sketch exists, unlocked, `canCreateOn(page, "draw.freehand")`, and total subpath runs across `strokes` `>= 1`.
     - If total subpath runs `=== 1`: commit via `{ type: "convertElement", id: sketchId, elementType: "draw.freehand", ... }` in place, preserving `sketchId` and all attached connectors/references!
     - If total subpath runs `> 1`: scan document elements for any cascading referrer (`onReferenceDeleted === "cascade"`, e.g. `edge.generic`) pointing to `sketchId`. If any exists, reject atomically with `code: "has-references"` (`"Disconnect edges attached to this Freehand write box before exploding multiple strokes."`). Otherwise, in one undo batch: create one `draw.freehand` element per subpath run (each with globally unique `newElementId()`, exact page-space geometry/rotation, and preserved `brush`, `color`, scaled `width`, `opacity`, `blendMode`, `smoothing`, `streamline`), update any detaching `frame`/`group` `memberIds` to reference the created strokes, delete `sketchId`, and select the created IDs.
   - **`convertFreehandToSketch(editor, ids): FreehandActionResult<ElementId>`** ("Pack into Freehand write box", N-to-1 `draw.freehand[]` -> `draw.sketch`):
     - Preflight checks (BEFORE emitting any command):
       1. Non-empty `ids`, all exist, all `type === "draw.freehand"`, same page, none locked, `canCreateOn(page, "draw.sketch")`, `ids.length <= MAX_SKETCH_STROKES`, sum of points `<= MAX_SKETCH_POINTS`, and every stroke has `>= 1` point.
       2. **Standalone-to-sketch paint compatibility preflight (`FH-D06`)**: `SketchStroke` faithfully represents solid `stroke` (`color`), `strokeWidth` (`width`), `opacity`, `blendMode`, `brush`, `closed` (unfilled), `smoothing`, and `streamline`. Reject atomically with `code: "incompatible-paint"` (`"Cannot pack strokes with gradients, dashes, fills, custom caps/joins, or layer effects into a Freehand write box."`) if ANY source `draw.freehand` in `ids` carries:
          - `style.strokeGradient !== undefined`
          - `resolvedStrokeDashArray(style).length > 0` (`style.strokeDashArray` or `style.dash === "dashed" | "dotted"`)
          - `semantic.closed === true` with a visible fill (`style.fillGradient !== undefined`, or `style.fill !== undefined && style.fill !== "none" && style.fill !== "transparent"`)
          - `style.strokeCap !== undefined && style.strokeCap !== "round"`, or `style.strokeJoin !== undefined && style.strokeJoin !== "round"`
          - any enabled `layerEffects(style)` (drop-shadow / blur)
       3. Export pure helper `canConvertFreehandToSketch(editor, ids)` so `StrokeSection` disables `"Pack into Freehand write box"` with the exact rejection reason tooltip whenever preflight fails.
     - If `ids.length === 1`: commit via `{ type: "convertElement", id: ids[0], elementType: "draw.sketch", ... }` in place, preserving `ids[0]` and all attached edges/references!
     - If `ids.length > 1`: scan document elements for any cascading referrer pointing to any `id` in `ids`. If any exists, reject atomically with `code: "has-references"` (`"Disconnect edges attached to individual strokes before packing multiple strokes into one Freehand write box."`). Otherwise, compute union bounds (+ `16`px padding, immutable `viewBoxWidth = Math.max(1, width)`, `viewBoxHeight = Math.max(1, height)`), map each stroke's rotated/scaled points into local viewBox coordinates with globally unique `newElementId()` stroke IDs, convert `ids[0]` via `convertElement`, delete `ids.slice(1)`, and select `ids[0]` in one undo batch.

### 5.6 Tools and shape catalogue (`packages/core/src/tools.ts`, `packages/core/src/shape-catalogue.ts`)

1. Add to `Tool` (`packages/core/src/tools.ts`):
   - `FreehandMarker: "draw.freehand:marker"`
   - `FreehandHighlighter: "draw.freehand:highlighter"`
   - `FreehandEraser: "draw.eraser"`
   - `FreehandBox: "draw.sketch"`
2. Export `FREEHAND_TOOLS = [Tool.Freehand, Tool.FreehandMarker, Tool.FreehandHighlighter, Tool.FreehandEraser] as const` and `isFreehandTool(tool: ToolKind): boolean` from `packages/core/src/tools.ts` and re-export them from `packages/core/src/index.ts` and `packages/ui-solid/src/tools.ts`.
3. In `creationFor(tool)`:
   - `case Tool.FreehandBox`: returns `{ type: "draw.sketch" }`.
   - `Tool.FreehandMarker`, `Tool.FreehandHighlighter`, `Tool.FreehandEraser`: return `null` (handled by `FreehandInput`, alongside `Tool.Freehand`).
4. In `SHAPE_CATEGORIES` / `LISTINGS` (`packages/core/src/shape-catalogue.ts`):
   - Add `{ id: "freehand", label: "Freehand" }` with `[[Tool.FreehandBox, "Freehand write"]]`.
   - Enables `nodetto-cli shapes freehand`, `nodetto-cli shapes sketch`, `nodetto-cli shapes --category freehand`, and `nodetto-cli draw <doc> draw.sketch` automatically.

### 5.7 SVG export and theme forwarding (`packages/core/src/svg-export/theme.ts`, `shapes.ts`, `document.ts`, `FH-D05`)

Add optional `readonly canvasMode?: "light" | "dark"` to `SvgExportOptions` (default `"light"`). Every export entry point forwards the effective canvas mode cleanly:
- **Desktop page, selection, and artboard export**:
  - `apps/desktop/src/App.tsx`: passes the active page's effective canvas mode `canvasModeFor(currentPage?.kind, { diagram: resolveCanvasMode(canvasBackground(), resolvedTheme()), pcb: resolveCanvasMode(pcbCanvasBackground(), resolvedTheme()) })` as `canvasMode` to `<ExportDialog>` (so diagram, freehand, and PCB pages all export with their actual canvas mode).
  - `packages/ui-solid/src/ExportDialog.tsx`: forwards `canvasMode={props.canvasMode}` to `<AssetExportSection>` and passes `{ canvasMode: props.canvasMode }` to `editor.exportArtboardSvg` in `exportArtboardsZip`.
  - `packages/ui-solid/src/inspector/AssetExportSection.tsx`: accepts optional `canvasMode?: "light" | "dark"` and passes it to `rasterExportSnapshot`.
  - `packages/ui-solid/src/raster-export.ts`: adds optional `canvasMode?: "light" | "dark"` to `rasterExportSnapshot` options and forwards it into `editor.exportPageSvg({ padding, background, canvasMode })`, `editor.exportArtboardSvg(artboardId, { background, canvasMode })`, and `editor.exportSelectionSvg({ padding, background, canvasMode })`.
- **CLI `export` and `capture` (separate paths)**:
  - `apps/cli/src/export-command.ts`: add `"--theme"` to `EXPORT_OPTIONS` (valid values `"light" | "dark"`, default `"light"` when omitted; reject invalid values or non-SVG/PNG/PDF formats with exit code 2), forward `canvasMode: theme` into `editor.exportPageSvg`, `editor.exportSelectionSvg`, and `editor.exportArtboardSvg`, and document `--theme` in `apps/cli/src/help.ts`.
  - `apps/cli/src/capture-artwork.ts`: forward `canvasMode: theme` (already parsed by `capture-command.ts`) into `editor.exportArtboardSvg`, `editor.exportSelectionSvg`, and `editor.exportPageSvg`.
- Existing shapes and legacy `draw.freehand` (without `semantic.brush`) ignore `canvasMode`, so default CLI export, existing capture tests, and all legacy documents remain 100% byte-identical!

1. **`draw.freehand` export**:
   - **Legacy boundary (`semantic.brush === undefined`)**: 100% unchanged from existing `svg-export/shapes.ts:109-178` (`theme.ink` fallback, existing pressure/stroke branches).
   - **Upgraded (`semantic.brush !== undefined`)**:
     - Default ink when `visual.style?.stroke` is omitted: `FREEHAND_CANVAS_THEMES[canvasMode].ink` (`#1d2a2e` light, `#f8fafc` dark). Explicit `visual.style.stroke` or `strokeGradient` always takes precedence.
     - `brush === "highlighter"`: defaults `opacity` to `0.38` when `visual.style?.opacity` is undefined; renders uniform `<path stroke-linecap="round" stroke-linejoin="round">` (no pressure taper).
     - `brush === "marker"`: uses `freehandGeometry` (gentle marker pressure modulation).
2. **`draw.sketch` export (`FH-D11`)**:
   - Resolve `palette = FREEHAND_CANVAS_THEMES[canvasMode]` (`light`: `#fffdf8`/`#d8d2c3`/`#596366`/`#1d2a2e`; `dark`: `#1f2427`/`#3a4245`/`#a3adb1`/`#f8fafc`).
   - **Single sketch-scoped layer opacity wrapper (`FH-D11`)**: `elementGroup` (`packages/core/src/svg-export/document.ts:74-100`) applies `data-id`, `data-type`, rotation `transform`, `filter`, and layer `mix-blend-mode`, NOT `opacity`. To match `ShapeView.tsx:151` (`layerAppearanceStyle`) and `draw.freehand`'s pressure-outline group wrapper (`packages/core/src/svg-export/shapes.ts:153-160`), derive `visualWithoutOpacity` (shallow copy of `element.visual` with `style.opacity = undefined`) for all container/label helper calls and wrap ALL `draw.sketch` SVG content below (background/border, pad `<rect>`, optional label/divider, and clipped ink strokes `<g>`) inside ONE sketch-scoped `<g opacity={element.visual.style?.opacity}>` (omitting `opacity` when `undefined`). Leave `elementGroup`, all other shapes, and legacy `draw.freehand` untouched.
   - Container background & border: emits rounded `<rect>` / `<path>` using `styled({ fill: palette.surface, stroke: palette.line, "stroke-width": 1.5 }, visualWithoutOpacity, element.id)` plus `rectStrokeParts`/`rectStrokeMarkup` (also using `visualWithoutOpacity`) when per-side or inside/outside stroke align is used — never emitting `element.visual.style.opacity` a second time on the background/border! Explicit `visual.style.fill` (including `"none"`) and `visual.style.stroke` always override `palette`.
   - Clipping: defines `<clipPath id="nd-sketch-clip-<hexId>" clipPathUnits="userSpaceOnUse">` in `<defs>` matching the rounded box outline so strokes and pad tiles stay cleanly inside the container.
   - **Bounded O(1) pad style** (`ruled` / `grid` / `dots`): inside `<defs>`, emits ONE `<pattern id="nd-sketch-pad-<hexId>" patternUnits="userSpaceOnUse" x={box.x} y={box.y} width="24" height="24">` containing a single primitive (`<line>`, `<path>`, or `<circle>`) styled with `palette.line` at `opacity="0.45"`, and paints ONE `<rect x={box.x} y={box.y} width={box.width} height={box.height} fill="url(#nd-sketch-pad-<hexId>)" />` inside the clipped group (inside the sketch-scoped opacity wrapper). Strictly O(1) work and constant SVG size regardless of box dimensions (even `1e9 x 1e9`).
   - Optional `label`: when non-empty, emits a header `<text>` inside the top band (`y = box.y + 16`, `x = box.x + 10`) using `textStyled({ fill: palette.muted, "font-size": 12 }, visualWithoutOpacity)` and a divider `<line>` at `y = box.y + 24`, inside the sketch-scoped opacity wrapper.
   - Strokes: inside `<g clip-path="url(#...)" transform="translate(box.x box.y)">` (inside the sketch-scoped opacity wrapper), iterates `geometry.strokes` and their `runs` in order (O(total points)):
     - Each run emits either its `pressureOutline` filled `<path fill-rule="evenodd">` or uniform `<path fill="none" stroke-linecap="round" stroke-linejoin="round">` with `stroke.color ?? palette.ink`, scaled `renderedWidth`, its own per-stroke `opacity`, and optional `style="mix-blend-mode: <blendMode>;"`.
   - Result: `visual.style.opacity: 0` hides the entire sketch (background, border, pad, label, divider, and ink), while intermediate layer opacity (e.g. `0.5`) composes exactly once across the whole sketch with each individual stroke's `opacity` (e.g. `0.38`/`0.4`), matching `ShapeView` and both browser SVG rendering and native `resvg` PNG/PDF capture in light and dark themes.

## 6. UI and Desktop (`packages/ui-solid`, `apps/desktop`)

All new UI chrome CSS uses ONLY existing `--nodetto-*` / `--app-*` CSS custom properties (zero raw color literals, verified against `apps/desktop/src/styles/theme-tokens.test.ts`), works in light and dark themes, and is keyboard reachable.

### 6.1 Workspace and mode switching (`packages/ui-solid/src/workspaces.ts`, `apps/desktop/src/shell/workspace.ts`)

1. Add workspace entry immediately after `"flow"` (keeping `"flow"` at index 0 and `"usecase"` immediately after `"component"`):
   ```ts
   {
     id: "freehand",
     label: "Freehand",
     design: false,
     shapes: true,
     tools: [
       { tool: Tool.Freehand, label: "Pen" },
       { tool: Tool.FreehandMarker, label: "Marker" },
       { tool: Tool.FreehandHighlighter, label: "Highlighter" },
       { tool: Tool.FreehandEraser, label: "Eraser" },
       { tool: Tool.FreehandBox, label: "Freehand write" },
     ],
   }
   ```
2. Update `selectWorkspacePage(editor, id)` in `apps/desktop/src/shell/workspace.ts`:
   - If `id === "freehand"`:
     - If the current page is `cad3d`: switch to an existing `freehand` page if one exists, else an existing non-dedicated page, else create `{ kind: "freehand", name: "Freehand" }`.
     - Otherwise (any non-`cad3d` page, including `bpmn`, `breadboard`, `pcb`, `erd`, `freeform`, `freehand`, etc.): stay on the current page and set `editor.setPageMode(current.id, "freehand", { history: "ignore" })`.
   - If the current page is a dedicated non-`cad3d` page (`bpmn`, `breadboard`, `pcb`) currently in `mode: "freehand"`, and the user switches back to its own workspace (`id === page.kind`): stay on the page and call `editor.setPageMode(page.id, null, { history: "ignore" })`.
3. Page creation:
   - `newPageOptionsFor` (`packages/ui-solid/src/page-kind-ui.ts`): when `currentPage?.kind === "freehand"`, returns `{ kind: "freehand", name: "Freehand <count + 1>" }`.
   - `PageSection.tsx`: automatically offers `"Freehand"` in Page settings -> Diagram format via `PAGE_KINDS`.
   - `Toolbar.tsx` Actions menu / `PageList.tsx`: add a `"New freehand page"` action (disabled when `readOnly`) creating `{ kind: "freehand", name: "Freehand <N>" }` from any page.

### 6.2 Shape palette and shape search (`packages/ui-solid/src/shape-palette.ts`, `packages/ui-solid/src/shape-search.ts`, `packages/ui-solid/src/ShapePalette.tsx`)

1. Add crisp original 32x32 SVG paths to `PALETTE_ICONS` for `marker`, `highlighter`, `eraser`, and `sketchBox` (reusing `draw` for Pen).
2. Export `FREEHAND_SHAPES`:
   ```ts
   export const FREEHAND_SHAPES: readonly ShapePaletteItem[] = [
     { tool: Tool.Freehand, label: "Pen", icon: "draw" },
     { tool: Tool.FreehandMarker, label: "Marker", icon: "marker" },
     { tool: Tool.FreehandHighlighter, label: "Highlighter", icon: "highlighter" },
     { tool: Tool.FreehandEraser, label: "Eraser", icon: "eraser" },
     { tool: Tool.FreehandBox, label: "Freehand write", icon: "sketchBox" },
   ];
   ```
3. `PRIMARY_TOOLS.freehand`:
   `[Tool.Freehand, Tool.FreehandMarker, Tool.FreehandHighlighter, Tool.FreehandEraser, Tool.FreehandBox, Tool.Text, Tool.Note, Tool.Rectangle, Tool.Ellipse, Tool.Connector, Tool.Frame]`.
4. `shapePaletteGroups(id)`:
   - For `id === "cad3d"`: unchanged (returns only CAD tools; zero freehand tools or `draw.sketch`).
   - For EVERY other workspace (all 15 non-`cad3d` modes):
     - Remove the old `workspaceById(id).design` gate on `Tool.Freehand`.
     - Append any item of `FREEHAND_SHAPES` not already in `PRIMARY_TOOLS[id]`.
     - Map `FREEHAND_SHAPES` tools to category `"Freehand"`.
     - Result: `"Freehand"` is the first (open-by-default) group in `"freehand"` mode and is present as a collapsible `"Freehand"` group in all other 14 non-`cad3d` modes, with zero duplicate tools.
5. `searchPaletteShapes(query, workspace)`:
   - Include `FREEHAND_SHAPES` in `paletteItems()` for all non-`cad3d` workspaces so searching `"freehand"`, `"pen"`, `"marker"`, `"highlighter"`, `"eraser"`, `"write"`, or `"sketch"` finds them in every non-`cad3d` mode and never in `cad3d`.
6. `ShapePalette.tsx`:
   - `Tool.FreehandBox` (`draw.sketch`) supports both click-to-place AND drag-and-drop onto the canvas (via existing `creationFor` + `paletteDragPreview`).
   - Interactive stroke/eraser tools (`isFreehandTool`) select on click with clear tooltips (`"Pen — drag on the canvas (P)"`, `"Eraser — drag across strokes to erase (E)"`, etc.).

### 6.3 Universal Toolbar entry and freehand preset bar (`packages/ui-solid/src/freehand-state.ts`, `FreehandToolbar.tsx`, `Toolbar.tsx`)

1. **Always-reachable Toolbar entry across all 15 non-`cad3d` modes (`FH-D04`)**:
   - In `Toolbar.tsx` (`nodetto-toolbar-primary`), render a keyboard-reachable **`Freehand` menu trigger button** (`aria-label="Freehand tools"`, `aria-haspopup="menu"`, `aria-expanded={open() === "freehand"}`, using the existing `trigger`/`triggerKey`/`menuKey` keyboard navigation helpers) whenever `shapeEntriesEnabled() && workspace().id !== "cad3d"` — regardless of `workspace.design`, `comprehensive()`, active tool (`Tool.Select`), or `activeSketchId`.
   - Menu items (`role="menuitem"`, each disabled via `!canUseTool(item.tool, readOnly())`):
     - `Pen (P)` -> `Tool.Freehand`
     - `Marker (M)` -> `Tool.FreehandMarker`
     - `Highlighter (K)` -> `Tool.FreehandHighlighter`
     - `Eraser (E)` -> `Tool.FreehandEraser`
     - `Freehand write (S)` -> `Tool.FreehandBox` (`draw.sketch`)
   - On `cad3d` pages or when `workspace().id === "cad3d"`: this trigger is NOT rendered.
   - In read-only mode (`editor.readOnly === true`): the menu items (or trigger) are disabled per `canUseTool(tool, readOnly())`.
   - Additionally, export a dedicated `FREEHAND_TOOL_MENU` (matching `BPMN_TOOL_MENU` at `packages/ui-solid/src/Toolbar.tsx:67-100`) containing `Pen`, `Marker`, `Highlighter`, `Eraser`, and `Freehand write` to drive both the primary-bar `"Freehand"` trigger and a `"Freehand"` section inside the Actions menu whenever `shapeEntriesEnabled()` (not gated on `comprehensive()`), leaving `TOOL_MENUS` completely untouched so pinned `Toolbar.test.ts` / `bpmn-palette.test.ts` assertions and `DIAGRAM_TOOLS` remain intact (`FH-P01`).
2. **Per-editor preset state (`packages/ui-solid/src/freehand-state.ts`)**:
   - `freehandUiState(editor)` (`WeakMap<Editor, FreehandUiState>`):
     - Per-brush settings (`pen`, `marker`, `highlighter`): `{ color?: string, width: number, opacity: number, blendMode?: BlendMode, smoothing: number, streamline: number }`.
     - Eraser settings: `{ mode: EraserMode ("stroke" | "partial"), radius: number (default 12) }`.
     - `activeSketchId: Accessor<ElementId | null>` + `setActiveSketchId` (automatically cleared if the element is deleted, page changes, or editor becomes read-only).
3. **Contextual preset bar (`packages/ui-solid/src/FreehandToolbar.tsx`, `FreehandToolbar.css`)**:
   - Rendered when `shapeEntriesEnabled() && workspace().id !== "cad3d"` AND (`workspace().id === "freehand"` OR `isFreehandTool(props.tool)` OR `activeSketchId() !== null`).
   - Uses ONLY existing `--nodetto-*` / `--app-*` CSS tokens in `FreehandToolbar.css` (zero raw color literals).
   - Keyboard-reachable controls (`<button>`, `<input>`, `<select>` with `aria-label` and `aria-pressed`):
     - Quick tool buttons: Select (`V`), Pen (`P`), Marker (`M`), Highlighter (`K`), Eraser (`E`), Freehand write (`S`).
     - When Pen/Marker/Highlighter active: color swatch buttons (including `"Theme ink"` auto swatch), stroke width presets/slider, smoothing slider, and (for Highlighter) opacity slider + blend mode selector (`Normal`, `Multiply`, `Screen`).
     - When Eraser active: mode toggle (`Whole stroke` / `Split`) and eraser radius slider.
     - When `activeSketchId()` is non-null: indicator pill `"Editing Freehand write"` + `"Done (Esc)"` button.

### 6.4 Canvas rendering, canvas-mode theme ink, direct ink entry, and shortcuts (`FH-D05`)

1. **Canvas mode propagation (`Canvas.tsx` -> `ShapeView.tsx` -> `FreehandView.tsx` / `SketchView.tsx` / `FreehandInput.tsx`)**:
   - `Canvas.tsx` computes `canvasMode = () => canvasModeFor(page()?.kind, props.canvasBackground)` (`"light" | "dark"`) and passes `canvasMode={canvasMode()}` to `ShapeView` and `FreehandInput`.
   - Do NOT alter `.nodetto-shape-layer` token pinning (`apps/desktop/src/styles/canvas.css:126-138`), keeping all unrelated shapes unchanged.
2. **`FreehandView.tsx` (`packages/ui-solid/src/shapes/FreehandView.tsx`)**:
   - **Legacy records (`semantic.brush === undefined`)**: 100% unchanged! Keeps the exact existing `#1d2a2e` fallback paint and existing `pressureOutline` / `<path>` branches, regardless of `canvasMode`.
   - **Upgraded records (`semantic.brush !== undefined`)**:
     - When `visual.style?.stroke` and `visual.style?.strokeGradient` are both absent ("Theme ink"), resolves stroke paint from `canvasMode`:
       - `light`: `var(--nodetto-ink, #1d2a2e)`
       - `dark`: `var(--nodetto-canvas-crop-line, #f8fafc)` (an existing `.nodetto-canvas.nodetto-canvas-dark` token NOT overridden by `.nodetto-shape-layer`, ensuring high contrast on `#15191b` and matching dark SVG export `#f8fafc`!).
     - Explicit `visual.style.stroke` / `strokeGradient` always takes precedence.
     - Honors `brush: "highlighter"` default opacity (`0.38`) when `visual.style?.opacity` is omitted.
3. **`SketchView.tsx` (`packages/ui-solid/src/shapes/SketchView.tsx`)**:
   - Dispatched in `ShapeView.tsx` for `element.type === "draw.sketch"`.
   - Renders the exact same structure as SVG export (`sketchGeometry` + `sketchPadPatternSpec`):
     - Default container surface: `var(--nodetto-canvas-ruler-surface, #fffdf8)` (resolves to `#fffdf8` on light canvas and `#1f2427` on `.nodetto-canvas-dark`!).
     - Default container border & 24x24 pad `<pattern>` stroke/dot: `var(--nodetto-canvas-ruler-line, #d8d2c3)` (`#d8d2c3` light / `#3a4245` dark).
     - Default header label color: `var(--nodetto-canvas-ruler-text, #596366)` (`#596366` light / `#a3adb1` dark).
     - Default stroke ink (when `stroke.color` is omitted): `canvasMode === "dark" ? "var(--nodetto-canvas-crop-line, #f8fafc)" : "var(--nodetto-ink, #1d2a2e)"`.
     - Explicit `visual.style.fill` (including `"none"`), `visual.style.stroke`, and `stroke.color` always take precedence.
     - Applies `.nodetto-sketch-editing` focus ring (`var(--nodetto-canvas-overlay)`) when `activeSketchId() === props.element.id`.
4. **`FreehandInput.tsx` and `Canvas.tsx` (`FH-D09`)**:
   - **Tool-switch exit rule**: whenever `props.tool` changes explicitly to any non-ink tool (`!isFreehandTool(nextTool)`, e.g. `Tool.Select` via `V`, `Tool.Rectangle` via `R`, `Tool.FreehandBox` via `S`, etc.) — EXCEPT temporary Space-held `Tool.Hand` panning (`temporaryHand === true`) — `Canvas.tsx` immediately clears `activeSketchId(null)`! Thus pressing `V` (or choosing any non-ink tool) releases `FreehandInput` and immediately resumes normal move/resize/select gestures inside the sketch. Temporary Space panning preserves `activeSketchId` while Space is held and resumes ink entry when Space is released.
   - Mounted when `!readOnly() && (isFreehandTool(props.tool) || activeSketchId() !== null)` (never on `cad3d`, and unmounted as soon as `Tool.Select` or another non-ink tool clears `activeSketchId`).
   - Target resolution on `pointerdown` (primary button):
     - If `activeSketchId()` is set: pointer inside that box draws/erases in `activeSketchId()`; pointer outside exits sketch edit mode (clearing `activeSketchId(null)` and restoring `Tool.Select` if not in `freehand` workspace).
     - Else if `isFreehandTool(props.tool)`:
       - Pen/Marker/Highlighter: if pointer starts inside a currently selected unlocked `draw.sketch`, draws directly inside that box (`targetSketchId = hit.id`); otherwise draws a standalone `draw.freehand` stroke on the page.
       - Eraser: runs `FreehandEraserGesture` across unlocked `draw.freehand` and `draw.sketch` elements on the page.
   - Middle/right button or held `Space` still pans the canvas cleanly instead of drawing.
   - Live SVG preview renders using the exact active brush color (resolving `"Theme ink"` via the same `canvasMode` rule above!), scaled width, opacity (matching `0`, `0.38`, `1`), blend mode, and pressure outline (or an eraser ring cursor matching `eraserRadius * zoom` for Eraser).
5. **Double-click, Escape precedence, and keyboard (`packages/ui-solid/src/interaction/pointer.ts`, `packages/ui-solid/src/interaction/keyboard.ts`, `FH-D09`)**:
   - Double-clicking a `draw.sketch` body sets `activeSketchId(hit)` and switches tool to `Tool.Freehand` (unless a freehand tool is already active). Double-clicking the header label band (`region === "title"`) triggers inline text edit of `label`.
   - **Strict consumed `Escape` precedence**:
     1. If a freehand stroke or eraser gesture is actively in flight (pointer down): cancel the in-flight gesture (`gesture.cancel()`, aborting any open eraser batch) and **consume** the `Escape` event (`event.preventDefault(); event.stopPropagation(); return;`), remaining in sketch edit mode if entered so the user can retry.
     2. Else if `activeSketchId() !== null`: clear `activeSketchId(null)`, keep the `draw.sketch` element selected, switch tool to `Tool.Select`, and **consume** the `Escape` event (`event.preventDefault(); return;`) — do **NOT** fall through to `pressEscape`'s group-drillout or `editor.selection.clear()`!
     3. Else (second `Escape`, or outside sketch editing): normal `pressEscape()` runs (`packages/ui-solid/src/interaction/keyboard.ts:131-163`), drilling out of a group or clearing selection and returning to `Tool.Select`.
   - Add non-conflicting shortcuts to `TOOL_KEYS`: `p` (`Tool.Freehand`), `m` (`Tool.FreehandMarker`), `k` (`Tool.FreehandHighlighter`), `e` (`Tool.FreehandEraser`), `s` (`Tool.FreehandBox`), all gated by `canUseTool(tool, editor.readOnly || !isShapeEntryEnabled(page))`.

### 6.5 Inspector (`packages/ui-solid/src/Inspector.tsx`, `StrokeSection.tsx`, `SketchSection.tsx`)

1. `Inspector.tsx`:
   - Add `"draw.sketch": "Freehand write"` to `typeLabel()`.
   - Render `<SketchSection editor={props.editor} element={element()} />` when `element().type === "draw.sketch"`.
2. `SketchSection.tsx`:
   - `Label` text input (`semantic.label`).
   - `Pad style` select (`Plain`, `Ruled`, `Grid`, `Dots`).
   - Stroke summary (`N strokes`) + overflow warning banner when `strokes.length > MAX_SKETCH_STROKES` or total points `> MAX_SKETCH_POINTS` + `"Draw inside"` / `"Finish drawing"` toggle button.
   - Action buttons (all disabled when `readOnly` or locked; preflighted via `canFlattenSketchToPath` / action results, showing the exact rejection reason as tooltip/inline notice when disabled or rejected):
     - `"Clear strokes"` (`clearSketchStrokes`)
     - `"Explode to strokes"` (`convertSketchToFreehand`)
     - `"Flatten to vector path"` (`flattenSketchToPath`)
   - Container background (`fill`, including transparent `"none"`), border (`stroke`, `strokeWidth`, `dash`), corner radius, opacity, blend mode, and effects are edited through the existing `StyleSection` tab automatically.
3. `StrokeSection.tsx` (for `draw.freehand`):
   - Add `Brush preset` select (`Pen`, `Marker`, `Highlighter`) updating `semantic.brush`.
   - Add `"Pack into Freehand write box"` button preflighted via `canConvertFreehandToSketch(editor, [element.id])` (disabled with exact `incompatible-paint` / `has-references` reason tooltip when unsupported; calls `convertFreehandToSketch(editor, [element.id])` using `convertElement` in place when supported, preserving attached edges).

## 7. IO, CLI, and Native CLI Parity (`packages/io`, `apps/cli`)

1. **JSONL (`packages/io`)**:
   - Zero custom serialization branches needed: `serialize.ts` uses `DRAW_FREEHAND.keyOrder` and `DRAW_SKETCH.keyOrder` (with `MIN_SKETCH_VIEWBOX = 1` aligned to `COORDINATE_PRECISION = 0.01`).
   - `packages/io/src/d2/export.ts`: omit `draw.sketch` with warning `"Freehand sketch boxes have no native D2 shape and were omitted."` alongside `draw.freehand`.
   - Add canonical fixture `packages/io/src/__fixtures__/freehand.jsonl` and register `"freehand"` in `packages/io/src/jsonl/golden.test.ts`.
2. **CLI commands (`apps/cli`)**:
   - `apps/cli/src/types-command.ts`:
     - Add `"draw.sketch"` to `GENERAL`.
     - Add `freehand: ["draw.freehand", "draw.sketch", "draw.path", "shape.geo", "text.note", "edge.generic", "frame", "group", "image.raster"]` to `TYPICAL`.
     - Add `"draw.sketch"` to `TYPICAL` for `erd`, `uml`, `flowchart`, `state`, `sequence`, `bpmn`, `breadboard`, `pcb` (every non-`cad3d` page kind) and add a note on `types draw.sketch` confirming it is valid on all non-`cad3d` page kinds and uses immutable default viewBox `320x220` when omitted.
   - `apps/cli/src/edit/operations/`: `add-page` (`kind: "freehand"`), `set-page-mode` (`mode: "freehand"`), `add` (`type: "draw.sketch"` / `shape: "draw.sketch"` / `type: "draw.freehand"`), `update`, `move`, `resize`, `rotate`, `connect`, `delete` work through the shared core.
   - `apps/cli/src/draw-command.ts`: `nodetto-cli draw doc.jsonl draw.sketch --label "Notes" --size 320x220` works via `SHAPE_CATALOGUE`.
   - `apps/cli/src/export-command.ts` & `apps/cli/src/help.ts`: add `--theme light|dark` (default `"light"`; exit 2 on invalid values or non-`svg`/`png`/`pdf` formats) and forward `canvasMode: theme` into `exportPageSvg` / `exportSelectionSvg` / `exportArtboardSvg`.
   - `apps/cli/src/capture-artwork.ts`: forward `canvasMode: theme` (already parsed by `capture-command.ts`) into `exportPageSvg` / `exportSelectionSvg` / `exportArtboardSvg` so `--theme light` and `--theme dark` render upgraded `draw.freehand` and `draw.sketch` identically to the desktop canvas while keeping default exports, all legacy shapes, and legacy `draw.freehand` unchanged.
3. **Native CLI parity (`apps/cli/src/native-parity/freehand.test.ts`)**:
   - Reuses `apps/cli/src/native-parity/harness.ts` (`compare`, `compareFile`, `nativeTest`, `decodeRgbaPng`).
   - Built via `CARGO_TERM_QUIET=true cargo build --release -p nodetto-cli` (with isolated `CARGO_TARGET_DIR` under `target/`) and invoked with `NODETTO_CLI_TEST_BINARY`.
   - Verifies exact stdout/stderr/exit-code/file parity between Bun CLI and Native CLI for: `types --kind freehand`, `types draw.sketch`, `shapes freehand`, `edit` (creating `freehand` page, switching non-`cad3d` page to `mode: "freehand"`, adding pen/marker/highlighter `draw.freehand` and multi-stroke `draw.sketch`, resizing/rotating/connecting, rejecting `draw.sketch` on `cad3d`), `validate`, `format --check`, `inspect --format json`, `export --format svg --theme light`, `export --format svg --theme dark`, `export --format png`, and `capture --theme light` / `--theme dark`.

## 8. Documentation (`docs/freehand.md`, `README.md`)

- Create `docs/freehand.md`:
  - Overview of Freehand mode (`pageKind: "freehand"` and `mode: "freehand"` on any non-`cad3d` page).
  - Drawing tools (Pen, Marker, Highlighter, Eraser with whole-stroke & split modes, presets, keyboard shortcuts).
  - Multi-stroke Freehand write shape (`draw.sketch`): universal availability in all 15 non-`cad3d` modes (and exclusion from `cad3d`), entering/exiting direct ink mode, pad styles, immutable viewBox scaling on resize, rotation, connectors, and inspector clear/explode/flatten/pack actions (including paint/reference preflight rules).
  - IR JSONL schema reference for `draw.freehand` additive fields and `draw.sketch` (including `SketchPoint.break` and `viewBoxWidth`/`viewBoxHeight >= 1`).
  - CLI examples (`types`, `shapes`, `draw`, `edit`, `export`, `capture --theme light|dark`).
- Update `README.md` Features section to add a concise bullet for Freehand sketching & Freehand write boxes linking to `docs/freehand.md`.

## 9. Verification and slice-planning boundaries

Planned implementation slices (each focused, single-sitting, non-overlapping `writePaths` or chained with `dependsOn`, focused per-plan tests only):

1. **Slice 1 — IR & IO (`freehand-ir-io`)**:
   - Files: `packages/ir/src/types.ts`, `packages/ir/src/semantics/drawing.ts`, `packages/ir/src/semantics.ts`, `packages/ir/src/registry/drawing.ts`, `packages/ir/src/registry.ts`, `packages/ir/src/index.ts`, `packages/io/src/d2/export.ts`, `packages/io/src/__fixtures__/freehand.jsonl`.
   - Tests owned: `packages/ir/src/freehand.test.ts` (new; validates `freehand` pageKind/pageMode, additive `draw.freehand`, `draw.sketch` including `SketchPoint.break`, `MIN_SKETCH_VIEWBOX = 1` rejecting `0`/`0.004`/`0.5` and accepting `1`/`1.004` through canonical JSONL roundtrip, `MIN_SKETCH_STROKE_WIDTH = 0.1`, unique stroke IDs as error, and `sketch.capacityExceeded` warning above `512` strokes / `20000` points without failing save or reload), `packages/ir/src/registry.test.ts`, `packages/ir/src/page-content.test.ts`, `packages/io/src/jsonl/golden.test.ts`.
2. **Slice 2 — Core stroke algorithms (`freehand-core-algo`)**:
   - Files: `packages/core/src/freehand/presets.ts`, `packages/core/src/freehand/smooth.ts`, `packages/core/src/pressure-stroke.ts`, `packages/core/src/shapes/freehand.ts`.
   - Tests owned: `packages/core/src/freehand/smooth.test.ts` (new; asserts load-independent linear candidate-check bound `candidateChecks <= N` on the adversarial zigzag sequence `x = 10*i, y = (-1)^i * (N - i)` for `N = 128, 256, 512`, endpoint preservation, pressure preservation, and Bézier fitting), `packages/core/src/pressure-stroke.test.ts` (asserts shared `pressureStrokeGeometry` smoothed radii, adjacent-sample normals, marker pressure range, and unchanged `pressureStrokeOutline` output), `packages/core/src/shapes/freehand.test.ts`.
3. **Slice 3 — Core `draw.sketch`, rendered-metric eraser, gestures, conversion actions, and collab convergence (`freehand-core-sketch`)**:
   - Files: `packages/core/src/shapes/sketch.ts`, `packages/core/src/shapes/index.ts`, `packages/core/src/freehand/eraser.ts`, `packages/core/src/freehand/actions.ts`, `packages/core/src/freehand-gesture.ts`, `packages/core/src/rotation.ts`, `packages/core/src/editor/style-text.ts`, `packages/core/src/tools.ts`, `packages/core/src/shape-catalogue.ts`, `packages/core/src/index.ts`, `packages/ui-solid/src/tools.ts`.
   - (Split cleanly in Step 4 into focused ~4-file sub-plans chained with `dependsOn`, e.g., shape/tools/catalogue, eraser/gesture, conversion actions + collab regression.)
   - Tests owned:
     - `packages/core/src/shapes/sketch.test.ts` (new; asserts immutable `320x220` fallback scales `(160, 110)` -> `(320, 220)` on `320x220 -> 640x440` resize and restores on undo, explicit viewBox scaling, rotation, picking, connector boundaries, and O(1) pad pattern spec)
     - `packages/core/src/freehand/eraser.test.ts` (new; asserts anisotropic `4x`/`0.25x` perpendicular near/far hits, tapered near-edge hit `(0,0,p=0)->(10,0,p=1), w=10, eraser=(5,6.1), r=1` in both modes + nearby miss `(5,6.4)` outside exterior arc untouched in both modes for BOTH `brush: "pen"` AND brushless legacy `draw.freehand`, open unpressured undashed `(0,0)->(100,0), w=4` butt-cap miss at `(-2,0), r=1` with 0 commands and unchanged undo history in both modes + matching positive `strokeCap: "round"` control, oblique square-cap `(0,0)->(100,100), w=4, strokeCap: "square"` hit at `(0,-2.6), r=0.1` in both `"stroke"` and `"partial"` modes via `planEraseSegment` confirming AABB does not early-reject oblique square-cap corners, interior-joint 3-point pen `(0,0,p=0)->(20,0,p=1)->(20,20,p=0)` smoothed-radius/adjacent-normal outline agreement with miss at `(20,-7)` untouched and smoothed mitered-edge hit in both modes, dashed butt-capped stroke `(0,0)->(100,0), w=4, strokeDashArray=[10,30]` gap at `(25,0), r=2` untouched with unchanged undo history in both modes + partial hit at `(5,0), r=2` cutting ONLY `[3,7]` into `[0,3]` (`strokeDashOffset=0`) and `[7,100]` (`strokeDashOffset=7`) with untouched downstream painted spans `[7,10]`, `[40,50]`, `[80,90]` preserved identically and restored by 1-step undo + whole-stroke hit at `(5,0), r=2`, dense-pattern tangency `strokeDashArray=[0.000001,0.000001], w=4`, stationary eraser `(50,3), r=1` across `round`/`butt`/`square` caps asserting load-independent `dashChecks <= (MAX_DASH_ENUM_CYCLES + 2) * (pattern.length / 2)`, closed self-intersecting pressure stroke `(0,0),(100,100),(0,100),(100,0), p=0.5, w=20` even-odd hole at `(50,50), r=1` untouched with unchanged undo history in both modes + adjacent painted witnesses `(25,25), r=1` and `(60,50), r=1` erasable in both modes, rotated & resized standalone `draw.freehand`, connected standalone `draw.freehand` with attached `edge.generic` single-run survivor keeping original `id` + edge and restoring in 1-step undo, connected standalone multi-run split returning `rejected: "has-references"` leaving stroke + edge untouched, disconnected multi-run split keeping original `id` on first run + unique ULIDs on extra runs, 1-point strokes, untouched misses, partial split pressure interpolation, atomic capacity rejection at `MAX_SKETCH_POINTS`, cancel rollback, and single-step undo)
     - `packages/core/src/freehand-gesture.test.ts` (extended/new; asserts explicit highlighter `opacity: 0`, `0.38`, and `1` persist and reload faithfully while omitted highlighter opacity defaults to `0.38`)
     - `packages/core/src/freehand/actions.test.ts` (new; asserts mixed-paint and pressured `flattenSketchToPath` rejection, single & multi-stroke `convertFreehandToSketch` `"incompatible-paint"` rejection on gradient/dashed/filled/custom-cap/effects without mutation, `convertElement` ID/edge preservation on 1-to-1 conversions, `"has-references"` rejection on 1-to-N / N-to-1 with attached `edge.generic`, supported flatten/explode/pack results, and single-step undo)
     - `packages/collab/src/diff.test.ts` (extended with two-client Yjs regression covering ordinary independent appends, competing same-stroke partial cuts, boundary stroke-cap appends `511+1+1 -> 513`, and boundary point-cap appends `> 20000`, asserting peer convergence, unique stroke IDs, non-duplicated ink, zero silent ink loss, `hasErrors === false` with `sketch.capacityExceeded` warning, JSONL save/reload roundtrip, and post-merge local preflight rejection)
     - `packages/core/src/semantic-field-audit.test.ts`.
4. **Slice 4 — Core SVG export & desktop export theme forwarding (`freehand-svg-export`)**:
   - Files: `packages/core/src/svg-export/theme.ts`, `packages/core/src/svg-export/shapes.ts`, `packages/core/src/svg-export/document.ts`, plus chained UI/desktop forwarding sub-plan (`dependsOn: freehand-svg-export`): `packages/ui-solid/src/raster-export.ts`, `packages/ui-solid/src/inspector/AssetExportSection.tsx`, `packages/ui-solid/src/ExportDialog.tsx`, `apps/desktop/src/App.tsx`.
   - Tests owned: `packages/core/src/svg-export/freehand-sketch.test.ts` (new; verifies light and dark `canvasMode` ink/surface values, unchanged legacy `draw.freehand` paint/pressure, explicit color precedence, explicit highlighter `opacity: 0`, `0.38`, `1`, `draw.sketch` `visual.style.opacity: 0` hiding background/border/pad/label/ink via one sketch-scoped `<g opacity="0">`, intermediate `visual.style.opacity: 0.5` combined with semitransparent strokes applying layer opacity once without duplicating `opacity` on container background/border/label, clipping, blendMode, rotation, and bounded O(1) `<pattern>` SVG output `< 4 KB` for a `1e9 x 1e9` dotted/grid/ruled sketch box) and `packages/ui-solid/src/raster-export.test.ts` (verifies desktop page, selection, and artboard SVG snapshots emit dark theme ink/surface when `canvasMode: "dark"` and preserve light/legacy defaults).
5. **Slice 5 — UI workspaces, palette, search, and desktop page switching (`freehand-ui-workspaces`)**:
   - Files: `packages/ui-solid/src/workspaces.ts`, `packages/ui-solid/src/shape-palette.ts`, `packages/ui-solid/src/shape-search.ts`, `packages/ui-solid/src/ShapePalette.tsx`, `packages/ui-solid/src/page-kind-ui.ts`, `apps/desktop/src/shell/workspace.ts`.
   - Tests owned: `packages/ui-solid/src/workspaces.test.ts`, `packages/ui-solid/src/cad-palette.test.ts`, `packages/ui-solid/src/freehand-palette.test.ts` (new; asserts all 15 non-`cad3d` modes expose `draw.sketch` and freehand tools while `cad3d` excludes them).
6. **Slice 6 — UI views, Toolbar entry, freehand preset bar, canvas input & shortcuts (`freehand-ui-canvas`)**:
   - Files: `packages/ui-solid/src/freehand-state.ts`, `packages/ui-solid/src/FreehandToolbar.tsx`, `packages/ui-solid/src/FreehandToolbar.css`, `packages/ui-solid/src/shapes/SketchView.tsx`, `packages/ui-solid/src/shapes/FreehandView.tsx`, `packages/ui-solid/src/shapes/ShapeView.tsx`, `packages/ui-solid/src/FreehandInput.tsx`, `packages/ui-solid/src/Canvas.tsx`, `packages/ui-solid/src/canvas/visual-units.tsx`, `packages/ui-solid/src/Toolbar.tsx`, `packages/ui-solid/src/PageList.tsx`, `packages/ui-solid/src/interaction/pointer.ts`, `packages/ui-solid/src/interaction/keyboard.ts`, `apps/desktop/src/styles/theme-tokens.test.ts` (add `FreehandToolbar.css` to `UI_SOLID_CHROME_FILES`).
   - (Split cleanly in Step 4 into focused ~4-file sub-plans chained with `dependsOn`.)
   - Tests owned: `packages/ui-solid/src/freehand-ui.test.ts` (new; DOM/interaction tests covering: rendered Toolbar keyboard activation of Pen and Freehand write from `Tool.Select` across all 15 non-`cad3d` workspaces + read-only disabling + `cad3d` exclusion; desktop `.nodetto-canvas` / `.nodetto-canvas-dark` + `.nodetto-shape-layer` token-scope checks for resolved dark-canvas theme ink, stable legacy `draw.freehand` paint, and explicit color precedence; drawing, direct ink entry, pressing `V` while entered then dragging moves the sketch, first `Escape` exits sketch edit keeping selection while second `Escape` clears selection, mid-swipe `Escape` cancels in-flight gesture, temporary Space pan preserves sketch edit state, erasing, and preset controls), `packages/ui-solid/src/interaction-creation.test.ts` (adding `Tool.FreehandMarker`, `Tool.FreehandHighlighter`, and `Tool.FreehandEraser` to `gestures`), `apps/desktop/src/styles/theme-tokens.test.ts`.
7. **Slice 7 — Inspector (`freehand-ui-inspector`)**:
   - Files: `packages/ui-solid/src/inspector/SketchSection.tsx`, `packages/ui-solid/src/inspector/StrokeSection.tsx`, `packages/ui-solid/src/Inspector.tsx`.
   - Tests owned: `packages/ui-solid/src/inspector/sketch-section.test.ts` (new; asserts pad style, label, overflow capacity notice, draw-inside toggle, clear, explode, flatten disabled/reason on mixed-paint sketch, and pack disabled/reason on gradient/dashed stroke).
8. **Slice 8 — CLI, native CLI parity, and docs (`freehand-cli-docs`, `dependsOn: freehand-svg-export`)**:
   - Files: `apps/cli/src/types-command.ts`, `apps/cli/src/export-command.ts`, `apps/cli/src/help.ts`, `apps/cli/src/capture-artwork.ts`, `apps/cli/src/native-parity/freehand.test.ts`, `docs/freehand.md`, `README.md`.
   - Tests owned: `apps/cli/src/types-command.test.ts`, `apps/cli/src/export-command.test.ts` (asserts `export --format svg --theme light|dark`, invalid `--theme` exit 2, and unchanged default export), `apps/cli/src/capture-command.test.ts`, `apps/cli/src/edit/label-field.test.ts`, `apps/cli/src/native-parity/freehand.test.ts` (built with isolated `CARGO_TARGET_DIR` under `target/` and `CARGO_TERM_QUIET=true cargo build --release -p nodetto-cli`, testing both `export --format svg --theme light|dark` and `capture --theme light|dark` parity).

Final integration verification (run once all slices land):
- `bun run typecheck`
- `bun run lint`
- `mise run verify`
- `mise run test-cli`
