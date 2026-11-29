---
name: nodetto-visual-capture
description: Render nodetto 2D and 3D pages to PNG/JPG with nodetto_capture --inline and inspect them for visual defects.
license: MIT
---

# Nodetto Visual Capture & Inspection

Use this workflow whenever you want to visually inspect a diagram or 3D CAD page after authoring or editing it.

## Steps
1. Call `nodetto_capture` with `args: ["<file.jsonl>", "--page", "<page-id>", "--inline"]`.
   - `--inline` returns the rendered PNG/JPG directly as an MCP image content block (up to 1 MiB) in addition to writing the file path.
   - If the image exceeds 1 MiB, reduce `--size` or pass `--format`, `jpg`.
2. Inspect the rendered image for:
   - Overlapping shapes or crossed labels
   - Clipped text inside boxes, tables, or swimlanes
   - Disconnected or poorly routed connectors
   - Unreadable contrast in light/dark themes (test with `--theme dark` when relevant)
3. Fix any visual defects with `nodetto_edit` (e.g. `move`, `resize`, `arrange`, or style updates) and re-capture until clean.
4. For 3D CAD pages, inspect multiple angles (e.g. `--view iso`, `--view top`, `--view front`) and check interference reports with `nodetto_capture` options (see `nodetto_help` with `args: ["capture"]`).
