# Nodetto on Odin

Development is paused on `migration/odin` as of 2026-12-21. The most recent
editor change is `418449e`. Keep the branch available for work on native
editing. A complete product migration and release remain open.

## What works

The macOS page editor opens a selected page with `nodetto open FILE --page ID`.
It uses Gekko for the native window and drawing and Emaki for shared geometry.
The page controller handles selection, marquee and modifier changes, group
translation, cancellation on focus loss, undo and redo. One committed drag
occupies one history entry. The history limit is configurable from 0 through
1000. Existing document checks include conflict-aware saving and reload.

## Reproduce the last check

Use a recursive checkout, Odin dev-2026-12 and a macOS graphical session.
Run the commands separately from the project root.

```sh
mise run --jobs 1 verify:multi
mise run --jobs 1 verify:page
mise run --jobs 1 verify:history
mise run --jobs 1 verify:diagram
python3 -B tests/odin/parity/check.py --checkpoint
```

The four native gates passed in the reviewed checkout. The final branch
also passed `verify:multi` on the files committed at `418449e`. Lean covers
selected-set movement, cancellation and bounded undo/redo. Odin replayed
21 Quint traces with 750 steps using seeds 11, 17, 23, 31 and 47. Changes to
membership, position, history and preview each failed at the expected field.
Checked and optimized runs passed the native drag, pixel, save and reload
checks. The gate reports the full log under the configured Raven home.

## Resume the migration

Read [the parity inventory](odin-parity/README.md) at `aae89cb`. Its production
snapshot still points to `5e700e0`. First link the new selection and movement
evidence to current production code, the frozen reference at `29f34c14` and
the user actions that exercise them. Refresh the inventory before counting
covered capabilities. At this checkpoint 3,303 of 3,305 reference paths still
need mapping, all 72 capability entries await verification and all 20 release
gates await retained evidence. These counts describe audit coverage.

Check rotation and snapping, labels and text input including IME, clipboard,
diagram-specific tools, import and export, collaboration and distribution.
For each item trace a real command or gesture all the way to the visible or
persisted result. Use the existing gates as starting points. Keep platform
drawing in Gekko and reusable editor behavior in Emaki. See also
[document verification](odin-document.md) for the scope of the save tests.

`--checkpoint` confirms inventory consistency. The ordinary readiness check
and `--release` deliberately report PENDING with exit 3 until the required
evidence is present.
