# Architectural Blueprint and Floor-Plan Drafting Mode (`floorplan`)

Status: accepted design for branch `feat/floorplan-mode`.

This document specifies the additive architectural blueprint and floor-plan drafting mode (`floorplan`) across IR, Core, Lean 4 formal verification, UI, IO, CLI, and documentation. All open design questions are resolved here with explicit defaults; no separate user-QA document is required.

## 1. Goals and Non-Goals

Goals:
- Add a dedicated architectural floor-plan page kind and editing mode (`floorplan`), distinct from the existing `architecture` diagram page kind and isolated from `cad3d`.
- Author floor plans in real-world integer millimetres (`mm`) with page-level architectural scale metadata (default `1:50`, supporting `1:20`, `1:25`, `1:50`, `1:100`, `1:200`, `1:500`, and custom positive integer ratios).
- Support 10 semantic element types (`floorplan.wall`, `floorplan.door`, `floorplan.window`, `floorplan.room`, `floorplan.stair`, `floorplan.column`, `floorplan.fixture`, `floorplan.dimension`, `floorplan.grid_axis`, `floorplan.annotation`) with deterministic JSONL persistence and lossless round-trip without bumping `SCHEMA_VERSION`.
- Provide exact wall-hosted opening clamping, sorted/disjoint wall-cut intervals, wall corner/T-junction caps, exact integer shoelace room area and perimeter, architectural lint checks (CLI `lint` + UI Problems panel), SVG export, and PNG capture in both light and dark themes.
- Formally verify the core floor-plan invariants in Lean 4 (`Nodetto.Floorplan`, Section 6.10 of `design-docs/specs/design-formal-verification.md`) with zero `sorry`, zero extra axioms, zero open statements, and deterministic conformance vectors (`formal/vectors/floorplan.json`) verified against the TypeScript implementation.
- Preserve identical lint, edit, export, and capture behavior between the Bun CLI and the native Rust + embedded-JS CLI (`nodetto-cli`).

Non-goals:
- No 3D BIM/IFC export, no structural/MEP engineering simulation, no multi-story elevation linking.
- No server code, auth logic, secrets, or deployment configuration.
- No new runtime or Lean dependencies (core Lean 4.36.0 + Std only; all architectural symbols drawn from first principles).
- No changes to `SCHEMA_VERSION`, existing `architecture` / `cad3d` / other page kinds, or existing document formats.

## 2. Recorded Design Defaults

| Decision | Default / Rule | Rationale |
| --- | --- | --- |
| Default page scale | `1:50` (`ratio: 50`, `unit: "mm"`, `gridMm: 50`) | Standard architectural working floor-plan scale; standard presets `1:20`, `1:25`, `1:50`, `1:100`, `1:200`, `1:500` are offered in UI, and any integer `ratio` in `[1, 10000]` is accepted. |
| Paper-to-canvas factor | `FLOORPLAN_PAPER_UNITS_PER_MM = 4` (`canvasUnits = (mm * 4) / ratio`) | Exact integer conversion for common metric increments at `1:50` (`1000 mm = 80 px`, `200 mm wall = 16 px`, `900 mm door = 72 px`) and `1:100` (`1000 mm = 40 px`). |
| Coordinate & numeric domain bounds | Point coordinates `FloorplanPointMm`: `±1_000_000` mm (`±1 km`); derived wall length `wallLengthMm`: `[0, 2_828_427]` mm; opening `offsetMm`: `[-10_000_000, 10_000_000]` mm, `widthMm`: `[1, 100_000]` mm; room vertices: `0..512`; scale ratio: `[1, 10_000]` | Every intermediate product and sum (`dx^2 + dy^2 <= 8e12`, `mm * 400`, `offsetMm + widthMm`, 512-term shoelace sum `<= 1.024e15`) stays strictly inside `Number.MAX_SAFE_INTEGER`, matching Lean B9 exactly. |
| Default wall dimensions | `thicknessMm: 200`, `heightMm: 2800`, `kind: "exterior"` | Standard metric exterior wall; interior partitions default to `120 mm` when created via interior preset or inspector edit. |
| Opening `offsetMm` convention | Distance in integer mm from `wall.start` to the start edge of the opening (`[offsetMm, offsetMm + widthMm]`) | Avoids half-width rounding ambiguity for odd widths, keeps all interval arithmetic exact integers, and aligns 1-to-1 with Lean `IntervalMm`. |
| Minimum wall length lint threshold | `FLOORPLAN_MIN_WALL_LENGTH_MM = 50` mm (`dx^2 + dy^2 < 2500`) | Flags zero-length and sub-50 mm sliver walls as `error` (`floorplan.wall-degenerate`) without rejecting files at JSONL parse time. |
| Narrow door / passage warning threshold | `FLOORPLAN_MIN_DOOR_WIDTH_MM = 800` mm | Standard residential/accessible clear passage benchmark; default door width is `900 mm`, while doors narrower than `800 mm` emit a `warning` (`floorplan.door-narrow`). |
| Reference deletion policy | `onReferenceDeleted: "detach"` on `floorplan.wall` (`startJunctionWallId`, `endJunctionWallId`), `floorplan.door` (`hostWallId`), and `floorplan.window` (`hostWallId`) | Deleting a trunk/host wall clears those references cleanly rather than silently destroying branches or configured openings; detached openings remain selectable and fall back to `visual.x`/`visual.y`, and branch walls keep their coordinates and IDs intact. |
| Room validity & area display | Usable area is computed and displayed only for a closed, simple boundary (`closed !== false`, `>= 3` vertices, nonzero shoelace area, no non-adjacent edge crossings): `areaM2 = abs(shoelaceDoubled) / 2_000_000` formatted to 2 decimals (`"24.00 m²"`), optional `"sqft"` (`areaM2 * 10.7639104167`, 1 decimal) | Exact integer shoelace works on valid convex and concave rooms in either winding; self-crossing, unclosed, and zero-area rooms remain loadable/editable, emit `floorplan.room-degenerate`, and suppress usable-area display. |
| Existing `LINT_NO_PAGES_MESSAGE` | Keep unchanged | Existing tests (`apps/cli/src/breadboard-commands.test.ts`) assert the exact string for documents with no lintable pages. |

## 3. IR Model and Validation (`packages/ir`)

### 3.1 Page Kind, Dedicated Mode, and Scale Metadata

- `packages/ir/src/floorplan.ts`:
  - `FLOORPLAN_PAGE_KIND = "floorplan"`
  - `FLOORPLAN_MAX_COORD_MM = 1_000_000`
  - `FLOORPLAN_SCALE_RATIOS = [20, 25, 50, 100, 200, 500] as const`
  - `FLOORPLAN_UNITS = ["mm", "cm", "m"] as const`
  - `FLOORPLAN_DEFAULT_SCALE: FloorplanScale = { ratio: 50, unit: "mm", gridMm: 50 }`
  - `FloorplanScale`:
    ```ts
    export interface FloorplanScale {
      readonly ratio: number;           // integer in [1, 10000]
      readonly unit?: FloorplanUnit;    // "mm" | "cm" | "m", default "mm"
      readonly gridMm?: number;         // integer in [1, 10000], default 50
    }
    ```
  - `FloorplanPointMm`: `{ readonly x: number; readonly y: number }` (integers within `±FLOORPLAN_MAX_COORD_MM`).
  - `isFloorplanElementType(type)` and `isFloorplanTypeName(type)` (`type.startsWith("floorplan.")`).
- `packages/ir/src/types.ts`:
  - Add `FLOORPLAN_PAGE_KIND` to `PAGE_KINDS` (existing `"architecture"` stays unchanged).
  - Add `"floorplan"` to `PAGE_MODES` and `DEDICATED_PAGE_MODES` so `pageModeOf({ kind: "floorplan", mode })` always returns `"floorplan"`, while `pageModeOf({ kind: "architecture", mode: undefined })` remains `undefined`.
  - Add optional `readonly floorplanScale?: FloorplanScale` to `Page`.
- `packages/ir/src/page-content.ts`:
  - Rule R remains intact and enforces isolation without breaking `Nodetto.CadEnclosure`:
    - `cad.*` elements are accepted only on `cad3d` pages (rejected on `floorplan`).
    - `cad3d` pages accept only `cad.*` and `category === "resource"` elements (every `floorplan.*` type has category `"node"` or `"annotation"`, so `cad3d` rejects all `floorplan.*`).
    - `floorplan` pages accept `floorplan.*`, shared resources (`design.guide`, `design.token`, `design.text-style`, `image.raster`), and general annotations/containers (`text.note`, `group`, `frame`, etc.).
- `packages/ir/src/validate.ts`:
  - Validate optional `page.floorplanScale`: `ratio` integer in `[1, 10000]`, optional `unit` in `FLOORPLAN_UNITS`, optional `gridMm` integer in `[1, 10000]`, warn on unknown fields.
  - Do not bump `SCHEMA_VERSION`.

### 3.2 Element Types (`packages/ir/src/registry/floorplan.ts`)

All 10 types register in `ELEMENT_TYPES` and `SemanticByType` with deterministic `keyOrder` and integer-mm validation:

1. `floorplan.wall` (`category: "node"`, `onReferenceDeleted: "detach"`, references: `startJunctionWallId`, `endJunctionWallId`)
   - `start: FloorplanPointMm`, `end: FloorplanPointMm`, `thicknessMm: number` (integer `[10, 5000]`), `heightMm?: number` (integer `[100, 100000]`), `kind: "exterior" | "interior" | "partition" | "structural" | "curtain"`, `startJunctionWallId?: ElementId`, `endJunctionWallId?: ElementId`, `label?: string`.
   - Optional `startJunctionWallId` / `endJunctionWallId` (validated as optional non-empty strings, included in `keyOrder` and `references: (s) => refFields(s, ["startJunctionWallId", "endJunctionWallId"])`) record the authored trunk wall for interior T-junctions without altering wall IDs or hosted opening offsets.
   - Zero-length walls (`start == end`) are permitted by IR validation so `floorplan.wall-degenerate` lint reports them cleanly.
2. `floorplan.door` (`category: "node"`, `onReferenceDeleted: "detach"`, reference: `hostWallId`)
   - `hostWallId?: ElementId`, `offsetMm: number` (integer `[-10_000_000, 10_000_000]`), `widthMm: number` (integer `[1, 100_000]`), `heightMm?: number` (integer `[1, 100_000]`), `swing: "single-left" | "single-right" | "double" | "sliding" | "pocket" | "bifold" | "opening"`, `hinge: "start-left" | "start-right" | "end-left" | "end-right"`, `swingAngleDeg?: number` (integer `[15, 180]`), `label?: string`.
3. `floorplan.window` (`category: "node"`, `onReferenceDeleted: "detach"`, reference: `hostWallId`)
   - `hostWallId?: ElementId`, `offsetMm: number` (integer `[-10_000_000, 10_000_000]`), `widthMm: number` (integer `[1, 100_000]`), `heightMm?: number` (integer `[1, 100_000]`), `sillHeightMm?: number` (integer `[0, 100_000]`), `kind?: "fixed" | "casement" | "sliding" | "awning" | "bay"`, `label?: string`.
4. `floorplan.room` (`category: "node"`, `onReferenceDeleted: "detach"`, no references)
   - `name: string`, `polygon: readonly FloorplanPointMm[]` (0..512 vertices), `finish?: "none" | "wood" | "tile" | "carpet" | "concrete" | "stone" | "terrace"`, `ceilingHeightMm?: number` (integer `[100, 100_000]`), `closed?: boolean` (default `true`), `showArea?: boolean` (default `true`), `unit?: "m2" | "sqft"`.
   - Degenerate (`< 3` vertices, zero area, or self-crossing non-adjacent edges) or unclosed (`closed: false`) rooms remain loadable and editable in JSONL and are reported by `floorplan.room-degenerate`.
5. `floorplan.stair` (`category: "node"`, `onReferenceDeleted: "detach"`, no references)
   - `kind: "straight" | "l-shaped" | "u-shaped" | "spiral"`, `origin: FloorplanPointMm`, `widthMm: number` (integer `[100, 50_000]`), `lengthMm: number` (integer `[100, 100_000]`), `treads: number` (integer `[2, 64]`), `direction?: "up" | "down"`, `label?: string`.
6. `floorplan.column` (`category: "node"`, `onReferenceDeleted: "detach"`, no references)
   - `shape: "rectangle" | "circle" | "i-beam"`, `center: FloorplanPointMm`, `widthMm: number` (integer `[50, 20_000]`), `depthMm: number` (integer `[50, 20_000]`), `label?: string`.
7. `floorplan.fixture` (`category: "node"`, `onReferenceDeleted: "detach"`, no references)
   - `kind: "sink" | "toilet" | "shower" | "bathtub" | "stove" | "fridge" | "washer" | "bed-single" | "bed-double" | "sofa" | "table-rect" | "table-round" | "desk" | "chair"`, `origin: FloorplanPointMm`, `widthMm: number` (integer `[50, 20_000]`), `depthMm: number` (integer `[50, 20_000]`), `label?: string`.
8. `floorplan.dimension` (`category: "annotation"`, `onReferenceDeleted: "detach"`, no references)
   - `start: FloorplanPointMm`, `end: FloorplanPointMm`, `offsetMm: number` (integer `[-100_000, 100_000]`), `unit?: FloorplanUnit`, `prefix?: string`, `labelOverride?: string`.
9. `floorplan.grid_axis` (`category: "annotation"`, `onReferenceDeleted: "detach"`, no references)
   - `label: string`, `start: FloorplanPointMm`, `end: FloorplanPointMm`, `bubbleAt?: "start" | "end" | "both"`.
10. `floorplan.annotation` (`category: "annotation"`, `onReferenceDeleted: "detach"`, no references)
    - `kind: "north-arrow" | "elevation-marker" | "section-cut" | "callout" | "level-marker"`, `origin: FloorplanPointMm`, `end?: FloorplanPointMm`, `label?: string`, `angleDeg?: number` (integer `[0, 359]`), `sizeMm?: number` (integer `[100, 20_000]`).

## 4. Core Geometry, Scale, Lint, and SVG Export (`packages/core`)

All core modules live under `packages/core/src/floorplan/` with zero DOM or Node APIs and full `noUncheckedIndexedAccess` typing. Per-element work stays linear (`O(N)` or `O(N log N)` for sorting openings per wall), with no regex or per-character loops in hot paths so the embedded JS interpreter in native `nodetto-cli` runs fast.

### 4.1 Scale Conversion (`scale.ts`)

- `FLOORPLAN_PAPER_UNITS_PER_MM = 4`
- `resolveFloorplanScale(page?: Pick<Page, "floorplanScale">): Required<FloorplanScale>` returns `{ ratio: 50, unit: "mm", gridMm: 50 }` merged with any authored `page.floorplanScale`.
- `mmToCanvas(mm: number, ratio: number): number`: `ratio <= 0 ? 0 : (mm * 4) / ratio`.
- `mmToCanvasCenti(mm: number, ratio: number): number`: `ratio <= 0 ? 0 : Math.floor((mm * 400) / ratio)` (exact mirror of Lean `Nodetto.Floorplan.mmToCanvasCenti`).
- `canvasToMm(units: number, ratio: number): number`: `Math.round((units * ratio) / 4)`.
- `formatLengthMm(mm: number, unit: FloorplanUnit): string`: `"3200 mm"` / `"320 cm"` / `"3.20 m"`.
- `formatAreaMm2(areaMm2: number, unit: "m2" | "sqft"): string`: `"24.00 m²"` / `"258.3 sq ft"`.

### 4.2 Walls, Snapping, and Junctions (`walls.ts`)

- `wallLengthMm(start: FloorplanPointMm, end: FloorplanPointMm): number`: exact integer `Math.floor(Math.sqrt(dx * dx + dy * dy))` (maximum `2_828_427` mm across `±1_000_000` mm endpoints).
- `isInteriorJunctionContact(point: FloorplanPointMm, trunk: { start: FloorplanPointMm; end: FloorplanPointMm }): { sMm: number; crossAbs: number } | null`: pure `O(1)` exact safe-integer geometric verifier:
  - Let `A = trunk.start`, `B = trunk.end`, `dx = B.x - A.x`, `dy = B.y - A.y`, `denom = dx * dx + dy * dy`, `L = wallLengthMm(A, B)`.
  - Return `null` when `L < 2` (no strict integer interior `1 <= sMm <= L - 1` exists).
  - Compute `sMm = Math.round(((point.x - A.x) * dx + (point.y - A.y) * dy) / denom * L)` and `crossAbs = Math.abs((point.x - A.x) * dy - (point.y - A.y) * dx)` (all products `<= 8 * 10^{12} < Number.MAX_SAFE_INTEGER`).
  - Return `{ sMm, crossAbs }` iff `1 <= sMm && sMm <= L - 1 && crossAbs <= 2 * L` (`T_JUNCTION_TOLERANCE_MM = 2` mm, admitting integer-mm rounding on diagonal walls such as trunk `(0, 999) -> (2000, 1000)` with branch endpoint `(1200, 1000)` where `sMm = 1200` and `crossAbs = 800 <= 4000`); otherwise return `null`.
- `snapPointMm(point, walls, gridMm, snapRadiusMm = 150)`: single `O(W)` pass returning `{ point: FloorplanPointMm; snapKind: "endpoint" | "interior" | "grid"; junctionWallId?: ElementId }`:
  1. Nearest existing wall endpoint within `snapRadiusMm` (L-corner: `snapKind: "endpoint"`, `junctionWallId: undefined`; ties broken by smallest `(distSq, wall.id, endpointIndex)`).
  2. Nearest orthogonal projection onto an existing wall centerline interior within `snapRadiusMm`, rounded to integer mm `rounded = (Math.round(projX), Math.round(projY))` that satisfies `isInteriorJunctionContact(rounded, wall) !== null` (T-junction: `snapKind: "interior"`, `junctionWallId: trunk.id`; ties broken by smallest `(distSq, wall.id)`).
  3. Otherwise snap both axes to `gridMm` (`snapKind: "grid"`, `junctionWallId: undefined`).
- `wallJunctionCaps(walls, cutIntervalsByWall)`: computes shared canvas and SVG junction geometry in strictly linear render time by resolving authored trunk references by ID rather than running an unbounded render-time geometric search, keeping wall IDs and hosted `offsetMm` values untouched:
  - **Coincident endpoint L-corners (`O(W)`)**: indexed via exact `"${x},${y}"` endpoint map for vertices where 2+ walls share an endpoint.
  - **Interior T-junction association via authored trunk references (`O(W)` lookup, zero render-time search)**:
    - Build `wallById = new Map(walls.map((w) => [w.id, w]))` once (`O(W)`).
    - For each wall `branch` and each endpoint (`start` with `branch.startJunctionWallId`, `end` with `branch.endJunctionWallId`): if a trunk ID is present, resolve `trunk = wallById.get(trunkId)` in `O(1)`, skip when `!trunk || trunk.id === branch.id`, and verify `isInteriorJunctionContact(P, trunk)` in `O(1)` using exact integer arithmetic (`T_JUNCTION_TOLERANCE_MM = 2` mm, zero floating-point pruning margin).
    - Endpoints with no authored trunk reference, missing/self trunk IDs, or out-of-tolerance coordinates (including near-tolerance scores `> 2` mm such as `2 + x / a`) emit no interior T-junction cap without throwing.
  - **Respecting hosted opening cuts (`O(log K)` per junction)**:
    - For an **L-corner** at endpoint `P`, inspect the first/last cut interval of each incident wall (`O(1)` on sorted `cutIntervalsByWall.get(wall.id)`): if any incident wall has a hosted cut touching `P` (`cut.startMm === 0` at `wall.start` or `cut.endMm === L` at `wall.end`), suppress the corner cap on the cut void so the opening cut remains cleanly open.
    - For an **interior T-junction** where `branch` meets `trunk` at `sMm ∈ (0, L)`, binary-search `cutIntervalsByWall.get(trunk.id)` (`O(log K)`, already sorted and disjoint from `wallCutIntervals`). If `sMm` lies inside any cut `[cut.startMm, cut.endMm]`, emit no T-junction fill across the void. If the junction patch span `[sMm - branchHalfThickness, sMm + branchHalfThickness]` partially overlaps an adjacent cut interval on `trunk`, clip the patch span to the solid trunk segment outside `[cut.startMm, cut.endMm]` so hosted opening voids are never covered or bridged.
    - Otherwise emit the continuous L-corner or T-junction cap polygon consumed identically by `FloorplanShapeView` (canvas) and `renderFloorplanShape` (SVG export).
  - **Authored trunk-reference lifecycle**:
    - **UI creation & snapping (`packages/ui-solid/src/interaction/creation.ts`)**: `Tool.FloorplanWall` snaps Click 1 (`startSnap`) and Click 2 (`endSnap`) via `snapPointMm` (`O(W)` per interactive snap) and records `startJunctionWallId: startSnap.junctionWallId` and `endJunctionWallId: endSnap.junctionWallId` when `snapKind === "interior"` (if Shift angle constraint alters Click 2's endpoint, retain `endJunctionWallId` only if `isInteriorJunctionContact(endMm, trunk)` still succeeds).
    - **CLI creation & edits (`apps/cli/src/edit/operations/elements.ts`, `apps/cli/src/edit/batch.ts`)**: `startJunctionWallId` and `endJunctionWallId` are optional semantic reference fields accepted by CLI `add` and `update`, resolved via existing `batch.resolveReferences` (`@ref` strings where e.g. `"@trunk"` resolves to the generated ID of an earlier operation in the same batch with `ref: "trunk"`, or full element IDs, `O(1)` per field; `null` in `update` explicitly clears/removes the optional field). Batch `add` performs no hidden `O(W^2)` geometric scan; interior T-junctions are explicitly authored (mirroring `hostWallId` on `floorplan.door` and `floorplan.window`).
    - **JSONL / Yjs save & reload (`packages/io`, `packages/collab`)**: persisted deterministically in `element.semantic` via `keyOrder` and restored losslessly on reload in `O(1)` per wall with zero geometric rescan. Existing documents without these optional fields remain valid without bumping `SCHEMA_VERSION`.
    - **Host & branch wall movement and edits (`packages/core/src/editor/transform.ts`, `updateSemantic`)**: moving a branch and its referenced trunk together preserves `startJunctionWallId` / `endJunctionWallId` unchanged; moving a branch alone checks `isInteriorJunctionContact` in `O(1)` and clears any stale reference in the same `updateSemantic` command; moving one or more walls in `planElementMoves` performs at most one `O(W)` pass over page walls to clear stale references on unmoved branches whose referenced moved trunk no longer satisfies `isInteriorJunctionContact`, all inside `Editor.moveElements`'s single undoable batch (undo restores prior references automatically). If a trunk's endpoints are edited directly via raw `updateSemantic` (Inspector or CLI `update`), `wallJunctionCaps` still re-verifies `isInteriorJunctionContact` in `O(1)` on render so a moved or shortened trunk never draws a detached T-junction cap.
    - **Host deletion & copy/paste (`packages/core/src/commands.ts`, `packages/core/src/references.ts`)**: `floorplan.wall`'s registered `references` and `onReferenceDeleted: "detach"` automatically omit `startJunctionWallId` / `endJunctionWallId` on referencing branches in `resolveRemovals` when a trunk wall is deleted (single undoable batch, `O(W)` over the reference index) and remap/detach cleanly during copy/paste (`selfContained`), leaving branch wall IDs, coordinates, and hosted opening `offsetMm` values untouched.
  - **Work bound**:
    - **Render / SVG export query (`wallJunctionCaps`)**: strictly **`O(W + J log K)`** (`<= 2W` `O(1)` Map lookups and exact integer `isInteriorJunctionContact` checks, where `J <= 2W` is the count of authored interior junctions and `K` is cuts per trunk; `O(W)` when `K = O(1)`). Doubling wall count from `250` to `500` grows work by at most **`2.0x`** across every fixture: near-tolerance (`n = 125` and `n = 250`, `<= 125 -> 250` checks, `0` junctions), overlapping-AABB (`n = 125` and `n = 250`, `0` horizontal junctions), `250 horizontal × 250 diagonal` crossing grid (`0` swaps, `0` junctions), `500`-wall collinear stack, and `500`-wall spaced parallel stack.
    - **Interactive snap & move update paths**: `O(W)` per interactive `snapPointMm` call, `O(1)` per CLI `add`/`update` reference resolution and JSONL reload, and `O(W)` total per `planElementMoves` or `resolveRemovals` batch regardless of how many walls move or are deleted together.

### 4.3 Hosted Openings & Wall-Cut Intervals (`openings.ts`)

- `clampOpening(wallLengthMm: number, op: { offsetMm: number; widthMm: number }): IntervalMm | null`:
  - Returns `null` when `wallLengthMm <= 0 || op.widthMm <= 0`.
  - Otherwise `effWidth = Math.min(op.widthMm, wallLengthMm)`, `maxStart = wallLengthMm - effWidth`, `startMm = Math.max(0, Math.min(op.offsetMm, maxStart))`, returns `{ startMm, endMm: startMm + effWidth }`.
- `wallCutIntervals(wallLengthMm: number, openings: readonly OpeningInput[]): IntervalMm[]`:
  - Maps `clampOpening`, filters non-null, sorts by `(a.startMm - b.startMm) || (a.endMm - b.endMm)`, and merges adjacent overlapping/touching intervals (`next.startMm <= curr.endMm`) in a single linear pass, producing strictly sorted, pairwise disjoint intervals within `[0, wallLengthMm]`.
- `wallSolidSegments(wallLengthMm: number, cuts: readonly IntervalMm[]): IntervalMm[]`:
  - Returns the complementary solid wall runs `[0, s0], [e0, s1], ..., [e_{m-1}, wallLengthMm]` omitting zero-length runs.
- `openingWorldPose(wall, opening)`: computes the world mm start/end/center, unit tangent, unit normal, and canvas rotation angle along the host wall.

### 4.4 Rooms (`room.ts`)

- `shoelaceDoubled(polygon: readonly FloorplanPointMm[]): number`:
  - Exact integer cyclic sum $\sum_{i=0}^{n-1} (x_i y_{(i+1)\bmod n} - x_{(i+1)\bmod n} y_i)$ (`0` when `n < 3`). Kept pure and unconditional for exact algebraic calculation and formal conformance testing against `formal/vectors/floorplan.json`.
- `isSimplePolygonMm(polygon: readonly FloorplanPointMm[]): boolean`:
  - Verifies in strictly `O(V log V)` worst-case time (zero dependencies, pure safe-integer arithmetic) that `polygon` forms a simple boundary across the full `0..512` vertex domain:
  - **O(V) pre-checks**: require `polygon.length >= 3`, `shoelaceDoubled(polygon) !== 0`, and all vertices pairwise distinct via a `"${x},${y}"` `Set` (immediately rejecting zero-length edges and non-adjacent vertex-on-vertex touches).
  - **Unified forbidden-intersection predicate (`forbiddenIntersection(e1, e2)`)**: applied identically across Phase 1, Phase 2, and Phase 3:
    - **Adjacent polygon edges** (sharing one polygon vertex `V_shared`): allowed to intersect ONLY at their single shared vertex `V_shared`; `forbiddenIntersection(e1, e2)` returns `true` iff they overlap collinearly (180-degree foldback: `orient(V_shared, other1, other2) === 0` and `(other1 - V_shared) · (other2 - V_shared) > 0`). Ordinary corners — including two adjacent edges meeting at a shared left or right endpoint such as the closed triangle `(0, 0), (1000, 1000), (2000, 0)` — return `false`.
    - **Non-adjacent polygon edges**: `forbiddenIntersection(e1, e2)` returns `true` for ANY intersection (proper crossing, endpoint-on-interior T-touch, endpoint-on-endpoint touch, or collinear overlap) using exact safe-integer orientation and bounding-box checks.
  - **Shamos-Hoey ordered sweep-line (`O(V log V)`)**:
    - Partition positive-length edges `E_i = (p_i, p_{(i+1) mod V})` into non-vertical edges (oriented `left.x < right.x`) and vertical edges (oriented `low.y < high.y` at fixed `x`).
    - Sort events by `(x, phase, y, edgeIndex)` with strict phase order at each `x`: **(1) non-vertical LEFT endpoints**, **(2) vertical edges at `x`**, **(3) non-vertical RIGHT endpoints**. Keeping ending edges active until phase 3 guarantees every coincident touch at `x` is simultaneously present in the active set.
    - Maintain active non-vertical edges in a zero-dependency balanced BST storing direct node handles per edge (`nodeOfEdge[edgeIndex]`, so Phase 3 deletion and `pred`/`succ` lookup are `O(log V)` without re-searching tied right-endpoint keys), ordered by exact rational `y_e(x_sweep)` decomposed as integer quotient + remainder `y0 + q + r / dx` (`0 <= r < dx <= 2 * 10^6`, comparing `r1 * dx2` vs `r2 * dx1 <= 4 * 10^{12} < Number.MAX_SAFE_INTEGER` with zero floating-point drift and zero `BigInt`), breaking ties at equal `(x, y)` by exact slope `dy1 * dx2 - dy2 * dx1` (then `edgeIndex`).
    - **Phase 1 (insert non-vertical edge `e`)**: test `forbiddenIntersection(e, existing)` if an active edge compares equal at `(x, y)`, and test `forbiddenIntersection(e, pred)` and `forbiddenIntersection(e, succ)` against immediate BST neighbors only (at most 2 checks per edge); return `false` if any returns `true`.
    - **Phase 2 (vertical edges at `x`)**:
      - Sort vertical edges sharing `x` by `(low.y, high.y)` and test `forbiddenIntersection(prev, next)` on adjacent vertical pairs (rejecting any overlap `next.low.y < prev.high.y` or non-adjacent endpoint touch `next.low.y === prev.high.y`, while allowing adjacent collinear continuation sharing a single vertex with disjoint interiors).
      - For each vertical edge `v = [low.y, high.y]`, `lowerBound` into the active non-vertical BST at `low.y` (`O(log V)`) and step forward while `y_e(x) <= high.y`: test `forbiddenIntersection(v, e)` and immediately return `false` if `true`, so at most the 2 adjacent edges sharing `(x, low.y)` and `(x, high.y)` are traversed before stopping (`O(log V)` per vertical edge).
    - **Phase 3 (remove non-vertical edge `e`)**: using `nodeOfEdge[e]`, test `forbiddenIntersection(e, pred)` and `forbiddenIntersection(e, succ)` before deletion (catching right-endpoint non-adjacent T-touches while permitting adjacent shared right endpoints), remove `e`, then test `forbiddenIntersection(pred, succ)` on the newly adjacent pair; return `false` if any returns `true`.
    - Valid convex and concave rooms (including the closed triangle `(0, 0), (1000, 1000), (2000, 0)` with area `1,000,000 mm²` and a 510-vertex serpentine boundary with 254 overlapping horizontal runs) complete in `O(V log V)` with at most `O(V)` intersection tests total, in either CW or CCW winding.
- `roomValidity(room: FloorplanRoomSemantic)`:
  - Shared single source of truth used by lint, Inspector, canvas, and SVG export:
  - Returns `{ valid: false, reason: "unclosed" }` when `room.closed === false`;
  - `{ valid: false, reason: "too-few-vertices" }` when `room.polygon.length < 3`;
  - `{ valid: false, reason: "zero-area" }` when `shoelaceDoubled(room.polygon) === 0`;
  - `{ valid: false, reason: "self-intersecting" }` when `!isSimplePolygonMm(room.polygon)`;
  - Otherwise `{ valid: true, areaMm2: Math.abs(shoelaceDoubled(room.polygon)) / 2 }`.
- `roomAreaMm2(roomOrPolygon)`: returns `Math.abs(shoelaceDoubled(polygon)) / 2` for raw polygons; UI/SVG usable-area display calls `roomValidity(room)` and suppresses the area readout whenever `valid === false` (rendering outline and name only so invalid rooms stay editable).
- `roomPerimeterMm(polygon, closed = true)`: rounded sum of Euclidean edge lengths (closing edge included only when `closed !== false`).
- `polygonCentroidMm(polygon)`: area-weighted centroid (falling back to vertex mean when degenerate) for room name + area label placement.
- `pointInPolygonMm(point, polygon)`: ray-casting containment for hit testing.

### 4.5 Architectural Lint (`lint.ts`)

Pure linear/log-linear analysis exported as `lintFloorplanPage(document: Document, pageId: PageId): readonly FloorplanLintFinding[]` and helper predicates mirrored in Lean:

- `isOpeningOutOfBounds(wallLengthMm: number, op: OpeningInput): boolean`:
  `wallLengthMm <= 0 || op.offsetMm < 0 || op.widthMm <= 0 || op.offsetMm + op.widthMm > wallLengthMm`.
- `hasOpeningOverlap(openings: readonly OpeningInput[]): boolean`:
  filters `widthMm > 0`, sorts by `(startMm, endMm)`, scans adjacent pairs for `next.startMm < prev.endMm`.
- Rules emitted by `lintFloorplanPage` (sorted deterministically by `elementId`, then `ruleId`):
  1. `floorplan.wall-degenerate` (`error`): `floorplan.wall` with `dx*dx + dy*dy < 2500` (length `< 50 mm`).
  2. `floorplan.opening-host-missing` (`error`): `floorplan.door` or `floorplan.window` whose `hostWallId` is set but does not reference a `floorplan.wall` on the same page.
  3. `floorplan.opening-out-of-bounds` (`error`): hosted `floorplan.door` or `floorplan.window` on a same-page wall where `isOpeningOutOfBounds(wallLengthMm(wall.start, wall.end), op)` is `true`.
  4. `floorplan.opening-overlap` (`error`): hosted openings on the same wall whose positive-width intervals strictly overlap (`curr.startMm < activeMaxEnd` in sorted order; touching endpoints are allowed).
  5. `floorplan.room-degenerate` (`error`): `floorplan.room` where `!roomValidity(room).valid` — covering `unclosed` (`closed === false`), `too-few-vertices` (`polygon.length < 3`), `zero-area` (`shoelaceDoubled === 0`), and `self-intersecting` (non-adjacent boundary edges cross or touch, such as a bowtie polygon with nonzero algebraic shoelace sum).
  6. `floorplan.door-narrow` (`warning`): `floorplan.door` with `widthMm < 800`.
  7. `floorplan.grid-axis-duplicate` (`warning`): `floorplan.grid_axis` whose trimmed uppercased label is non-empty and duplicates an earlier `floorplan.grid_axis` on the same page.

### 4.6 ShapeUtils, Context, Commands, Shared Semantic Movement, and SVG Export

- `ShapeContext` (`packages/core/src/shape-util.ts` and `packages/core/src/hit-test.ts`): add optional `page?(pageId: PageId): Page | undefined`, supplied by `createShapeContext` via `store.getPage(pageId)`.
- `packages/core/src/shapes/floorplan.ts`: registers `floorplanShapeUtils` for all 10 types in `createDefaultRegistry()`. Bounds and hit-testing convert integer-mm semantics through `resolveFloorplanScale(context.page?.(element.page))`. `stair`, `column`, `fixture`, and `annotation` honor `visual.rotation`.
- `packages/core/src/commands.ts` & `packages/core/src/editor/facade/page-editing.ts`: validate and apply `floorplanScale` in `updatePage` (with undo restoration) and expose `editor.setPageFloorplanScale(id, scale)`.
- **Shared semantic movement (`packages/core/src/editor/transform.ts` & `packages/core/src/floorplan/geometry.ts`)**:
  - Pointer drag (`packages/ui-solid/src/interaction/transform.ts`), keyboard nudge, and CLI `move` (`apps/cli/src/edit/operations/elements.ts`) all route through `Editor.moveElements`, which calls `movableOrigins` and `planElementMoves` in `packages/core/src/editor/transform.ts`.
  - Mirror the existing `isPcbElementType` semantic-move pattern for `isFloorplanElementType`:
    - `floorplanAnchorMm(element, store)`: returns the integer-mm reference point (`start` for `wall`/`dimension`/`grid_axis`, `polygon[0]` for `room`, `origin` for `stair`/`fixture`/`annotation`, `center` for `column`, world start-edge point along host wall for hosted `door`/`window`, and `null` for unhosted `door`/`window` which fall back to `visual.x`/`visual.y`).
    - `movableOrigins(store, ids)`: for each `floorplan.*` leaf with a non-null `floorplanAnchorMm`, converts the anchor via `pointMmToCanvas(anchorMm, ratio)` using the owning page's `resolveFloorplanScale(store.getPage(leaf.page)).ratio`, returning `{ id, x, y }` even when `element.visual` has no `x`/`y`.
    - `planElementMoves(store, moves)`:
      - Builds `movingIds = new Set(moves.map((m) => m.id))`.
      - For a hosted `floorplan.door` or `floorplan.window` whose `hostWallId` is ALSO in `movingIds`, emits NO command (the opening's `offsetMm` is relative to `wall.start`, so it translates once with its wall without double-moving).
      - For a hosted `floorplan.door` or `floorplan.window` moved alone (`hostWallId` not in `movingIds`), converts target canvas `(move.x, move.y)` to integer mm using the owning page scale, projects orthogonally onto the host wall centerline (`projectPointOntoWallMm`), clamps `offsetMm` into `[0, Math.max(0, wallLengthMm - widthMm)]`, and emits one `updateSemantic` command preserving `hostWallId` (omitted when `offsetMm` is unchanged).
      - For an unhosted `floorplan.door` or `floorplan.window`, falls through to standard `updateVisual`.
      - For all other `floorplan.*` elements, computes exact integer deltas `dxMm = canvasToMm(move.x, ratio) - anchorMm.x` and `dyMm = canvasToMm(move.y, ratio) - anchorMm.y` (clamped so every translated point stays within `±FLOORPLAN_MAX_COORD_MM`), translates every semantic mm point via `translateFloorplanSemantic(element, dxMm, dyMm)` (e.g. moving a wall `(0,0)->(4000,0)` on a `1:100` page by canvas `(80, 40)` produces `(2000, 1000)->(6000, 1000)`), and emits one `updateSemantic` command (no `updateVisual`, empty list when `dxMm === 0 && dyMm === 0`). For moved `floorplan.wall` elements, preserve `startJunctionWallId` / `endJunctionWallId` when the referenced trunk also moved by the same delta (or still satisfies `isInteriorJunctionContact`) and clear stale endpoint references in `O(1)`; if any `floorplan.wall` moved, run one `O(W)` pass over unmoved walls on the same page to clear stale `startJunctionWallId` / `endJunctionWallId` references whose moved trunk no longer satisfies `isInteriorJunctionContact`.
      - All commands from `planElementMoves` execute in `Editor.moveElements`'s single batch, producing one undoable history entry that restores the prior integer-mm semantic coordinates and junction references.
- `packages/core/src/shape-warnings.ts`: report missing/wrong-type/cross-page `hostWallId` warnings for hosted doors/windows and `startJunctionWallId` / `endJunctionWallId` warnings for walls.
- `packages/core/src/floorplan/render.ts` & `packages/core/src/svg-export/`:
  - Shared architectural SVG renderer parameterized by `SvgTheme` (`ink`, `muted`, `line`, `surface`, `accent`, `accentSoft`) so light and dark themes render cleanly from the same code path:
    - **Walls**: heavy architectural cut outline (`stroke-width: 1.8` exterior/structural, `1.2` interior/partition), fill tinted from `theme.ink`/`theme.line`, split along hosted wall-cut intervals pre-indexed once per render pass (`O(N)`), plus L/T junction caps from `wallJunctionCaps(walls, cutIntervalsByWall)`.
    - **Doors**: jamb ticks, solid door leaf at `swingAngleDeg`, thin swing arc (`single-left`, `single-right`, `double`, `sliding`, `pocket`, `bifold`, `opening`).
    - **Windows**: sill outer lines, jamb ticks, double/triple glazing lines (`fixed`, `casement`, `sliding`, `awning`, `bay`).
    - **Rooms**: subtle finish tint/hatch and room name; display auto-computed area label (`m²` or `sq ft`) at centroid ONLY when `roomValidity(room).valid` is `true` and `showArea !== false` (invalid/crossing rooms render outline and name without a usable-area label).
    - **Stairs**: tread lines, break line, direction arrow (`UP`/`DN`), supporting `straight`, `l-shaped`, `u-shaped`, `spiral`.
    - **Columns**: hatched/filled rectangle, circle, or I-beam profile.
    - **Fixtures**: first-principles architectural plan symbols for all 14 `FloorplanFixtureKind` values.
    - **Dimensions**: witness/extension lines, dimension line at `offsetMm`, 45-degree architectural slash ticks, centered formatted metric label.
    - **Grid axes**: dash-dot centerline (`10 4 2 4`) with circular grid bubbles and uppercase labels.
    - **Annotations**: north arrow compass, elevation marker, section-cut line + arrows + bubbles, level datum marker, callout bubble.
  - Wire `isFloorplanElementType` in `packages/core/src/svg-export/shapes.ts` and pre-index hosted openings per wall + wall junctions once in `packages/core/src/svg-export/document.ts`.

## 5. IO, Collaboration Persistence, CLI, and Native Parity (`packages/io`, `packages/collab`, `apps/cli`)

- **JSONL persistence (`packages/io/src/jsonl/records.ts`, `packages/io/src/jsonl/parse.ts`)**:
  - Add `"floorplanScale"` to `PAGE_RECORD_KEYS` and `PAGE_RECORD_ORDER` (`children.floorplanScale = { keys: ["ratio", "unit", "gridMm"] }`), parsed and round-tripped losslessly without importing `@nodetto/core`.
- **Shared Yjs persistence (`packages/collab/src/ydoc.ts`, `packages/collab/src/diff.ts`)**:
  - Add `...(page.floorplanScale === undefined ? {} : { floorplanScale: page.floorplanScale })` to `pageFields(page)` in `packages/collab/src/ydoc.ts`. Because `syncPageToY` in `packages/collab/src/diff.ts` diffs `pageFields(previous)` against `pageFields(next)` via `diffValue`, incremental peer updates (setting, editing, or clearing `floorplanScale`) propagate automatically while omitting absent fields unchanged.
  - In `pageFromY(id, value)` (`packages/collab/src/ydoc.ts`), defensively validate `record.floorplanScale` without throwing on malformed wire data: require a plain object with integer `ratio` in `[1, 10000]`; copy optional `unit` only when `"mm" | "cm" | "m"` and optional `gridMm` only when integer in `[1, 10000]`; omit `floorplanScale` when absent or invalid so callers fall back to default `1:50`.
  - No server, auth, or deployment changes; public client binding only.
- **CLI types (`apps/cli/src/types-command.ts`)**:
  - Add `floorplan: [...FLOORPLAN_ELEMENT_TYPES, "text.note"]` to `TYPICAL`.
- **CLI edit allowlist and scale operations (`apps/cli/src/edit/operation-fields.ts`, `apps/cli/src/edit/operations/pages.ts`, `apps/cli/src/edit/batch.ts`)**:
  - Update `OPERATION_FIELDS` in `apps/cli/src/edit/operation-fields.ts` (enforced by `checkOperationFields` before dispatch in `batch.ts`):
    - Add `"floorplanScale"` to `OPERATION_FIELDS["add-page"]`.
    - Add `"set-floorplan-scale": ["op", "id", "ratio", "unit", "gridMm"]`.
  - Validate `floorplanScale` on `add-page` in `pages.ts` (plain object, only keys `ratio`/`unit`/`gridMm`, integer `ratio` in `[1, 10000]`, optional `unit` in `FLOORPLAN_UNITS`, optional integer `gridMm` in `[1, 10000]`; unknown nested keys throw `OperationError` and roll back the batch).
  - Dispatch `"set-floorplan-scale"` in `batch.ts` to `setFloorplanScale` in `pages.ts`: validates fields strictly (`ratio: null` with no `unit`/`gridMm` clears `floorplanScale` back to default `1:50`; otherwise applies validated `FloorplanScale` via `updatePage`).
- **CLI lint eligibility and reporting (`apps/cli/src/commands.ts`)**:
  - In `lintCommand` BEFORE page selection (`--page` and whole-document selection) and BEFORE the `LINT_NO_PAGES_MESSAGE` exit check, include `page.kind === "floorplan"` in both the eligible `pages` filter and `notationIds` so floorplan-only documents (even clean/empty ones) are selected rather than rejected as unlintable. Keep `LINT_NO_PAGES_MESSAGE` unchanged for existing tests.
  - In the per-page reporting branch, dispatch `page.kind === "floorplan"` to `lintFloorplanPage(document, page.id)` BEFORE the `lintTextLayoutPage` fallback, emitting standard text and `--format json` rows (exit `0` when clean or warnings-only; exit `1` when errors exist) for both whole-document and `--page <id>` invocations.
- **CLI capture (`apps/cli/src/capture-artwork.ts`)**:
  - When `page.kind === "floorplan"` and `theme === "dark"`, pass dark `SvgTheme` tokens matching `apps/desktop/src/styles/base.css` (`ink: "#e6e9ea"`, `muted: "#a3adb1"`, `line: "#3a4245"`, `surface: "#1f2427"`, `accent: "#7fb3bf"`, `accentSoft: "#24393e"`) to `exportPageSvg`/`exportSelectionSvg` so `--theme dark` PNG capture has full dark-theme architectural contrast without altering non-floorplan captures.
- **Native CLI parity (`apps/cli/src/native-parity/floorplan.test.ts`)**:
  - Builds/runs with `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/floorplan-cli cargo build --release -p nodetto-cli` and absolute `NODETTO_CLI_TEST_BINARY`, verifying identical output between Bun CLI and native CLI for `types --kind floorplan`, `edit` (`add-page` with `floorplanScale`, `set-floorplan-scale`, adding and `move`-ing floorplan elements), `lint` (clean floorplan-only document exit 0 + violations exit 1), `export --format svg`, and `capture --theme light` / `--theme dark`.

## 6. UI and Desktop Integration (`packages/ui-solid`, `apps/desktop`)

All new UI uses existing CSS custom properties from `apps/desktop/src/styles/base.css` (zero hardcoded theme colors) so both light and dark themes work automatically, and every control is keyboard reachable.

- **Workspace & First-Floorplan Page Creation Menu**:
  - `packages/core/src/tools.ts` & `packages/core/src/shape-catalogue.ts`: add `FLOORPLAN_TOOLS` (`floorplan:wall`, `floorplan:door`, `floorplan:window`, `floorplan:room`, `floorplan:stair`, `floorplan:column`, `floorplan:fixture`, `floorplan:dimension`, `floorplan:grid-axis`, `floorplan:annotation`) and the `"floorplan"` catalogue category.
  - `packages/ui-solid/src/workspaces.ts`: add dedicated workspace `{ id: "floorplan", label: "Floor plan", design: false, shapes: false, tools: [...] }`.
  - `apps/desktop/src/page-workspace.ts`: add `floorplan: "floorplan"` to `DEDICATED_WORKSPACES` and `floorplan: "Floor plan"` to `DEDICATED_PAGE_NAMES`.
  - `packages/ui-solid/src/page-kind-ui.ts`: keep `newPageOptionsFor` current-page default intact (from an existing `floorplan` page, `+` creates `{ kind: "floorplan", name: "Floor plan N" }`; from a `freeform` page, `+` continues creating a default page) and export `newFloorplanPageOptions(pages)`.
  - `packages/ui-solid/src/PageTabs.tsx` & `packages/ui-solid/src/PageList.tsx`: add a keyboard-reachable Add-page kind menu button beside `+` (read-only gated via `disabled={readOnly()}`, `aria-haspopup="menu"`, `aria-expanded`, arrow-key/Enter/Escape navigation, styled with existing CSS tokens) offering **"Blank page"** and **"Floor plan"** (`props.editor.createPage(newFloorplanPageOptions(pages))`), enabling creation of the first `floorplan` page directly from a freeform-only document.
- **Shape Palette & Search**:
  - `packages/ui-solid/src/shape-palette.ts` & `ShapePalette.tsx`: add first-principles architectural icons to `PALETTE_ICONS` and a `FLOORPLAN_SHAPES` palette group wired into `shapePaletteGroups`, `workspaceShapes`, and `shape-search.ts`.
- **Canvas Rendering & Multi-Point Drafting**:
  - `packages/ui-solid/src/shapes/FloorplanShapeView.tsx` mounted in `ShapeView.tsx`: renders `floorplan.*` elements and live junction caps with CSS-token-backed theme colors matching light/dark mode.
  - `packages/ui-solid/src/interaction/creation.ts` (with transient draft state helper `packages/ui-solid/src/interaction/floorplan.ts`, mirroring `circuit.ts`):
    - **Two-point line tools** (`Tool.FloorplanWall`, `Tool.FloorplanDimension`, `Tool.FloorplanGridAxis`): Click 1 snaps `startMm` via `snapPointMm` and starts an in-memory draft (nothing persisted) showing a rubber-band preview; Click 2 snaps `endMm` (Shift constrains to 0/45/90 deg), commits one undoable `createElement` when `endMm != startMm`, selects the element, clears the draft, and returns to `Tool.Select`. For `Tool.FloorplanWall`, record `startJunctionWallId` / `endJunctionWallId` from `snapPointMm` whenever `snapKind === "interior"` (retaining `endJunctionWallId` after Shift constraint only if `isInteriorJunctionContact(endMm, trunk)` still passes).
    - **Multi-vertex polygon tool** (`Tool.FloorplanRoom`): Click 1..k appends snapped mm vertices to an in-memory draft with live polyline + closing preview; closing onto `vertices[0]`, double-clicking, or pressing `Enter` with `>= 3` vertices commits one undoable `createElement` (`closed: true`), selects the room, clears the draft, and returns to `Tool.Select`. `Backspace` pops the last vertex.
    - **Cancellation**: `Escape`, right-click, tool change, page switch, or read-only mode cancels any unfinished line or room draft with zero persisted elements and zero history entries.
    - **Single-point tools** (`Tool.FloorplanDoor`, `Tool.FloorplanWindow`, `Tool.FloorplanStair`, `Tool.FloorplanColumn`, `Tool.FloorplanFixture`, `Tool.FloorplanAnnotation`): single click snaps to grid/wall, commits one undoable `createElement`, selects it, and returns to `Tool.Select`. Placing `floorplan:door` or `floorplan:window` within `snapRadiusMm` of an existing wall auto-sets `hostWallId` and clamped `offsetMm` along that wall.
    - **Movement**: pointer drag and keyboard nudge run through the shared `Editor.moveElements` / `movableOrigins` / `planElementMoves` path (Section 4.6), never a separate creation-only move hook.
    - Keep `createElement` emissions inside `packages/ui-solid/src/interaction/creation.ts` (already classified `"C"` in `packages/core/src/cad/emitters.test.ts`), or classify any newly added emitter file in `packages/core/src/cad/emitters.test.ts`.
- **Inspector**:
  - `packages/ui-solid/src/inspector/PageSection.tsx`: when `page.kind === "floorplan"`, show Floor plan scale controls (`1:20`..`1:500`, display unit `mm`/`cm`/`m`, snap grid mm).
  - `packages/ui-solid/src/inspector/FloorplanSection.tsx` mounted in `Inspector.tsx` (opening `"specific"` tab first for `floorplan.*`, label `"Floor plan"`): exposes wall thickness/height/kind + computed length; door width/swing/hinge/offset/hostWallId; window width/height/sillHeight/kind/offset/hostWallId; room name/finish/closed + live auto-computed `m²` area and perimeter readout (showing `"Invalid boundary"` instead of an area figure when `!roomValidity(room).valid`); stair kind/width/length/treads/direction; column shape/width/depth; fixture kind/width/depth; dimension offset/unit/labelOverride; grid axis label/bubbleAt; annotation kind/label/angleDeg/sizeMm.
- **Problems Panel**:
  - `packages/ui-solid/src/floorplan-problems.ts`, `FloorplanProblemsPanel.tsx`, `FloorplanProblemsPanel.css`: mirrors `BpmnProblemsPanel` using existing CSS tokens only; lists `lintFloorplanPage` findings with severity, element label, rule ID, and message; clicking or pressing Enter/Space on a problem row focuses and selects the offending element. Mounted in `apps/desktop/src/App.tsx`.

## 7. Formal Verification (`Nodetto.Floorplan`)

Full model signatures, binding definitions, all 22 required theorem statements (0 open statements), bridging assumption B9, and vector specification are fixed in `design-docs/specs/design-formal-verification.md` (Sections 3, 4, 6.10, and 7).

Files:
- `formal/Nodetto/Floorplan/Model.lean`
- `formal/Nodetto/Floorplan/Theorems.lean`
- `formal/Nodetto/Floorplan/Vectors.lean`
- `formal/Nodetto/Floorplan.lean`
- `formal/vectors/floorplan.json` (at least 200 cases total, at least 20 per modelled function)
- Registration updates in `formal/Nodetto.lean`, `formal/lakefile.toml`, and `formal/scripts/audit.ts`
- Conformance test in `packages/core/src/floorplan/floorplan.formal.test.ts`

## 8. Documentation

- `docs/floorplan.md`: user and agent guide covering `floorplan` pages, metric scale, all 10 element types and semantic fields, architectural lint rules, CLI workflows (`types`, `edit`, `lint`, `export`, `capture`), and UI controls.
- `docs/formal.md`: add all 22 `Nodetto.Floorplan` theorems (`proved`) and bridging assumption B9.
- `README.md`: document architectural floor-plan drafting mode with link to `docs/floorplan.md`.

## 9. Implementation Plan Partition and Rollout Constraints

Plans stay small (single-sitting, ~4 files, ~120 lines), set `artifactRoots` strictly to `["target", "tmp/cad3d", "formal/.lake"]`, chain edits to shared registration files with `dependsOn`, and run focused per-plan verification (`bun test <paths>`, `cd formal && mise exec -- lake build Nodetto.Floorplan.<Submodule>`, `formal/scripts/audit --module Floorplan ...`):

1. **IR, IO, and Collab foundation** (chained):
   - `fp-ir-types`: `packages/ir/src/floorplan.ts`, `types.ts`, `semantics.ts`, `index.ts`
   - `fp-ir-registry`: `packages/ir/src/registry/floorplan.ts`, `registry.ts`, `validate.ts`, `floorplan.test.ts`
   - `fp-io-jsonl`: `packages/io/src/jsonl/records.ts`, `parse.ts`, `floorplan.test.ts`
   - `fp-collab-scale`: `packages/collab/src/ydoc.ts`, `packages/collab/src/ydoc.test.ts`, `packages/collab/src/binding.test.ts` (verifies `pageFields`, `pageFromY`, and `syncPageToY` diff propagation for `floorplanScale`, default fallback, and malformed-wire safety)
2. **Core geometry, lint, ShapeUtils, transform, and SVG export** (chained on IR):
   - `fp-core-scale-room`: `scale.ts`, `room.ts`, `scale.test.ts`, `room.test.ts` (includes `O(V log V)` Shamos-Hoey simple-polygon checks with unified `forbiddenIntersection`, same-right-endpoint triangle `(0,0),(1000,1000),(2000,0)` in both CW and CCW windings, valid 510-vertex serpentine boundary, valid concave rooms, vertical/collinear/T-touch/foldback degeneracies, and self-crossing rejection)
   - `fp-core-walls-openings`: `walls.ts`, `openings.ts`, `walls.test.ts`, `openings.test.ts` (includes L-corner, interior T-junction via `snapPointMm` -> `startJunctionWallId`/`endJunctionWallId` -> `wallJunctionCaps`, diagonal cell-boundary snap `(0,999)->(2000,1000)` + `(1200,3000)->(1200,1000)`, `250`-wall [`n=125`] and `500`-wall [`n=250`] near-tolerance fixtures with oblique trunks `(-a,1)->(a,3)` [`a=900000+i`] and vertical walls `(x,-100)->(x,0)` [`x=1..n`] verifying `0` junctions and strictly `O(W)` work [`<= 2W` `O(1)` checks, `<= 2.0x` growth as walls double from 250 to 500], `250`- and `500`-wall overlapping-AABB fixtures, `250 horizontal × 250 diagonal` crossing grid, `500`-wall collinear stack `(i,0)->(10000+i,0)`, `500`-wall spaced parallel stack, stale/out-of-tolerance reference detachment, and junction-near-opening cuts)
   - `fp-core-lint`: `lint.ts`, `lint.test.ts`
   - `fp-core-shapes-commands`: split into two <=4-file plans: (a) `geometry.ts`, `shapes/floorplan.ts`, `shapes/index.ts`, `shape-util.ts`, `hit-test.ts`; (b) `commands.ts`, `editor/facade/page-editing.ts`, `editor/transform.ts`, `shape-warnings.ts`, `index.ts`, `editor.test.ts` (covers `movableOrigins`, `planElementMoves`, hosted-opening slide, move-with-host, wall trunk-reference preservation when branch+trunk move together, `O(W)` stale-reference cleanup when branch or trunk moves alone, and `onReferenceDeleted: "detach"` on trunk deletion)
   - `fp-core-tools-catalogue`: `tools.ts`, `shape-catalogue.ts`, tests
   - `fp-core-svg-export`: `floorplan/render.ts`, `svg-export/shapes.ts`, `svg-export/document.ts`, tests
3. **Lean 4 formal verification** (chained; shared registration files serialized):
   - `fp-lean-model`: `formal/Nodetto/Floorplan/Model.lean`, `Vectors.lean`, `formal/Nodetto/Floorplan.lean`, `formal/lakefile.toml`, `formal/scripts/audit.ts`, `formal/vectors/floorplan.json` (split into 2 small plans: model+vectors+registration, then conformance test)
   - `fp-lean-proofs-a`: `formal/Nodetto/Floorplan/Theorems.lean` (page-mode/CAD isolation, scale monotonicity, opening clamping & wall-cut intervals)
   - `fp-lean-proofs-b`: `formal/Nodetto/Floorplan/Theorems.lean` (shoelace doubled-area & lint soundness/completeness) + `formal/Nodetto.lean` umbrella registration
   - `fp-formal-conformance`: `packages/core/src/floorplan/floorplan.formal.test.ts`
4. **UI & Desktop** (chained on core):
   - `fp-ui-workspace-palette`: `workspaces.ts`, `shape-palette.ts`, `ShapePalette.tsx`, `page-kind-ui.ts`, `page-kind-ui.test.ts`, `workspaces.test.ts`, `PageTabs.tsx`, `PageList.tsx` (split into 2 small plans: workspace+palette, then Add-page Floor plan menu)
   - `fp-ui-canvas-creation`: `FloorplanShapeView.tsx`, `ShapeView.tsx`, `interaction/floorplan.ts`, `interaction/creation.ts`, `interaction-creation.test.ts`, `cad/emitters.test.ts` (if emitters touched)
   - `fp-ui-inspector`: `inspector/FloorplanSection.tsx`, `inspector/PageSection.tsx`, `Inspector.tsx`, tests
   - `fp-ui-problems-desktop`: `floorplan-problems.ts`, `FloorplanProblemsPanel.tsx`, `FloorplanProblemsPanel.css`, `apps/desktop/src/page-workspace.ts`, `apps/desktop/src/App.tsx`, `apps/desktop/src/page-workspace.test.ts`
5. **CLI, Native Parity, & Docs** (chained on core + IO + Lean):
   - `fp-cli-commands`: `apps/cli/src/types-command.ts`, `edit/operation-fields.ts`, `edit/operation-fields.test.ts`, `edit/operations/pages.ts`, `edit/batch.ts`, `edit/apply-batch.test.ts`, `commands.ts`, `capture-artwork.ts` (split into 2 small plans: edit/types + lint/capture; `apply-batch.test.ts` includes a same-batch trunk-and-branch `@ref` alias case — adding a trunk with `ref: "trunk"` and a branch with `startJunctionWallId: "@trunk"` persisting the generated trunk ID — plus full-ID assignment and `update` clearing `startJunctionWallId: null`)
   - `fp-cli-native-parity`: `apps/cli/src/native-parity/floorplan.test.ts` (verified against release native binary built with `CARGO_TERM_QUIET=true CARGO_TARGET_DIR=target/floorplan-cli cargo build --release -p nodetto-cli`)
   - `fp-docs`: `docs/floorplan.md`, `docs/formal.md`, `README.md`

Final integration verification: `mise run prove`, `bun run typecheck`, `bun run lint`, `mise run verify`, and `mise run test-cli`.
