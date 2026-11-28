# Freehand drawing

Freehand pages (`pageKind: "freehand"`) provide a canvas for ink. Any non-`cad3d` page can also use `mode: "freehand"`. Freehand strokes (`draw.freehand`) and Freehand write boxes (`draw.sketch`) are available in all 15 non-3D modes: freehand, flow, app, web, erd, class, component, usecase, sequence, state, flowchart, bpmn, breadboard, pcb and all. CAD 3D pages exclude both ink element types and freehand mode.

## Drawing and editing

Choose Pen (P), Marker (M), or Highlighter (K), then draw on the canvas. Brush presets control the stroke's appearance; the highlighter defaults to 0.38 opacity. Eraser (E) supports whole-stroke and partial split modes. S selects the Freehand write box tool and V selects the selection tool.

A Freehand write box holds multiple strokes. Double-click its body to draw inside; double-click its header to edit the label. Escape cancels an in-progress stroke or erase gesture first; otherwise it exits box drawing while keeping the box selected, and a subsequent Escape clears the selection. Space temporarily pans the canvas. Choose plain, ruled, grid, or dots for the pad style. A box can be resized, rotated, and connected to other elements; resizing scales its ink from an immutable viewBox, which defaults to 320 by 220.

The inspector can clear strokes, explode a box into individual strokes, or flatten compatible ink into a vector path. Flattening rejects mixed paint and pressure-dependent rendering, as well as empty, undersized, or over-capacity paths. Packing a freehand stroke into a box rejects incompatible paint such as gradients, dashes, fills, custom caps or joins, effects, or capacity overflow. Conversions that would remove referenced elements are rejected rather than silently dropping connectors. Local editing enforces 512 strokes and 20,000 points per box; merged overflow remains readable and is reported as a warning.

## JSONL schema

The schema version remains `1`. A `draw.freehand` element stores `semantic.points` and optional `closed`, `brush`, `smoothing`, and `streamline` fields. Points have `x`, `y`, and optional pressure and control handles. A `draw.sketch` element stores a label, pad style, viewBox dimensions, and `strokes`; each stroke has an ID and points and can carry brush, color, width, opacity, blend mode, smoothing, and streamline. A point's `break: true` starts a separate subpath within the same stroke. Explicit `viewBoxWidth` and `viewBoxHeight` must each be at least 1.

## CLI

```sh
nodetto-cli types --kind freehand
nodetto-cli types draw.sketch
nodetto-cli shapes freehand
nodetto-cli draw notes.jsonl draw.sketch --label Notes --size 320x220
nodetto-cli export notes.jsonl --format svg --theme light --output notes.svg
nodetto-cli export notes.jsonl --format svg --theme dark --output notes-dark.svg
nodetto-cli capture notes.jsonl --theme light --output capture-light.png
nodetto-cli capture notes.jsonl --theme dark --output capture-dark.png
printf '%s\n' '[{"op":"add-page","id":"ink","name":"Ink","kind":"freehand"}]' | nodetto-cli edit notes.jsonl --ops -
```

Use `set-page-mode` with `mode: "freehand"` in an edit batch to switch a non-CAD page. See the [CLI guide](cli.md) for editing and export options.
