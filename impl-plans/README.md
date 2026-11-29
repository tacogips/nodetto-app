# Implementation plans

- `active/`: plans still in progress, plus dispatch manifests.
- `completed/`: plans whose implementation passed final verification.
- `progress/`: per-plan worker progress logs (evidence, kept after
  archival).

## Active

Breadboard circuit pages overview:
[breadboard-00-overview](active/breadboard-00-overview.md) lists waves
1-7, ownership, gates and final verification. Its 18 plans are complete
(see Completed below). The overview stays active until
`CARGO_TERM_QUIET=true mise run verify` exits 0 on the combined tree. The
session-490 run exited 1 because `bun test` collected git-ignored scratch
copies under `tmp/breadboard-mode-s485/breadboard-05-collab/`
(RECON-S490-W1-VERIFY-TMP-SCRATCH). The dispatch manifest
`breadboard-mode-s485-dispatch.json` stays in `active/`, and its `planPath`
values name the pre-archive `active/` locations.

`active/` also holds the historical dispatch manifests
`shape-lateral-s544-dispatch.json` (shape lateral consistency),
`canvas-theme-s539-dispatch.json` (appearance settings),
`ddl-frame-dispatch.json`, the PCB SVG export manifest
`pcb-svg-s538-dispatch.json`, the KiCad PCB manifests
(`kicad-pcb-s530-dispatch.json`, `kicad-pcb-s534-dispatch.json`,
`kicad-pcb-s536-dispatch.json`; s536 was the final dispatch, with plans
01-08 as its accepted dependencies) and the BPMN manifests
(`bpmn-operation-flow-s356-dispatch.json`,
`bpmn-operation-flow-s357-dispatch.json`,
`bpmn-operation-flow-s359-dispatch.json`,
`bpmn-render-fix-s360-dispatch.json`,
`bpmn-export-ownership-s550-dispatch.json`). Of the BPMN operation-flow
manifests, only s359 was the final dispatch. Their `planPath` values name
the pre-archive `active/` locations. The text-layout lint manifests
(`text-layout-lint-s551-dispatch.json`, `text-layout-lint-s552-dispatch.json`,
`text-layout-lint-s555-dispatch.json`, `text-layout-lint-s556-dispatch.json`)
also stay in `active/`; s556 was the final dispatch. The CLI layout, merge
and lint manifests (`clm-s725-dispatch.json`, `clm-s731-dispatch.json`,
`clm-s732-dispatch.json`, `clm-s736-dispatch.json`,
`clm-s737-dispatch.json`, `clm-s740-dispatch.json`) also stay in `active/`
with their pre-archive `planPath` values; s740 was the final dispatch and
the earlier ones must not be dispatched again. The manifests `fss-s751-dispatch.json`, `seq-self-s750-dispatch.json`, `cpf-s748-dispatch.json`
and `ipd-s772-dispatch.json` (iPhone app design; final dispatch) also stay in `active/` with their
pre-archive `planPath` values. The spreadsheet table manifests
`tsh-s776-dispatch.json` and `tsh-s780-dispatch.json` also stay in
`active/` with their pre-archive `planPath` values; s780 was the final
dispatch, and s776 must not be dispatched again. The presentation manifest
`prs-s793-dispatch.json` also stays in `active/` with its pre-archive
`planPath` values. The slide link manifests `slk-s855-dispatch.json` and
`slt-s856-dispatch.json` also stay in `active/` with their pre-archive
`planPath` values and must not be dispatched again. The selection toolbar
manifest `stb-s857-dispatch.json` also stays in `active/` with its
pre-archive `planPath` values and must not be dispatched again. The document
pages and snippets manifests `dps-s861-dispatch.json`,
`dps-s863-dispatch.json` and `dps-s864-dispatch.json` also stay in `active/`
with their pre-archive `planPath` values; s864 was the final dispatch, and
s861 and s863 must not be dispatched again. The AI capture audit round-2
manifest `car2-r2b-dispatch.json` also stays in `active/` with its
pre-archive `planPath` values and must not be dispatched again; it replaced
`car2-r2-dispatch.json`, which was removed. The freehand manifests
`freehand-s983-dispatch.json`, `freehand-s984-dispatch.json`,
`freehand-s985-dispatch.json`, `freehand-s986-dispatch.json` and
`freehand-s987-dispatch.json` also stay in `active/` with their pre-archive
`planPath` values; `freehand-s987-dispatch.json` was the final dispatch, and
none of them must be dispatched again.

## Completed

### Freehand drawing (freehand-s983..s987)

Freehand mode (`pageKind: "freehand"`, `mode: "freehand"` on any non-`cad3d`
page), upgraded freehand tools (Pen, Marker, Highlighter, whole-stroke and
partial-split Eraser), and the multi-stroke Freehand write box (`draw.sketch`,
available across all 15 non-`cad3d` modes and excluded on `cad3d`) are
implemented on `feat/freehand-mode` (issue reference
`feat/freehand-mode#final-3-plans-s987`). See the
[design](../design-docs/specs/design-freehand.md) and the
[user guide](../docs/freehand.md). Evidence for the final three plans is under
`tmp/freehand-s987/<planId>/`.

| Plan | Scope |
| --- | --- |
| [freehand-01-ir](completed/freehand-01-ir.md) | `freehand` page kind/mode, additive `draw.freehand` fields, `draw.sketch` schema and validation |
| [freehand-02-io-jsonl](completed/freehand-02-io-jsonl.md) | Canonical `freehand.jsonl` fixture, D2 omission warning and roundtrip tests |
| [freehand-03-core-algo](completed/freehand-03-core-algo.md) | Brush presets, theme palettes, O(N) smoothing/simplification and shared pressure geometry |
| [freehand-04a-core-tools](completed/freehand-04a-core-tools.md) | Freehand tool enum entries, `FREEHAND_TOOLS` and shape catalogue listing |
| [freehand-04b-core-sketch](completed/freehand-04b-core-sketch.md) | `draw.sketch` shape util, immutable 320x220 viewBox, pad pattern spec, rotation and label editing |
| [freehand-05-core-eraser](completed/freehand-05-core-eraser.md) | Superseded monolithic eraser plan (split into `05a`, `05b` and `05c`) |
| [freehand-05a-eraser-caps-dash](completed/freehand-05a-eraser-caps-dash.md) | Cap-aware uniform solid splitting and bounded modular dashed splitting |
| [freehand-05b-eraser-pressure](completed/freehand-05b-eraser-pressure.md) | O(N) even-odd painted-region gating and variable-width pressure outline hit-testing/splitting |
| [freehand-05c-eraser-planner](completed/freehand-05c-eraser-planner.md) | `planEraseSegment`, AABB early reject, sketch mapping, reference safety and capacity preflight |
| [freehand-06-core-actions](completed/freehand-06-core-actions.md) | Preflighted clear, explode, flatten and pack helpers in `packages/core/src/freehand/actions.ts` |
| [freehand-07-svg-export](completed/freehand-07-svg-export.md) | `canvasMode`-aware `draw.freehand` and `draw.sketch` SVG export with O(1) `<pattern>` pads |
| [freehand-08-ui-workspaces](completed/freehand-08-ui-workspaces.md) | `freehand` workspace, palette/search across all 15 non-`cad3d` modes and `cad3d` exclusion |
| [freehand-09-core-gesture-collab](completed/freehand-09-core-gesture-collab.md) | Brush-aware `FreehandGesture` opacity persistence, collaboration-safe staged `FreehandEraserGesture`, core exports and two-client Yjs convergence |
| [freehand-10-desktop-export-theme](completed/freehand-10-desktop-export-theme.md) | Desktop export dialog `canvasMode` forwarding to `rasterExportSnapshot` |
| [freehand-11-cli-commands](completed/freehand-11-cli-commands.md) | CLI `types`, `shapes`, `draw`, `edit`, `export --theme light|dark` and `capture --theme light|dark` |
| [freehand-12-ui-views-toolbar](completed/freehand-12-ui-views-toolbar.md) | `freehand-state.ts`, `FreehandToolbar`, `SketchView`, upgraded `FreehandView` and `ShapeView` dispatch |
| [freehand-13-ui-inspector](completed/freehand-13-ui-inspector.md) | `SketchSection`, `StrokeSection` brush preset/pack actions and `Inspector` wiring |
| [freehand-14-cli-parity-docs](completed/freehand-14-cli-parity-docs.md) | Bun vs. native Rust CLI parity suite (`apps/cli/src/native-parity/freehand.test.ts`), `docs/freehand.md` and `README.md` |
| [freehand-15a-ui-toolbar-pages](completed/freehand-15a-ui-toolbar-pages.md) | Non-CAD toolbar freehand menu, contextual `FreehandToolbar` mount and New freehand page action |
| [freehand-15b-ui-canvas-input](completed/freehand-15b-ui-canvas-input.md) | Canvas `canvasMode`/`activeSketchId` propagation, `FreehandInput` focus handoff and staged eraser preview, double-click, shortcuts, Space-hold tool switch and 3-tier Escape precedence |

Integration review accepted the combined tree in session 987 (`freehand-09-core-gesture-collab`, `freehand-15b-ui-canvas-input`, and `freehand-14-cli-parity-docs` passed formal, test-integrity, adversarial, and integration reviews). There is no browser E2E suite in this repository; Solid UI canvas interactions are covered by Happy-DOM tests (`packages/ui-solid/src/test-dom/freehand-canvas.dom.tsx` and `packages/ui-solid/src/freehand-ui.test.ts`). Pre-existing baseline failures outside session-987 scope (`apps/cli/src/ai-commands.test.ts:342` and `packages/ui-solid/src/viewer-actions.test.ts:72`) remain tracked.

### 3D CAD pages

The 22 CAD milestones and their [overview](completed/cad3d-00-overview.md)
are archived here. [M18](completed/cad3d-18-export-docs-final.md) records the
final checks and the remaining packaged host verification. See the
[design](../design-docs/specs/design-cad3d.md) and [user guide](../docs/cad3d.md).

### AI capture audit round 2 (car2-r2b)

The [overview](completed/car2-00-overview.md) and its 14 plans fix the ten
blocking findings of the second audit of `feat/ai-capture` (base 0a35708,
head 3cd2401). See the
[design](../design-docs/specs/design-ai-capture.md) (section 20) and the
[capture guide](../docs/capture.md). Evidence is under `tmp/car2-r2b/<planId>/`;
progress logs remain in `progress/`.

| Plan | Finding |
| --- | --- |
| [car2-a1-rust-decoder](completed/car2-a1-rust-decoder.md) | Budgeted Rust capture-mesh decoder and eligibility (R2-1, R2-3, R2-5) |
| [car2-a1-ts-decoder](completed/car2-a1-ts-decoder.md) | Budgeted TS capture-mesh decoder (R2-1, R2-3) |
| [car2-a2-native-host](completed/car2-a2-native-host.md) | Native CLI decoder packet writer and reader (R2-5) |
| [car2-a2-core-wiring](completed/car2-a2-core-wiring.md) | Capture takes mesh bounds from the native decoder (R2-5) |
| [car2-a2-export-bounds](completed/car2-a2-export-bounds.md) | Bounds-only mesh operation for native SVG export (R2-5, R2-9) |
| [car2-a3-loop-normalisation](completed/car2-a3-loop-normalisation.md) | Depth-bucketed loop normalisation (R2-4) |
| [car2-a4-open-mesh-targets](completed/car2-a4-open-mesh-targets.md) | Open-mesh targets fail a shared cut as in the editor (R2-1) |
| [car2-a5-point-rule](completed/car2-a5-point-rule.md) | Shared point rule in scene-binary.ts (R2-3) |
| [car2-a5-charged-walk](completed/car2-a5-charged-walk.md) | Point limit charged before allocation (R2-3) |
| [car2-b-wireframe](completed/car2-b-wireframe.md) | Wireframe PCB eligibility and corrupt-mesh failure (R2-8, R2-9) |
| [car2-c1-sweep](completed/car2-c1-sweep.md) | Single-axis sweep for interference pairs (R2-6) |
| [car2-c2-closure-once](completed/car2-c2-closure-once.md) | Mesh closure classified once per render (R2-7) |
| [car2-p-picker-guard](completed/car2-p-picker-guard.md) | Stale PCB board-picker choice rejected at commit (R2-2) |
| [car2-r-raster-rounding](completed/car2-r-raster-rounding.md) | One raster-plan rounding rule (R2-10) |

Integration: `CARGO_TERM_QUIET=true mise run verify` exited 0 (bun 4774
pass, 0 fail across 750 files; `/private/tmp/car2-final-review/verify.log`)
and `mise run test-cli` exited 0 (`/private/tmp/car2-final-review/test-cli.log`).
Open item: 753 round-1 `*.test.ts` copies under `tmp/car1-r1/` (listed in
`tmp/car2-r2b/reconcile-wave-005/stray-tests.txt`) must still be removed.

### AI capture audit round 8 (car8-r8)

These two plans fix the two performance findings of the eighth audit of
`feat/ai-capture` (base 0a35708, head fc22c03). See the
[design](../design-docs/specs/design-ai-capture.md) (section 26). Evidence is
under `tmp/car8-r8/<planId>/`; progress logs remain in `progress/`.

| Plan | Scope |
| --- | --- |
| [car8-f1-loops-box-query](completed/car8-f1-loops-box-query.md) | Sketch validation in `loops.ts` finds candidate pairs with an X sweep and a max-maxY tree (R8-1) |
| [car8-f2-describe-source-index](completed/car8-f2-describe-source-index.md) | `describeBodies` indexes sources by (tool, op) and walks each body's history once (R8-2) |

Integration: the combined focused tests (22 pass), typecheck and lint exited
0 (`tmp/car8-r8/reconcile-wave-001/`), and the caller-path suites passed
(419 pass). The [overview](active/car8-00-overview.md) and
`active/car8-r8-dispatch.json` stay in `active/` until
`CARGO_TERM_QUIET=true mise run verify` and the native CAD determinism case
pass on the combined tree. The manifest's `planPath` values name the
pre-archive `active/` locations, and it must not be dispatched again.

### AI capture audit round 9 (car9-r9)

These four plans fix the two findings of the ninth audit of `feat/ai-capture`
(base 0a35708, head aede81d): performance-cad-containment-perimeter-rescans
(R9-1) and function-mcp-inline-image-replaced-before-readback (R9-2). See the
[design](../design-docs/specs/design-ai-capture.md) (section 27). Evidence is
under `tmp/car9-r9/<planId>/`; progress logs remain in `progress/`.

| Plan | Scope |
| --- | --- |
| [car9-p1-edge-index-loops](completed/car9-p1-edge-index-loops.md) | Internal edge Y-interval index `cad/edge-y-index.ts`; sketch-depth `contains()` in `loops.ts` queries it (R9-1) |
| [car9-p2-scene-edge-index](completed/car9-p2-scene-edge-index.md) | Selected-ancestor `containsPoint()` in `capture/scene.ts` queries the same index (R9-1) |
| [car9-p3-mcp-bun](completed/car9-p3-mcp-bun.md) | Bun MCP inline image built from the call's own write, no readback (R9-2) |
| [car9-p4-mcp-native](completed/car9-p4-mcp-native.md) | Native MCP inline image kept in Rust from the call's own write (R9-2) |

Integration: native capture and mcp-stdio parity (23 pass,
`/tmp/car9-integ-native-parity.log`), the Cargo workspace
(`/tmp/car9-integ-cargo-workspace.log`), workspace `bun test` (4944 pass, 0
fail) and lint (`tmp/car9-r9/reconcile-wave-002/`) exited 0. There is no
browser E2E suite. The [overview](active/car9-00-overview.md) and
`active/car9-r9-dispatch.json` stay in `active/`; the manifest's `planPath`
values name the pre-archive `active/` locations, and it must not be
dispatched again.

### AI capture audit round 10 (car10-r10)

These seven plans fix the four findings of the tenth audit of `feat/ai-capture`
(base 0a35708, head 43197ca): function-capture-failed-create-removes-successful-replacement
(R10-1), performance-cad-containment-crossings-outside-ray (R10-2),
performance-cad-profile-depth-enumerates-all-ancestors (R10-3) and
maintainability-capture-hole-containment-precision (R10-4). See the
[design](../design-docs/specs/design-ai-capture.md) (section 28) and the
[capture guide](../docs/capture.md). Evidence is under `tmp/car10-r10/<planId>/`;
progress logs remain in `progress/`.

| Plan | Scope |
| --- | --- |
| [car10-p1-capture-write-rust](completed/car10-p1-capture-write-rust.md) | Native new captures staged in an owned sibling file and published with `persist_noclobber`; cleanup removes only the staging file (R10-1) |
| [car10-p2-capture-write-bun](completed/car10-p2-capture-write-bun.md) | Bun new captures staged in a short-named owned file and published with `linkSync`; no direct-create fallback (R10-1) |
| [car10-p3-scene-grid-ancestry](completed/car10-p3-scene-grid-ancestry.md) | Capture ancestry in `capture/scene.ts` decided on the nanometre grid with `gridCross` (R10-4) |
| [car10-p4-edge-index-ray-origin](completed/car10-p4-edge-index-ray-origin.md) | `crossingParity` in `cad/edge-y-index.ts` prunes nodes behind the ray origin and resolves straddling nodes in bulk; used by `loops.ts` (R10-2) |
| [car10-p5-scene-ray-origin](completed/car10-p5-scene-ray-origin.md) | `capture/scene.ts` queries `crossingParity`; `forEachEdgeAtY` removed (R10-2) |
| [car10-p6-loop-forest](completed/car10-p6-loop-forest.md) | Internal `cad/loop-forest.ts`: deterministic treap sweep giving parents and depths, each depth resolved once (R10-3) |
| [car10-p7-profile-depth-forest](completed/car10-p7-profile-depth-forest.md) | `buildProfileLoops` keeps the pair pass under a 32*E budget and falls back to `loopForest` (R10-3) |

Integration: workspace `bun test` (4858 pass, 0 fail,
`tmp/car10-r10/reconcile-wave-004/bun-full.log`), typecheck
(`tmp/car10-r10/reconcile-wave-004/typecheck.log`), lint
(`/tmp/car10-integration/lint-ts-2.log`), `cargo test -p nodetto-cli` (41 pass,
`/tmp/car10-integration/cargo-test-cli-2.log`), the release build
(`/tmp/car10-integration/release-build-2.log`) and native capture and
mcp-stdio parity (23 pass, `/tmp/car10-integration/native-parity-2.log`)
exited 0. The integration repair replaced `Math.imul` in the `loop-forest.ts`
treap priority so the CAD determinism guard passes. There is no browser E2E
suite. The [overview](active/car10-00-overview.md) and
`active/car10-r10-dispatch.json` stay in `active/`; the manifest's `planPath`
values name the pre-archive `active/` locations, and it must not be
dispatched again.

### AI capture audit round 14 (car14-r14)

These eight plans fix the five findings of the fourteenth audit of
`feat/ai-capture` (base 0a35708, head 83d5152):
function-capture-mesh-prism-touching-face (R14-1),
maintainability-capture-face-contact-hides-shell-overlap (R14-2),
performance-cad-shared-multiloop-extent-rescans (R14-3),
performance-cad-repeated-pcb-outline-projections (R14-4) and
performance-capture-shared-pcb-outline-ancestry-rebuilds (R14-5). See the
[design](../design-docs/specs/design-ai-capture.md) and the
[capture guide](../docs/capture.md). There is no GitHub issue. Evidence is
under `tmp/car14-r14/<planId>/`; progress logs remain in `progress/`.

| Plan | Scope |
| --- | --- |
| [car14-p1-prism-slab-proof](completed/car14-p1-prism-slab-proof.md) | `PrismView::slab` rejects a cap-parallel ray proven outside the prism's world-space slab, so a boss-widened body box keeps no false witness at a flush joint (R14-1) |
| [car14-p2a-rust-attachment-sides](completed/car14-p2a-rust-attachment-sides.md) | Rust `mesh_contact.rs` C2b checks each attachment edge's two sides are distinct components with disjoint box interiors before joining them (R14-2) |
| [car14-p2b-ts-attachment-sides](completed/car14-p2b-ts-attachment-sides.md) | Same attachment-side check in the independent TypeScript `nmesh/capture-decoder.ts` (R14-2) |
| [car14-p2c-bracket-scene-control](completed/car14-p2c-bracket-scene-control.md) | Bracket cut reports `cad.body.missing` with scene bytes equal to the uncut control (R14-2) |
| [car14-p3-profile-extents](completed/car14-p3-profile-extents.md) | `bounds.ts` `profileExtents` cached by loop-array and frame identity; `extremaReads` is M instead of 3MK (R14-3) |
| [car14-p4-pcb-frame-reuse](completed/car14-p4-pcb-frame-reuse.md) | One lazily created PCB XY frame per `createCadGeometry` walk; K references project M vertices once (R14-4) |
| [car14-p5-pcb-profile-cache](completed/car14-p5-pcb-profile-cache.md) | Capture profile-cache admission includes `cad.pcb`; K references build one containment forest (R14-5) |
| [car14-p6-native-parity](completed/car14-p6-native-parity.md) | Release CLI parity for boss contact and penetration, R13-5 tall contact, R12-7 short contact and welded cuts; supersedes the unstarted car13-p5 |

Integration: native capture parity (22 pass,
`tmp/car14-r14/reconcile-wave-005/native-parity.log`) and
`CARGO_TERM_QUIET=true mise run verify` (cargo 330 pass, bun 4886 pass,
`tmp/car14-r14/reconcile-wave-005/mise-verify.log`), typecheck and lint
exited 0. There is no browser E2E suite. The
[overview](active/car14-00-overview.md) and `active/car14-r14-dispatch.json`
stay in `active/`; the manifest's `planPath` values name the pre-archive
`active/` locations, and it must not be dispatched again.

### AI capture audit round 16 (car16-r16)

These three plans fix the three medium findings of the sixteenth audit of
`feat/ai-capture` (base 0a35708):
function-cad-fit-ignores-visible-sketches (R16-1),
performance-cad-shared-perforated-profile-depth-rescans (R16-2) and
performance-capture-shared-depth-zero-profile-rescans (R16-3). See the
[design](../design-docs/specs/design-ai-capture.md) section 32 and the
[CAD guide](../docs/cad3d.md). There is no GitHub issue. Evidence is under
`tmp/car16-r16/<planId>/`; progress logs remain in `progress/`.

| Plan | Scope |
| --- | --- |
| [car16-p1-viewport-sketch-fit](completed/car16-p1-viewport-sketch-fit.md) | With no drawn body, Fit and the initial fit frame the visible `sketch.entityLines()` endpoints. The provisional sketch fit is never published, so the first body arrival still publishes the body fit (R16-1) |
| [car16-p2-cad-even-depth-search](completed/car16-p2-cad-even-depth-search.md) | The extrude even-depth search runs only for explicit `semantic.loops` selections; whole profiles record `evenDepthVisits` 0 (was 8,224 for a 256-hole plate with 32 extrusions) (R16-2) |
| [car16-p3-capture-depth-zero-cache](completed/car16-p3-capture-depth-zero-cache.md) | An all-depth-zero capture profile scan charges `loops.length` and is admitted to the per-build profile cache on the 4,096 threshold, or cumulatively per array at 64 loops or more; scene bytes are unchanged (R16-3) |

Integration: `bun run typecheck`, `bun run lint`
(`tmp/car16-r16/reconcile-wave-001/lint.log`) and
`CARGO_TERM_QUIET=true mise run verify` (bun 4892 pass, 104 skip, 0 fail,
`tmp/car16-r16/reconcile-wave-001/verify.log`) exited 0. There is no
browser E2E suite; the viewport change is covered by the headless DOM test
`packages/ui-solid/src/cad/viewport.test.tsx`. The
[overview](active/car16-00-overview.md) and `active/car16-r16-dispatch.json`
stay in `active/`; the manifest's `planPath` values name the pre-archive
`active/` locations, and it must not be dispatched again.

The round-12 (`car12-*`) and round-13 (`car13-*`) plans stay in `active/`.
Their implementations are in the same combined tree that passed the round-14
integration gates, but their progress logs still record formal review and
integration as pending for those rounds. `car13-p5-native-parity` never
started and is superseded by car14-p6; `car12-p7-native-parity` has no
progress log.

### iPhone app design

Precise layers, iOS kit, layout, prototyping, lint and comparison are implemented
(design: `design-docs/specs/design-iphone-app-design.md`; user QA:
`design-docs/user-qa/iphone-app-design.md`; no GitHub issue). The private
reproduction exists only under git-ignored `tmp/`. Evidence is under
`tmp/ipd-s772/<planId>/`; progress logs remain in `progress/`.

Final gates: workspace verify reported 3661 Bun passes, 73 skips and 0 failures;
CLI tests reported 496 Bun passes and 0 failures, with native parity executed
and not skipped. The CLI build and workspace typecheck passed. Logs:
`tmp/ipd-s772/ipd-28-finish/final/`. The adversarial review accepted the
finish unit; there is no browser E2E suite, so the desktop presentation,
prototype view and Compare with reference dialog are covered by unit and
integration tests only.

All 37 ipd plans (`ipd-00-baseline.md` through `ipd-29-desktop-snap-grid.md`,
including the split units `ipd-07a`, `ipd-07b`, `ipd-27a`, `ipd-27b`,
`ipd-27c`, `ipd-27k` and `ipd-27p`) are archived to `completed/` by the
workflow plan-archive node. The final dispatch manifest
`ipd-s772-dispatch.json` stays in `active/` with its pre-archive `planPath`
values, like the other historical manifests, and must not be dispatched again.

Presentation (slideshow) mode (session 793; design:
`design-docs/specs/design-presentation.md`; owner Q&A:
`design-docs/user-qa/presentation.md`; no GitHub issue, source is the session
793 runtime workflowInput). Pages are presented full screen in tab order,
read-only and fitted to the screen, with F5/Shift+F5, the File menu and header
Present actions, keyboard, mouse and control-bar navigation, and an optional
`Page.hiddenInPresentation` flag edited through the `updatePage` patch.
Integration review accepted the combined tree: `mise run verify` exit 0 (Bun
3641 pass, 0 fail; Rust 85 pass), typecheck, lint and `bun run build` clean.
Logs: `tmp/prs-s793/reconcile-wave-004/` and
`tmp/prs-s793/prs-06-wiring/final/`. There is no browser E2E suite; native
Tauri fullscreen and the DOM fullscreen exit still need a manual desktop smoke
test. Progress logs stay in `progress/`.

| Plan | Scope |
|---|---|
| [prs-00-overview](completed/prs-00-overview.md) | Waves, ownership and final verification |
| [prs-01-page-flag](completed/prs-01-page-flag.md) | `hiddenInPresentation` in IR, JSONL, Yjs and `updatePage` |
| [prs-02-core-presentation](completed/prs-02-core-presentation.md) | Slide list, navigation reducer, fit and slide source |
| [prs-03-fullscreen](completed/prs-03-fullscreen.md) | Tauri/DOM fullscreen helper and capability |
| [prs-04-presentation-view](completed/prs-04-presentation-view.md) | `PresentationView`, controller and key map |
| [prs-05-page-flag-ui](completed/prs-05-page-flag-ui.md) | Page tab menu item and inspector switch |
| [prs-06-wiring](completed/prs-06-wiring.md) | Desktop shortcuts, menus, fullscreen wiring, docs and README |

Slide links and animated slide transitions, Phase 1 (session 855; design:
`design-docs/specs/design-slide-link-animation.md`; owner Q&A:
`design-docs/user-qa/slide-link-animation.md`; no GitHub issue, source is the
session 855 runtime workflowInput). Elements carry an optional
`Element.visual.linkId`. Duplicate page and Copy shapes from page link copies
to their source in one undo step, and ordinary paste strips links. In
presentation, next/prev animates linked same-type shapes, draws on new shapes,
grows new connectors and fades out removed ones, using a pure planner in
`packages/core/src/presentation`; jumps, reduced motion and slide size
mismatches cut. The inspector Slide link section shows Linked on N pages,
Unlink and Apply to linked shapes. No new Command kind was added. Gates:
typecheck, focused and union tests, the strict-index gate against `ccac2d3`,
`mise run lint` and `mise run verify` exited 0 (Bun 3897 pass, 73 skip,
0 fail). Logs: `tmp/slk-s855/slk-07-wiring/` and
`tmp/slk-s855/reconcile-wave-003/`. There is no browser E2E suite; animation
quality needs a manual check in the Tauri WebView. Progress logs stay in
`progress/`.

| Plan | Scope |
|---|---|
| [slk-overview](completed/slk-overview.md) | Waves, ownership, pinned contracts and final verification |
| [slk-00-strict-index-gate](completed/slk-00-strict-index-gate.md) | `noUncheckedIndexedAccess` gate script for feature files |
| [slk-01-link-field](completed/slk-01-link-field.md) | `visual.linkId` in IR types, validation, key order, JSONL and Yjs |
| [slk-02-transition-contract](completed/slk-02-transition-contract.md) | Serialisable `SlideTransitionPlan` types |
| [slk-03-copy-links](completed/slk-03-copy-links.md) | Link copies on Duplicate page and Copy shapes from page; strip on paste |
| [slk-04-transition-planner](completed/slk-04-transition-planner.md) | Pure `planSlideTransition` planner |
| [slk-05-transition-runner](completed/slk-05-transition-runner.md) | Web Animations runner, inline SVG render and scoped def ids |
| [slk-06-link-inspector](completed/slk-06-link-inspector.md) | Slide link inspector section and edits |
| [slk-07-wiring](completed/slk-07-wiring.md) | Presentation controller and view wiring, inspector mount, docs and README |

Slide transition and slide animation settings, Phase 2 (session 856; issue
reference `slk-s855-phase2`; design:
`design-docs/specs/design-slide-transition-settings.md`). Per-slide settings
(Auto, Cut or Fade, duration, stagger) live in `visual.animation.slide` on one
artwork-free `presentation.slide` carrier element per page, so `updatePage`
is unchanged. Per-shape entrance, exit and linked effects with delay,
duration and order live in `Element.visual.animation`. Slide N owns the
transition between N-1 and N in both directions, and going back mirrors the
effects. With no settings the planner reproduces the pinned Phase 1 plan. The
inspector gets Slide transition (no selection, every page) and Slide
animation (single and multi-selection) sections. No new Command kind was
added. Gates: typecheck, the strict-index union gate against `ccac2d3` (124
baseline diagnostics, none new), `mise run lint` and `mise run verify` (attempt
1, Bun 3937 pass, 73 skip, 0 fail) exited 0. Logs:
`tmp/slt-s856/slt-07-wiring/` and `tmp/slt-s856/reconcile-wave-004/`. There
is no browser E2E suite; Web Animations playback and the inspector sections
need a manual check in the Tauri WebView. The manifest `slt-s856-dispatch.json`
stays in `active/` with its pre-archive `planPath` values and must not be
dispatched again. Progress logs stay in `progress/`.

| Plan | Scope |
|---|---|
| [slt-overview](completed/slt-overview.md) | Waves, ownership, pinned contracts and final verification |
| [slt-01-settings-fields](completed/slt-01-settings-fields.md) | `visual.animation` and `presentation.slide` carrier in IR types, validation and key order; command validation wiring |
| [slt-02-plan-contract](completed/slt-02-plan-contract.md) | New step kinds, cut reason and `SlideNavigation` in the plan types |
| [slt-03-settings-plumbing](completed/slt-03-settings-plumbing.md) | Carrier shape util, copy and duplicate rules, Select all exclusion, exporters, JSONL and Yjs tests |
| [slt-04-planner-settings](completed/slt-04-planner-settings.md) | Settings-aware planner and Phase 1 pin test |
| [slt-05-runner-effects](completed/slt-05-runner-effects.md) | Runner keyframes for the new effects |
| [slt-06-inspector-sections](completed/slt-06-inspector-sections.md) | Slide transition and Slide animation sections and edits |
| [slt-07-wiring](completed/slt-07-wiring.md) | Controller navigation, inspector mount, docs and README |

Selection toolbar icon buttons and text formatting (session 857; design:
`design-docs/specs/design-selection-toolbar-icons.md`; no GitHub issue, source
is the session 857 runtime workflowInput). The floating selection toolbar
shows only icons from the vendored Lucide set, with a native tooltip equal to
the aria-label (`actionTitle` for actions) and `aria-pressed` on toggles. A
Text disclosure sets font size steps, bold, italic, underline, strikethrough,
horizontal alignment and, for `text.note` only, vertical alignment. Each click
is one `setSelectionStyle` undo step. All toolbar CSS now lives in
`packages/ui-solid/src/SelectionToolbar.css`, and the `.nodetto-float-*` rules
were removed from `apps/desktop/src/styles/panels.css`. No new Command kind,
dependency or CSS custom property was added. Gates: typecheck, the
strict-index gate against `b07fd34` (124 baseline diagnostics, none new),
`mise run lint` and `mise run verify` (attempt 1, Bun 3946 pass, 73 skip, 0
fail) exited 0. Logs: `tmp/stb-s857/stb-03-toolbar-wiring/` and
`tmp/stb-s857/reconcile-wave-002/`. There is no browser E2E suite or DOM
render test; icon rendering, tooltips and both themes need a manual check in
the desktop app. Progress logs stay in `progress/`.

| Plan | Scope |
|---|---|
| [stb-01-text-format](completed/stb-01-text-format.md) | DOM-free text-format state, patches and font-size steps |
| [stb-02-toolbar-icon](completed/stb-02-toolbar-icon.md) | `ToolbarIcon` component, `TOOLBAR_ICONS` record and registry test |
| [stb-03-toolbar-wiring](completed/stb-03-toolbar-wiring.md) | Icon toolbar, Text disclosure, scoped CSS, panels.css cleanup and docs |

Spreadsheet table element `table.sheet` (sessions 776, 778 and 780; design:
`design-docs/specs/design-table-sheet.md`; owner Q&A:
`design-docs/user-qa/table-sheet.md`; no GitHub issue, source is the session
780 runtime workflowInput). The element is a typed grid with toolbox
creation, in-place cell editing, TSV clipboard, column and row resize, an
inspector section, `table.*` validation, SVG/PNG/PDF export and the CLI
commands `table create` and `table set`. `erd.table` is unchanged. Plans:
[tsh-00-overview](completed/tsh-00-overview.md),
[tsh-01a-ir](completed/tsh-01a-ir.md),
[tsh-01b-layout](completed/tsh-01b-layout.md),
[tsh-01c-edits](completed/tsh-01c-edits.md),
[tsh-01d-values](completed/tsh-01d-values.md),
[tsh-02-export](completed/tsh-02-export.md),
[tsh-03-view](completed/tsh-03-view.md),
[tsh-04a-navigation](completed/tsh-04a-navigation.md),
[tsh-04b-clipboard](completed/tsh-04b-clipboard.md),
[tsh-04c-resize](completed/tsh-04c-resize.md),
[tsh-05-inspector](completed/tsh-05-inspector.md),
[tsh-06-cli](completed/tsh-06-cli.md),
[tsh-07-docs](completed/tsh-07-docs.md) and
[tsh-08-wiring](completed/tsh-08-wiring.md). The superseded stubs
[tsh-01-model](completed/tsh-01-model.md) and
[tsh-04-cell-editing](completed/tsh-04-cell-editing.md) are archived with
them as history. Final gate logs (tsh-08-wiring): `mise run test` 3607
pass, 64 skip, 0 fail; `mise run test-cli` 448 pass, 0 fail on attempt 1;
typecheck, lint, `mise run build` and `mise run build-cli` clean. Logs:
`tmp/tsh-s780/tsh-08-wiring/resume/`. Integration logs:
`tmp/tsh-s780/reconcile-wave-006/`. Evidence roots: `tmp/tsh-s780/<planId>/`.
Progress logs remain in `progress/`. Browser E2E coverage does not exist in
this repository, so canvas interactions still need a manual desktop smoke
test.

Connector routing and arranging (design: `design-docs/specs/design-connector-routing-arranging.md`; no GitHub issue): overlap repair, nearest free label placement, routing parity and end-to-end coverage are finished. The combined `mise run verify` passed (Bun: 3484 pass, 64 skip, 0 fail; Rust: 85 pass, 0 fail, 0 ignored), and `mise run test-cli` passed (438 pass, 0 skip, 0 fail; native parity ran). Logs: `tmp/crl-s759/crl-10-finish/final/`. The uncontended target is at most 6 user seconds per arrange command; recorded means are layered 4.873 and route 3.890 seconds. Evidence roots: `tmp/crl-s749/<planId>/`, `tmp/crl-s753/<planId>/`, `tmp/crl-s754/<planId>/`, and `tmp/crl-s759/<planId>/`; progress logs remain in `progress/`.

The crl plans and manifests belong in `completed/` because the request named them, unlike other feature manifests in `active/`. Replaced manifests `crl-s749-dispatch.json`, `crl-s753-dispatch.json`, and `crl-s754-dispatch.json` are in `completed/`. The workflow plan-archive node moves `crl-09-parity-e2e.md`, `crl-10-finish.md`, and `crl-s759-dispatch.json` there after final verification.

File save stability (session 751; design:
`design-docs/specs/design-file-save-stability.md`; no GitHub issue). An
outside change to an open file no longer causes a save without unsaved in-app
changes, saves keep unchanged records byte-identical, and same-folder saves
leave relative image references alone. Save As keeps a reference when it still
resolves, otherwise copies the image and reports the copy. Integration review
accepted the combined tree. The final gate log records `mise run verify` exit 0
with 3292 pass, 51 skip, 0 fail. The fss-04 progress log records 85 Rust passes.
`mise run test-cli` was not required because no CLI code changed. There is no
browser E2E suite, and the reported scenario has not been run in the real
desktop app; session tests use a mock backend. Progress logs stay in
`progress/`. Evidence: `tmp/fss-s751/<planId>/` and
`tmp/fss-s751/serial-reconcile-wave-003/mise-verify.log`.

| Plan | Scope |
|---|---|
| [fss-00-overview](completed/fss-00-overview.md) | Waves, ownership and pinned contracts |
| [fss-01-preserving-serializer](completed/fss-01-preserving-serializer.md) | `serializeDocumentPreservingText` in `packages/io` |
| [fss-02-attachments](completed/fss-02-attachments.md) | Per-`src` attachment decisions and Save As copies |
| [fss-03-session](completed/fss-03-session.md) | Save gate, reconcile, snapshot loop, status note and session tests |
| [fss-04-docs-final](completed/fss-04-docs-final.md) | User docs and final verification |

Sequence self-messages (session 750; design:
`design-docs/specs/design-sequence-self-messages.md`, user QA:
`design-docs/user-qa/sequence-self-messages.md`; no GitHub issue). A sequence
participant can connect to itself in the Bun and native CLI and with the app's
message tool, for `sync`, `async` and `return`. A self-message draws as a loop
with its label beside it in SVG, PNG, PDF and on the canvas, and rows,
activations and lifelines leave room for the loop. Golden fixtures from base
commit 1e8f43d cover documents without self-messages. Wave 1 ran plan 01, wave
2 ran plans 02-05, and wave 3 ran plans 06 and 07. Serial reconciliation on the
combined tree recorded `mise run verify` exit 0 (3309 pass, 58 skip, 0 fail)
and `mise run test-cli` exit 0 on its first attempt (365 pass, 0 fail). Median
native user time was 1.13 s against 1.08 s for the pre-change binary, a ratio
of 1.05. There is no browser E2E suite, so the canvas has interaction and pure
helper tests only. Native raster tests have run only on macOS. Native PNG loses
label text for an unresolved named font such as Arial; this is a pre-existing
defect left for an owner decision. Plan 06 lines 62 and 66 keep wording that
its review brief superseded: independent edit runs are compared on everything
not generated, and its native PNG fixture uses the default font. Q1 and Q2 in
the user QA stay open on their defaults. Progress logs stay in `progress/`.
Evidence: `tmp/seq-self-s750/<planId>/` and
`tmp/seq-self-s750/reconcile-wave-005/`.

| Plan | Scope |
|---|---|
| [seq-self-01-contract](completed/seq-self-01-contract.md) | Pre-change goldens, loop geometry, row layout, route, label anchor and connect rule |
| [seq-self-02-export](completed/seq-self-02-export.md) | SVG loop, label placement and export viewBox bound |
| [seq-self-03-shape-bounds](completed/seq-self-03-shape-bounds.md) | Sequence shape bounds, rows, activations and lifelines |
| [seq-self-04-authoring](completed/seq-self-04-authoring.md) | Self-message planning in `planSequenceMessage` and authoring tests |
| [seq-self-05-canvas](completed/seq-self-05-canvas.md) | Canvas loop, label and message tool drag |
| [seq-self-06-cli](completed/seq-self-06-cli.md) | `types` note, CLI tests, native parity, PNG containment and timing |
| [seq-self-07-wiring](completed/seq-self-07-wiring.md) | Help text, `docs/cli.md` and help parity tests |

Element conversion, sequence participant shapes and ERD frame scope (session
748; design: `design-docs/specs/design-convert-participant-frame-scope.md`; no
GitHub issue). The work added the `convert` edit operation, `delete` with
`reconnectTo`, conversion checks in desktop reconciliation, stick figure and
cylinder participants in export and on the canvas, the `ddl --frame` table
scope rule, and the `frame-straddle` lint warning. The final gate logs record
`mise run verify` 3344 pass, 54 skip, 0 fail; `mise run test-cli` 392 pass, 0
fail on attempt 2, after attempt 1 hit native deadline timeouts; and native
parity 3 pass, 0 fail. Median CPU ratios against the pre-change binary are
update 0.989, ddl 1.010, lint 0.990 and svg 0.964. There is no browser E2E
suite, and actor and db participants have not been rendered on the desktop
canvas; a manual check of a sequence page with all three kinds is still worth
doing before release. Progress logs stay in `progress/`. Evidence:
`tmp/cpf-s748/<planId>/` and `tmp/cpf-s748/reconcile-wave-005/`.

| Plan | Scope |
|---|---|
| [cpf-00-overview](completed/cpf-00-overview.md) | Waves, ownership and final verification |
| [cpf-01-convert-command](completed/cpf-01-convert-command.md) | `convertElement` command and editor facade methods |
| [cpf-02-participant-export](completed/cpf-02-participant-export.md) | Participant notation, SVG export and `types` |
| [cpf-03-ddl-frame-scope](completed/cpf-03-ddl-frame-scope.md) | DDL scope resolver and `frame-straddle` rule module |
| [cpf-04-edit-convert-op](completed/cpf-04-edit-convert-op.md) | `convert` op, `delete` `reconnectTo` and report |
| [cpf-05-desktop-reconcile](completed/cpf-05-desktop-reconcile.md) | Conversion checks in `planOutsideChange` |
| [cpf-06-wiring](completed/cpf-06-wiring.md) | Core exports, lint hook, help, docs and README |
| [cpf-07-canvas-view](completed/cpf-07-canvas-view.md) | Canvas participant view |
| [cpf-08-native-parity](completed/cpf-08-native-parity.md) | Native parity tests and CPU timing |

CLI layout, merge and lint (sessions 725, 731, 732, 736, 737 and 740;
design: `design-docs/specs/design-cli-layout-merge-lint.md`; no GitHub
issue). The work added `arrange --mode layered|route`, the `merge` command
and Git merge driver, `lint --fix` and `lint --metrics`, the edit selectors
`name:<text>`, `where`, `expect` and `select`, `carryMembers`, global
`--quiet`, warning collapse, and page-scoped edit performance. Integration
review accepted the combined tree. The final gate logs record `mise run
verify` 3167 pass, 43 skip, 0 fail; `mise run test-cli` 289 pass, 0 fail;
and native parity 20 pass, 0 fail. Native marginal
ratios against the pre-change binary are batch 1.0000 and mixed 1.0303, and
the 120-unit layered median is 1.93x the 60-unit median. There is no browser
E2E suite. Owner question Q11 in `design-docs/user-qa/cli-layout-merge-lint.md`
stays open and non-blocking: the current depth-one behavior is kept and
documented, and E2 is not reported as fully met for its conflict inputs. An
answer that changes depth-one behavior needs a new plan. Warnings from the
Gerber, PCB and breadboard commands still print one per line. Progress logs
stay in `progress/`. Evidence: `tmp/clm-s740/<planId>/`.

| Plan | Scope |
|---|---|
| [clm-00-overview](completed/clm-00-overview.md) | Waves, ownership and continuation history |
| [clm-01-merge](completed/clm-01-merge.md) | Three-way merge engine and `merge` command |
| [clm-02-connector-edit-perf](completed/clm-02-connector-edit-perf.md) | Connector fields and page-scoped edit performance |
| [clm-03-lint-core](completed/clm-03-lint-core.md) | Core diagram lint rules |
| [clm-04-edit-usability](completed/clm-04-edit-usability.md) | Edit usability additions |
| [clm-06-route-arrange](completed/clm-06-route-arrange.md) | `arrange --mode route` and lint metrics |
| [clm-07-layered-core](completed/clm-07-layered-core.md) | Layered arrange core |
| [clm-08-lint-cli](completed/clm-08-lint-cli.md) | Diagram lint CLI |
| [clm-09-wiring](completed/clm-09-wiring.md) | Final gates, native timing and warning collapse repair |
| [clm-09a-help-docs](completed/clm-09a-help-docs.md) | Full help and documentation |
| [clm-09b-cli-tests](completed/clm-09b-cli-tests.md) | CLI-level and Git merge driver tests |
| [clm-09c-native-parity](completed/clm-09c-native-parity.md) | Native parity tests |
| [clm-10-layered-fixes](completed/clm-10-layered-fixes.md) | Layered title band, frame ranks and ERD support |
| [clm-11-container-carry](completed/clm-11-container-carry.md) | `carryMembers` per container kind |
| [clm-12-bpmn-layered](completed/clm-12-bpmn-layered.md) | BPMN layered arrange |
| [clm-13-edit-selectors](completed/clm-13-edit-selectors.md) | Edit selectors |
| [clm-14-lint-image-path](completed/clm-14-lint-image-path.md) | Lint image path normalization |
| [clm-15-bun-test-jsx](completed/clm-15-bun-test-jsx.md) | `bun test` JSX load fix |

Source module split (sessions 575, 579, 583, 589 and 598; design:
`design-docs/specs/design-source-module-split.md`; no GitHub issue). The
work split `packages/core/src/editor.ts`, `apps/cli/src/edit-command.ts`
and `apps/cli/src/native-parity.test.ts` into modules named for their
responsibility, with no behavior change. `editor.ts` is now 267 lines over
the `editor/facade/` chain, `edit-command.ts` is 156 lines over `edit/` and
`edit/operations/`, and the 17 native parity blocks live in
`apps/cli/src/native-parity/` (`harness.ts` plus documents, drawing,
export, pcb and text-layout topic files). No file in these areas exceeds
700 lines. sms-01 (9ef8639) passed both independent reviews in session
589. sms-02 (99df8d4) and sms-03 passed their test-integrity and
adversarial reviews and the serial integration review in session 598;
sms-02 needed no repair. Final gates on the combined tree, each inside the
three-attempt load-tolerant loop: `mise run verify` 2956 pass, 25 skip,
0 fail; `mise run test-cli` 183 pass, 0 fail, no skip; CPU time within
1.15x of nodetto-cli 0.8.5 (ratio 0.967). Parity blocks were counted and
their names compared with 99df8d4 statically. The five dispatch manifests
are in `completed/` with their pre-archive `active/` `planPath` values:
`source-module-split-s575-dispatch.json` was never dispatched,
`source-module-split-s579-dispatch.json` stopped on a provider error,
`source-module-split-s583-dispatch.json` stopped on load-bound test-cli
timeouts, `source-module-split-s589-dispatch.json` stopped on the
zero-test collection check after sms-01 passed review and sms-02 was
implemented, and `source-module-split-s598-dispatch.json` is the final
dispatch. Progress logs stay in `progress/`. Evidence:
`tmp/source-module-split-s598/<planId>/final/`.

| Plan | Scope |
|---|---|
| [sms-01-editor-facade](completed/sms-01-editor-facade.md) | `Editor` facade chain in `packages/core/src/editor/facade/` with planners in `editor/*.ts` |
| [sms-02-cli-edit](completed/sms-02-cli-edit.md) | `nodetto-cli edit` split into `edit/batch.ts`, `edit/apply-batch.ts`, `edit/report.ts` and `edit/operations/` |
| [sms-03-native-parity](completed/sms-03-native-parity.md) | Native parity tests split into `apps/cli/src/native-parity/` topic files |

Text-layout lint (sessions 551, 552, 555 and 556; design:
`design-docs/specs/design-text-layout-lint.md`, owner decisions in
`design-docs/user-qa/text-layout-lint.md`; no GitHub issue). `nodetto-cli
lint` checks architecture, freeform and flowchart pages for
`label-overflow`, `label-collision` and `note-overflow`, and whole-page SVG,
PNG and PDF exports print the same findings as warnings without changing
the output. Label and note width count East Asian Wide and Fullwidth
graphemes at 1 em on the lint side only; export wrapping is unchanged.
Plans 01-05 delivered the architecture-only lint (s551; plan 05 was
blocked only by a binary-less parity run). Plans 06-08 started the
revision (s552), and 07 and 08 were accepted. Plans 09-11 were superseded
because their gates included a CLI command expected to fail until a later
plan landed (s552, s555). Plan 12 then covered the core rules review, CLI
lint and export, and the CLI test updates, and was accepted (s556). Plan
13 (native parity for wide labels, freeform and flowchart pages) was
blocked only by a binary-less skip run in its gate. Its parity run against
the release binary passed (17 pass, 0 fail), and it was verified and
archived by hand.

| Plan | Scope |
|---|---|
| [tll-00-overview](completed/tll-00-overview.md) | Architecture-only lint: waves, ownership and final verification |
| [tll-01-core-lint](completed/tll-01-core-lint.md) | Core rules and engine in `packages/core/src/text-layout-lint` |
| [tll-02-cli-help-docs](completed/tll-02-cli-help-docs.md) | CLI help and `docs/cli.md` for the architecture-only lint |
| [tll-03-cli-lint](completed/tll-03-cli-lint.md) | `lint` routing for architecture pages |
| [tll-04-cli-export](completed/tll-04-cli-export.md) | Export layout warnings on stderr |
| [tll-05-native-parity](completed/tll-05-native-parity.md) | Native CLI parity for lint and export, including dense pages |
| [tll-06-overview](completed/tll-06-overview.md) | Revision overview for the Q1 page kinds and Q2 wide width (superseded by 12-13 for the CLI side) |
| [tll-07-wide-width](completed/tll-07-wide-width.md) | Table-driven East Asian Wide/Fullwidth width in `packages/core/src/wide-text-width.ts` |
| [tll-08-help-docs](completed/tll-08-help-docs.md) | Help and docs for the revised rules and page kinds |
| [tll-09-core-rules](completed/tll-09-core-rules.md) | Superseded by tll-12 (core rule changes reviewed there) |
| [tll-10-cli-lint-export](completed/tll-10-cli-lint-export.md) | Superseded by tll-12 |
| [tll-11-native-parity](completed/tll-11-native-parity.md) | Superseded by tll-13 |
| [tll-12-core-cli-lint-export](completed/tll-12-core-cli-lint-export.md) | Core rules review, CLI lint and export page kinds, CLI test updates |
| [tll-13-native-parity](completed/tll-13-native-parity.md) | Native parity for wide labels, freeform and flowchart pages |

BPMN export ownership (session 550; design:
`design-docs/specs/design-bpmn.md` export ownership revision, sections 5.2,
5.3, 5.3.1, 8, 11 and 14; no GitHub issue). This work fixes two problems.
A boundary event with `attachedTo` but no `parent` was exported into an
extra unreferenced process. A sequence flow from such an event was emitted
twice, so the XML re-import failed. Parentless text annotations and groups
on pages with participants now go into `bpmn:collaboration`, and an export
that would repeat an id warns `Duplicate BPMN id <id> was emitted.` Wave 1
ran plans 01, 02 and 03; wave 2 ran plan 04, after 01-03. The session-550
serial integration review accepted all of them on the combined tree. Each
of these exited 0: `bun test packages/io/src/bpmn` (47 pass, 1
pre-existing skip, 0 fail), `bun test packages/io
apps/cli/src/bpmn-commands.test.ts` (282 pass, 1 skip, 0 fail),
`mise run lint-ts` and `CARGO_TERM_QUIET=true mise run check`. No native
CLI code changed, so `mise run test-cli` was not required. There is no
browser E2E suite. The dispatch manifest
`active/bpmn-export-ownership-s550-dispatch.json` keeps the pre-archive
`active/` `planPath` values. Evidence:
`tmp/bpmn-export-ownership-s550/<planId>/` and
`tmp/bpmn-export-ownership-s550/reconcile/wave-00N/`.

| Plan | Scope |
|---|---|
| [bpmn-export-ownership-00-overview](completed/bpmn-export-ownership-00-overview.md) | Waves, ownership, worker rules, serial reconciliation and final verification |
| [bpmn-export-ownership-01-import-collab-artifacts](completed/bpmn-export-ownership-01-import-collab-artifacts.md) | Import parentless text annotations, groups and associations from `bpmn:collaboration` |
| [bpmn-export-ownership-02-duplicate-id-guard](completed/bpmn-export-ownership-02-duplicate-id-guard.md) | `duplicateIdWarnings` over BPMN model and BPMNDI ids, excluding extension vocabularies |
| [bpmn-export-ownership-03-export-placement](completed/bpmn-export-ownership-03-export-placement.md) | Boundary events placed by their `attachedTo` host, collaboration artifacts, each sequence flow emitted once |
| [bpmn-export-ownership-04-roundtrip-integration](completed/bpmn-export-ownership-04-roundtrip-integration.md) | Guard wired into `exportBpmnXml`; boundary-event-plus-group round trip and safeguard tests |

Shape lateral consistency (sessions 544-548; design:
`design-docs/specs/design-shape-lateral-consistency.md`, user QA:
`design-docs/user-qa/shape-lateral-consistency.md`). Covers
`semantic.unknownField` warnings, the geo `actor` stick figure, exact
draw.io `umlActor` and native UML exports, and open `draw.path` contours.
Waves: 01 and 02; then 03, 04 and 05 (after 01); then 06 (after 04) and 07
(after 02 and 03). All eight plans were accepted by the session-548 serial
integration review on the combined tree:
`BUN_OPTIONS=--jsx-runtime=classic mise run verify` exit 0 (2888 pass, 23
skip, 0 fail). No browser E2E suite exists, so the stick-figure tile and
open-path editing have unit and SVG coverage only. The dispatch manifest
`active/shape-lateral-s544-dispatch.json` keeps the pre-archive `active/`
`planPath` values. Evidence: `tmp/shape-lateral-s544/<planId>/` and
`tmp/shape-lateral-s544/reconcile/session-548-wave-00N/`.

| Plan | Scope |
|---|---|
| [slc-00-overview](completed/slc-00-overview.md) | Waves, ownership, per-worker protocol, final verification |
| [slc-01-ir-drawing-contract](completed/slc-01-ir-drawing-contract.md) | `GEO_KINDS` actor, `PathContour.closed`, open-contour validation, outline rules |
| [slc-02-ir-unknown-field](completed/slc-02-ir-unknown-field.md) | `semantic.unknownField` warning, registry keyOrder audit, corpus audit test |
| [slc-03-geo-actor](completed/slc-03-geo-actor.md) | Stick figure geometry, tool, catalogue, palette, inspector label, D2 person |
| [slc-04-open-path-render](completed/slc-04-open-path-render.md) | Open contour geometry, stroke-only hit test, canvas and SVG rendering, consumer skips |
| [slc-05-drawio](completed/slc-05-drawio.md) | draw.io `umlActor` import and export, native UML component, interface and port export |
| [slc-06-open-path-edit](completed/slc-06-open-path-edit.md) | `PathWorldContour` closed flag through anchor drags, handles and the path inspector |
| [slc-07-cli-docs](completed/slc-07-cli-docs.md) | CLI per-operation warnings, `validate --strict`, TYPICAL, help and docs |

Appearance settings (sessions 539-540; design:
`design-docs/specs/design-appearance.md`, user QA:
`design-docs/user-qa/appearance.md`). Covers the System/Light/Dark app
theme, the dark chrome token set, and the diagram and PCB canvas
backgrounds. All eight plans were accepted by the session-540 serial
integration review on the combined tree:
`BUN_OPTIONS=--jsx-runtime=classic CARGO_TERM_QUIET=true mise run verify`
exit 0 (2778 pass, 23 skip, 0 fail) and `CARGO_TERM_QUIET=true mise run
build` exit 0. The aggregate `--noUncheckedIndexedAccess` typecheck still
exits 2 with 91 errors, equal to the 28c9ded baseline and none in feature
files. The dispatch manifest `canvas-theme-s539-dispatch.json` stays in
`active/`, and its `planPath` values name the pre-archive `active/`
locations. Evidence: `tmp/canvas-theme-s539/<planId>/` and
`tmp/canvas-theme-s539/reconcile/s540-wave-00N/`.

| Plan | Scope |
|---|---|
| [appearance-00-overview](completed/appearance-00-overview.md) | Waves, ownership, pinned contracts, final verification |
| [appearance-01-preferences](completed/appearance-01-preferences.md) | `appearance.ts` contract, three new persisted preferences |
| [appearance-02-canvas-mode](completed/appearance-02-canvas-mode.md) | `canvasBackground` prop and `nodetto-canvas-dark` class in ui-solid |
| [appearance-03-chrome-tokens](completed/appearance-03-chrome-tokens.md) | Desktop chrome tokens and the dark `base.css` block |
| [appearance-04-canvas-css](completed/appearance-04-canvas-css.md) | Canvas token sets and the document paint pin |
| [appearance-05-ui-solid-chrome-css](completed/appearance-05-ui-solid-chrome-css.md) | ui-solid chrome CSS on `var(--token, <literal>)` fallbacks |
| [appearance-06-desktop-wiring](completed/appearance-06-desktop-wiring.md) | `main.tsx`, `App.tsx`, Settings Appearance category, Tauri `setTheme` capability, README |
| [appearance-07-theme-tokens-test](completed/appearance-07-theme-tokens-test.md) | `styles/theme-tokens.test.ts` |

PCB pages in SVG, PNG and PDF export (session 538; design:
`design-docs/specs/design-pcb-svg-export.md`, user QA:
`design-docs/user-qa/pcb-svg-export.md`). Wave 1: plans 01 and 02; wave 2:
plan 03 (after 01); wave 3: plan 04 (after 03). Accepted by the
session-538 serial integration review on the combined tree:
`BUN_OPTIONS=--jsx-runtime=classic mise run verify` exit 0 (2756 pass, 23
skip, 0 fail) and `mise run test-cli` exit 0 (142 pass, native PCB parity
run, not skipped). Evidence: `tmp/pcb-svg-s538/<planId>/` and
`tmp/pcb-svg-s538/reconcile/`. The dispatch manifest
`active/pcb-svg-s538-dispatch.json` keeps the pre-archive `active/`
`planPath` values.

| Plan | Scope |
|---|---|
| [pcb-svg-01-core-view-model](completed/pcb-svg-01-core-view-model.md) | Move the PCB view model and colour table to `packages/core/src/pcb-board/view.ts`; ui-solid re-exports |
| [pcb-svg-02-docs](completed/pcb-svg-02-docs.md) | `docs/pcb/kicad-pcb.md`, `docs/cli.md`, README |
| [pcb-svg-03-svg-renderer](completed/pcb-svg-03-svg-renderer.md) | `renderPcbShape`, `renderShape` dispatch, board rect, core tests |
| [pcb-svg-04-cli-tests](completed/pcb-svg-04-cli-tests.md) | CLI SVG/PNG/PDF test and native parity of the PCB SVG |

KiCad PCB pages (sessions 530-536; design:
`design-docs/specs/design-kicad-pcb.md` revision 3, user QA:
`design-docs/user-qa/kicad-pcb.md`). Plans 01-03 were committed in
6865464, 04-06 and 08 in cf0c4d7, and 07 in 8181d51. Plans 09-13 were
accepted by the session-536 serial integration review on the combined
tree: `mise run verify` exit 0 (2738 pass, 0 fail) and `mise run
test-cli` exit 0 (139 pass). Evidence: `tmp/kicad-pcb-s530/<planId>/`,
`tmp/kicad-pcb-s534/<planId>/`, `tmp/kicad-pcb-s536/<planId>/` and
`tmp/kicad-pcb-s536/reconcile/wave-003/`.

| Plan | Scope |
|---|---|
| [kicad-pcb-00-overview](completed/kicad-pcb-00-overview.md) | Waves, ownership, gates, final verification |
| [kicad-pcb-01-ir-core-contracts](completed/kicad-pcb-01-ir-core-contracts.md) | `pcb` page kind, six `pcb.*` types, board geometry and page builder |
| [kicad-pcb-02-fabrication-writers](completed/kicad-pcb-02-fabrication-writers.md) | Additive Gerber layer and Excellon drill writer changes |
| [kicad-pcb-03-docs](completed/kicad-pcb-03-docs.md) | `docs/pcb/kicad-pcb.md`, `docs/cli.md`, README |
| [kicad-pcb-04-kicad-reader](completed/kicad-pcb-04-kicad-reader.md) | `.kicad_pcb` reader for KiCad 5 to 9, self-authored fixtures |
| [kicad-pcb-05-core-editing](completed/kicad-pcb-05-core-editing.md) | Footprint move and rotate with track follow, add track and via |
| [kicad-pcb-06-core-connectivity](completed/kicad-pcb-06-core-connectivity.md) | Copper connectivity, ratsnest, net highlight |
| [kicad-pcb-07-core-export](completed/kicad-pcb-07-core-export.md) | `exportPcbBoard`, `encodePcbBoardZip`, drill offset |
| [kicad-pcb-08-core-shapes](completed/kicad-pcb-08-core-shapes.md) | Shape utils for the six `pcb.*` types |
| [kicad-pcb-09-core-index-fixture-integration](completed/kicad-pcb-09-core-index-fixture-integration.md) | `pcb-board` barrel, core index line, fixture acceptance tests |
| [kicad-pcb-10-cli](completed/kicad-pcb-10-cli.md) | `nodetto-cli pcb import` and `pcb gerber`, native parity case |
| [kicad-pcb-11-ui-canvas](completed/kicad-pcb-11-ui-canvas.md) | Canvas views, overlay, Track and Via tools, Layers and Tool options panel, workspace |
| [kicad-pcb-12-ui-inspector-export](completed/kicad-pcb-12-ui-inspector-export.md) | Inspector PCB section with Select net, Export dialog PCB tab |
| [kicad-pcb-13-desktop-open](completed/kicad-pcb-13-desktop-open.md) | Desktop Open of `.kicad_pcb` as a detached document |

Breadboard circuit pages (sessions 485-490; design:
`design-docs/specs/design-breadboard.md` revision 2, user QA:
`design-docs/user-qa/breadboard-mode.md`). Accepted by the session-490
serial integration review (comm-009184) on the combined tree. Overview:
[breadboard-00-overview](active/breadboard-00-overview.md) (still active,
see above). Evidence: `tmp/breadboard-mode-s485/<planId>/` and
`tmp/breadboard-mode-s485/reconcile-s490/`.

| Plan | Scope |
|---|---|
| [breadboard-01-ir-contract](completed/breadboard-01-ir-contract.md) | `breadboard` page kind, 13 `breadboard.*` types, shared pure models, JSONL golden fixture |
| [breadboard-02-core-foundation](completed/breadboard-02-core-foundation.md) | Part catalogue, board layouts, pinned core types |
| [breadboard-03-io-formatters](completed/breadboard-03-io-formatters.md) | BOM CSV, KiCad-style netlist, SPICE netlist; Mermaid/D2 skip |
| [breadboard-04-io-kicad](completed/breadboard-04-io-kicad.md) | S-expression reader, `.kicad_sch` and `.net` importers, `@nodetto/io/kicad` |
| [breadboard-05-collab](completed/breadboard-05-collab.md) | Yjs round trip |
| [breadboard-06-core-editing](completed/breadboard-06-core-editing.md) | Hole-grid snapping, rotation, board carry, annotation |
| [breadboard-07-core-connectivity-erc](completed/breadboard-07-core-connectivity-erc.md) | Connectivity engine, net highlight, eight ERC rules |
| [breadboard-08-core-notation-svg](completed/breadboard-08-core-notation-svg.md) | Shared notation module, resistor bands, SVG export |
| [breadboard-09-core-import-layout](completed/breadboard-09-core-import-layout.md) | Staged off-board import layout |
| [breadboard-10-core-ratsnest-parity](completed/breadboard-10-core-ratsnest-parity.md) | Ratsnest and five schematic-parity rules |
| [breadboard-11-ui-shape-views](completed/breadboard-11-ui-shape-views.md) | Canvas views |
| [breadboard-12-ui-canvas-interaction](completed/breadboard-12-ui-canvas-interaction.md) | Workspace, palette, wire tool, keys, overlays |
| [breadboard-13-ui-inspector](completed/breadboard-13-ui-inspector.md) | Inspector fields, rotation, net highlight |
| [breadboard-14-ui-problems](completed/breadboard-14-ui-problems.md) | Problems panel and cross-probing |
| [breadboard-15-ui-export-dialog](completed/breadboard-15-ui-export-dialog.md) | BOM/KiCad/SPICE in the Export dialog; bun 1.4.0 pin |
| [breadboard-16-cli](completed/breadboard-16-cli.md) | `nodetto-cli lint` and `breadboard bom/netlist/import` |
| [breadboard-17-desktop](completed/breadboard-17-desktop.md) | Workspace following, panel mount, export wiring, KiCad open filter |
| [breadboard-18-example-docs](completed/breadboard-18-example-docs.md) | LED/button example, golden outputs, `docs/breadboard/`, README |

`ddl --frame` name and prefix resolution (design:
`design-docs/specs/design-cli-ai-drawing.md`, "Ids and names" and
"ddl --frame resolution"). One wave; both plans ran in parallel with
disjoint writePaths. Accepted by the integration review on the combined
tree. Evidence: `tmp/ddl-frame/<planId>/` and
`tmp/ddl-frame/reconciliation/wave-001/`.

| Plan | Scope |
|---|---|
| [ddl-frame-01-resolver](completed/ddl-frame-01-resolver.md) | Page-scoped frame resolver in `ddlCommand` and its regression tests |
| [ddl-frame-02-help-docs](completed/ddl-frame-02-help-docs.md) | `ddl` and `pages` help text, README example, help test |

BPMN rendering-defect fix (session-360; design: `design-docs/specs/design-bpmn.md`
6.1, 6.2, 6.4, 11, 13). One wave; both plans ran in parallel with
disjoint writePaths. Accepted by the session-360 integration review on
the combined tree. Evidence: `tmp/bpmn-render-fix-s360/<planId>/`.

| Plan | Scope |
|---|---|
| [bpmn-r1-connector-backdrops](completed/bpmn-r1-connector-backdrops.md) | Pools, lanes, expanded sub-processes and BPMN groups as connector backdrops; layer, routing and canvas-partition tests |
| [bpmn-r2-task-icons-labels](completed/bpmn-r2-task-icons-labels.md) | Original top-left task-type icons, unfilled group body, single label origin for canvas and export |

BPMN 2.0 operation flow (design: `design-docs/specs/design-bpmn.md`,
user QA: `design-docs/user-qa/bpmn-operation-flow.md`). Accepted by the
session-359 final verification.

| Plan | Scope |
|---|---|
| [bpmn-00-overview](completed/bpmn-00-overview.md) | Waves, ownership, gates, final verification |
| [bpmn-01-ir-core-contract](completed/bpmn-01-ir-core-contract.md) | IR registry types, semantics, validation, waypoint move |
| [bpmn-02-fixtures](completed/bpmn-02-fixtures.md) | Original purchase-request fixtures |
| [bpmn-03-core-editing](completed/bpmn-03-core-editing.md) | Connection legality, containment, pool/lane editing |
| [bpmn-04-core-notation-svg](completed/bpmn-04-core-notation-svg.md) | Shared notation module and SVG export |
| [bpmn-05-core-lint](completed/bpmn-05-core-lint.md) | bpmnlint-equivalent rules and config |
| [bpmn-06-io-bpmn-xml](completed/bpmn-06-io-bpmn-xml.md) | BPMN 2.0 XML import/export |
| [bpmn-07-collab](completed/bpmn-07-collab.md) | Yjs round trip |
| [bpmn-08-ui-solid-views](completed/bpmn-08-ui-solid-views.md) | Canvas views |
| [bpmn-09-ui-solid-palette](completed/bpmn-09-ui-solid-palette.md) | Palette and Add BPMN page |
| [bpmn-10-ui-solid-inspector](completed/bpmn-10-ui-solid-inspector.md) | Inspector BPMN section |
| [bpmn-11-ui-solid-problems-panel](completed/bpmn-11-ui-solid-problems-panel.md) | Problems panel |
| [bpmn-12-cli](completed/bpmn-12-cli.md) | `nodetto-cli lint` and `bpmn import/export` |
| [bpmn-13-core-integration-tests](completed/bpmn-13-core-integration-tests.md) | Cross-package fixture tests |
| [bpmn-14-docs](completed/bpmn-14-docs.md) | README and `docs/bpmn/` |
| [bpmn-15-desktop](completed/bpmn-15-desktop.md) | Desktop menus, `.bpmn` open, dialog filter, file association |

## Slide area and copy shapes (sac-s826 / sac-s830)

Slide sizing, editing overlay and copying shapes between pages. Verification logs: `tmp/sac-s830/sac-08-wiring/final/`. Dispatch manifests remain in `active/`; the archive node moves the plans.

| Plan | Scope |
| --- | --- |
| [sac-00-overview](completed/sac-00-overview.md) | overview |
| [sac-01-slide-data](completed/sac-01-slide-data.md) | slide data |
| [sac-02-copy-shapes-core](completed/sac-02-copy-shapes-core.md) | copy shapes core |
| [sac-03-slide-rect-core](completed/sac-03-slide-rect-core.md) | slide rect core |
| [sac-04-slide-collab-duplicate](completed/sac-04-slide-collab-duplicate.md) | slide collab duplicate |
| [sac-05-cli-copy-shapes](completed/sac-05-cli-copy-shapes.md) | cli copy shapes |
| [sac-06-slide-area-overlay](completed/sac-06-slide-area-overlay.md) | slide area overlay |
| [sac-07-settings-and-picker-ui](completed/sac-07-settings-and-picker-ui.md) | settings and picker ui |
| [sac-08-wiring](completed/sac-08-wiring.md) | wiring |

## Pages list (pgl-s835)

Collapsible Pages list in the desktop left pane, with shared page actions
extracted from the tab menu. Design:
[design-page-list](../design-docs/specs/design-page-list.md). Verification
logs: `tmp/pgl-s835/reconcile-wave-005/`. The dispatch manifest
[pgl-s835-dispatch.json](active/pgl-s835-dispatch.json) remains in `active/`;
the archive node moves the plans.

| Plan | Scope |
| --- | --- |
| [pgl-01-page-actions](completed/pgl-01-page-actions.md) | shared page actions |
| [pgl-02-page-list](completed/pgl-02-page-list.md) | PageList component and DOM tests |
| [pgl-03-wiring](completed/pgl-03-wiring.md) | preference, App wiring, docs |

## Document pages and snippets (dps-s861 / dps-s863 / dps-s864)

Code and Markdown snippets, page frames with vertical or horizontal flow,
page-frame slideshow, and document PDF/Markdown export. Design:
[design-document-pages-snippets](../design-docs/specs/design-document-pages-snippets.md).
Final verification logs: `tmp/dps-s864/dps-17-final/`. The dispatch manifests
remain in `active/`; the archive node moves the plans.

| Plan | Scope |
| --- | --- |
| [dps-01-syntax](completed/dps-01-syntax.md) | syntax highlighting |
| [dps-02-markdown](completed/dps-02-markdown.md) | Markdown parsing and layout |
| [dps-03-model](completed/dps-03-model.md) | snippet and page-frame IR model |
| [dps-04-page-geometry](completed/dps-04-page-geometry.md) | page geometry and flow |
| [dps-05-pdf-text-layer](completed/dps-05-pdf-text-layer.md) | PDF text layer |
| [dps-06-pdf-native](completed/dps-06-pdf-native.md) | native PDF encoder |
| [dps-07-docs](completed/dps-07-docs.md) | initial docs |
| [dps-08-code-shape](completed/dps-08-code-shape.md) | code snippet shape |
| [dps-09-markdown-shape](completed/dps-09-markdown-shape.md) | Markdown snippet shape |
| [dps-10-snippet-ui](completed/dps-10-snippet-ui.md) | snippet palette, editing and inspector |
| [dps-11-page-editing](completed/dps-11-page-editing.md) | page-frame editing |
| [dps-12-presentation](completed/dps-12-presentation.md) | page-frame slideshow |
| [dps-13-pdf-app-encoder](completed/dps-13-pdf-app-encoder.md) | app PDF encoder |
| [dps-14-document-export](completed/dps-14-document-export.md) | document PDF/Markdown export |
| [dps-15-cli-authoring](completed/dps-15-cli-authoring.md) | CLI snippet and page-flow authoring |
| [dps-16-fallbacks](completed/dps-16-fallbacks.md) | fallbacks |
| [dps-17-wiring](completed/dps-17-wiring.md) | wiring and acceptance |
| [dps-17a-owner-tests](completed/dps-17a-owner-tests.md) | owner-decided test updates |
| [dps-17b-golden-identity](completed/dps-17b-golden-identity.md) | golden fixture and store identity |
| [dps-17c-page-ui-tests](completed/dps-17c-page-ui-tests.md) | page palette, action and navigation tests |
| [dps-17d-pdf-text-individual](completed/dps-17d-pdf-text-individual.md) | PDF text for individual exports |
| [dps-17e-desktop-export-tests](completed/dps-17e-desktop-export-tests.md) | desktop and ExportDialog export tests |
| [dps-17f-cli-parity](completed/dps-17f-cli-parity.md) | CLI Markdown and native parity tests |
| [dps-17g-docs-examples](completed/dps-17g-docs-examples.md) | docs and examples |
| [dps-17-final](completed/dps-17-final.md) | final integration gates |

## Lean 4 formal verification (fv-s942 / fv-s959)

The Lean 4 models, proofs and conformance vectors under `formal/` are
implemented (design: `design-docs/specs/design-formal-verification.md`;
user documentation: `docs/formal.md`; no GitHub issue). Evidence is under
`tmp/fv-s959/`; progress logs remain in `progress/`.

Integration gates (session 959, wave 007): `mise run prove` exited 0 with
`audit: ok` (66 required statements, 3 allowed-open statements:
`decodeNmesh_encodeNmesh`, `treeSearch_visits_overlaps`,
`overlappingPairs_visits_overlaps`); `bun run typecheck` and `bun run lint`
exited 0; the `*.formal.test.ts` conformance tests reported 768 pass and
0 fail. Logs: `tmp/fv-s959/reconcile-wave-007/`. There is no browser E2E
suite, and no UI code changed.

All fv plans except the overview (`fv-01-scaffold.md` through
`fv-50-docs.md`, including `fv-24-zorder-reorder.md`, whose theorems were
finished by the split units `fv-24a` to `fv-24f`) are archived to
`completed/` by the workflow plan-archive node.

The [overview](active/fv-00-overview.md) stays in `active/`: its final
verification also lists `mise run verify` and `mise run test-cli`, which
were not run in session 959. The dispatch manifests `fv-s942-dispatch.json`
and `fv-s959-dispatch.json` stay in `active/` with their pre-archive
`planPath` values; s959 was the final dispatch, and neither may be
dispatched again.

### Nodetto.Freehand formal verification (fv-freehand-s990)

The `Nodetto.Freehand` Lean 4 model, 24 theorem proofs, deterministic
conformance vectors (`formal/vectors/freehand.json`), audit registration,
TypeScript conformance test suite (`packages/core/src/freehand/freehand.formal.test.ts`),
finding D8 fix (`joinSketchPointRuns` in `packages/core/src/freehand/eraser.ts`
with regression test in `packages/core/src/freehand/eraser.test.ts`), umbrella
import (`formal/Nodetto.lean`), and documentation (`docs/formal.md`) are
implemented on `feat/freehand-mode` (issue reference
`FH-DESIGN-001 (continuation of session-988; workflow gemini-neon-terra-design-and-implement-review-loop-session-990)`;
design: `design-docs/specs/design-formal-verification.md` Section 6.10;
user documentation: `docs/formal.md`). Option A scopes the zero-open-statement
gate strictly to `Nodetto.Freehand` (24 required, 0 open), retaining the 3
pre-existing baseline open statements in `Nmesh` and `Overlap` unchanged
(workspace totals: `required 99, open 3`). Evidence is under
`tmp/fv-freehand-s990/<planId>/` and `tmp/fv-freehand-s990/reconcile-wave-004/`;
progress logs remain in `progress/`.

| Plan | Scope |
| --- | --- |
| [freehand-model](completed/freehand-model.md) | `Nodetto.Freehand.Model`, `Nodetto.Freehand.Vectors`, `Nodetto.Freehand` root, and `vectors-freehand` Lake executable |
| [freehand-vectors-audit](completed/freehand-vectors-audit.md) | `formal/scripts/audit.ts` registration for `Freehand` and generated `formal/vectors/freehand.json` |
| [freehand-proofs](completed/freehand-proofs.md) | `Nodetto.Freehand.Theorems` proving all 24 required `Nodetto.Freehand` theorems |
| [freehand-conformance](completed/freehand-conformance.md) | Finding D8 `joinSketchPointRuns` extraction/regression and `packages/core/src/freehand/freehand.formal.test.ts` conformance suite |
| [freehand-docs](completed/freehand-docs.md) | `formal/Nodetto.lean` umbrella import and `docs/formal.md` theorems, B9/B10, D8, and out-of-model documentation |

Integration gates (session 990, wave 004): `mise run prove` exited 0 with
`audit: ok` (24 Freehand required, 0 Freehand open; workspace totals
`required 99, open 3`), `bun run typecheck` and `bun run lint` exited 0, and
focused freehand tests (`freehand.formal.test.ts` and `eraser.test.ts`) passed
(48 pass, 0 fail). Logs: `tmp/fv-freehand-s990/reconcile-wave-004/`.
Pre-existing baseline failures outside session-990 scope
(`apps/cli/src/ai-commands.test.ts:342` and
`packages/ui-solid/src/viewer-actions.test.ts:72`) remain tracked. There is no
browser E2E suite in this repository, and no UI files were modified.

All five plans (`freehand-model.md`, `freehand-vectors-audit.md`,
`freehand-proofs.md`, `freehand-conformance.md`, and `freehand-docs.md`) are
archived to `completed/` by the workflow plan-archive node. The dispatch
manifest `fv-freehand-s990-dispatch.json` stays in `active/` with its
pre-archive `planPath` values and must not be dispatched again.
