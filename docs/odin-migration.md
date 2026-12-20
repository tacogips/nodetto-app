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

## Configurable undo and redo retention

Set `NODETTO_HISTORY_LIMIT=250` before starting the native editor to keep
up to 250 committed gestures. The default and maximum are 1000. A value of
0 disables history without disabling edits. Missing or invalid environment
values use the default. An explicit `editor.init(history_limit = 250)`
overrides the environment. Always pair init with `defer editor.destroy(&e)`.

The runtime setter `editor.set_history_limit(&e, n)` accepts 0 through 1000.
Out-of-range changes return false and preserve state. The limit counts undo
and redo together. Shrinking preserves the current document, then prioritizes
recent undo entries and fills the remaining space with the nearest redo
entries. Raising the limit cannot recover discarded entries. Shrinking keeps
allocated slots for reuse. The limit is a retention policy, not a memory wipe.

The editor grows its array of before/after pairs only when required, up to
the configured limit. At the limit it rotates the oldest entry in constant
time. Only a successful changed gesture discards redo. A failed reserve ends
the preview and leaves all committed entries and the camera intact. Use
`finish` and `travel` when the host needs outcomes and redraw flags.

Run `mise run verify:history` to audit Lean and replay the one-axis Quint
model against the editor in debug and optimized builds. The replay checks
both halves of every entry, allocation attempts, cursor, capacity, visible
position, connector port and zoom anchor. Blur includes immediate refocus in
this model. Native event dispatch and window rendering require separate tests.

Connector picking uses a four-point-wide projected strip and a six-logical-point
path tolerance. A hit also requires a nearby drawable pixel center in the strip
that is not covered by either node, using current drawable metrics. The adapter
geometry tests exercise the initial midpoint, tolerance boundary, missing metrics,
and covered and partially exposed examples.

The connector selection checks passed in `verify:diagram`. The gate audits the
Lean proofs, replays the Quint model against the editor and checks that a
changed expectation fails. A nonactivating native fixture captured the line
in gray before selection, amber after selection and gray after clearing it.
Suppressing the highlight caused the expected pixel mismatch. The native run
completed 31 GPU submissions and closed the window once. Both build modes of
`verify:history` matched 103 histories and rejected the lost-entry control.

Rotation, other shape kinds, grouping, edge deletion and arbitrary documents
remain open.
