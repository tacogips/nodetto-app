# Nodetto on Odin

The reference is origin/main at 29f34c14. Preserve observable editing
capabilities. Reconsider old Tauri, Solid and Rust boundaries as needed.
Never import private service code. Keep the legacy app runnable throughout.

## First working slice

Build a native macOS editor using Gekko events, drawing and window lifetime.
An in-memory scene with two connected nodes exercises selection, drag,
focus loss, history and zoom. The editor owns world coordinates, IDs,
connector routing and history. Gekko owns the platform and Metal resources.
Compare rotation-picking.test.ts and rotated-connectors.test.ts in
packages/core/src before extending selection to edges. The parallel Gekko
picking change must be reviewed, pinned and exercised in Nodetto before
marking edge selection complete.

Use recursive submodule checkout. Run mise run build:raven followed by
mise run verify:diagram once the editor target lands. Require proof checks,
replayed interaction histories, native input and frame evidence. A passing
model alone cannot demonstrate a working window.

## Remaining work

1. Inventory design-docs, impl-plans, formal, packages and the actual desktop
   journeys. Record each source, replacement decision and executable check.
2. Implement document identity, IR validation, JSONL load/save, failure
   recovery and CLI round trips. Protect user files on failed writes.
3. Expand editing to edge selection, rotation, snapping, groups, multi-select,
   labels and IME, clipboard, inspector, shortcuts and viewport tools.
4. Check ERD and DDL, UML, sequence, flow, state, BPMN, typed grids, artboards,
   circuits and CAD independently. Include import/export, collaboration client
   boundaries and offline behavior.
5. Verify accessibility, menu actions, packaging and real document reopen
   before switching the desktop entry point.

All milestones are open until verified. Add external code only through
pinned Git submodules. Use vendor/gekko/vendor/raven for verification.

## Shared production geometry

Use [viewport](../odin/viewport/viewport.odin) from the editor for zoom,
preview and release. It maps the additive offset and hundredth ticks to
Emaki's [shared input](../vendor/emaki/odin/diagram/shared-input.md).
Pass original position and logical down and current points to drag_origin.
Pass the current offset, anchor, ticks and signed request to zoom_to.
The editor decides whether the gesture is admissible and whether to record
history. Check the adapter with `odin test odin/viewport` and replay the
actual editor against the independent model, including invalid inputs.

The tracked vendor/gekko link resolves through Emaki's public odin/gekko
path. Recursive submodule initialization pins a single Gekko revision.

## Shared contracts with Bukko

Run `mise exec -- python3 -B scripts/check_shared_geometry.py` after building
Raven. It checks the original Lean sources with tests/shared_geometry/Bridge.lean,
then exercises the Odin viewport, editor and selection. The bridge models exact
integer coordinates. The Odin vector test compares unordered pair membership
for all fixtures in formal/vectors/overlap.json. It does not establish a
particular sweep order, tree construction or floating point error bound.

| Feature | Common contract | Application boundary |
| --- | --- | --- |
| Range search | Nodetto.Overlap.overlaps is Emaki.Diagram.ivOverlap on each axis. For ordered bounds this is equivalent to existence of a shared point. Use diagram.rect_intersects for closed candidates. | Keep polygon clipping and CAD traversal in the document layer. |
| Pointer selection | viewport.hit_box and Bukko canvas.rect_contains call diagram.rect_hit_half_open. Every hit survives the candidate check. Adjacent boxes cannot both own a seam. | Real overlaps still need Nodetto paint order (ZOrder/Model.lean) or Bukko's typed priority. |
| Gesture cancellation | Preserve committed data and invalidate pending input on blur. See Emaki diagram_input/Input.lean and Undo/Stack.lean abortBatch_keeps_stacks. | A Bukko write needs acknowledgement. Local history in Nodetto can commit on release. |
| Undo | Undo/Stack.lean undo_then_redo and push_clears_redo specify stack behavior. Undo/StoreUndo.lean applyCommands_undo adds command inversion. | Two-node snapshots only cover the first native slice. Verify command inverses and truncated history before generalizing. |
| Drag preview | Recalculate connectors from the preview. Bukko canvas_window/writeback_docs/Drag.lean incident_only_eq_rebuild applies to deterministic endpoint-only routes. | An obstacle moving across a nonincident path can change Nodetto orthogonal routing. Require obstacle invalidation before reusing the optimization. |
