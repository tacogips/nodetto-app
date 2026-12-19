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
