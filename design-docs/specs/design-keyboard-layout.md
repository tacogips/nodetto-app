# Keyboard Layout Pages

Status: design record, revision 1, for branch `feat/keyboard-layout`.
Baseline: commit `0a35708` (Release Nodetto 0.10.5).
Requester context: a self-designed low-profile wireless split keyboard
(`vwwv` repository). The keyboard is designed in Nodetto. Nodetto has PCB
and breadboard page kinds but nothing that lays out key switches on a key
unit grid. This record adds that.

Related records that this one follows and does not replace:

- `design-docs/specs/design-breadboard.md`: the page kind pattern, planners
  and snapping.
- `design-docs/specs/design-kicad-pcb.md`: the millimetre page scale
  (`PCB_PAGE_SCALE = 10`) and the KiCad frame conventions.

## 1. Goals

1. Draw a keyboard layout on a grid measured in key units (u), not pixels.
2. Adjust it easily: snap to a fraction of a unit, nudge by one grid step,
   column stagger, rotated thumb keys, wider keys.
3. Design one half only and get the other half as a live mirror. Detaching
   the mirror turns it into real keys that can then differ from the source.
4. Exchange the layout with the keyboard tool ecosystem: import and export
   KLE (keyboard-layout-editor.com) raw JSON, and export switch positions in
   millimetres (CSV and JSON) for KiCad footprint placement.
5. Edit the same document from the CLI, because AI agents and scripts draw
   with `nodetto-cli`.

Non-goals (this revision): plate or case outline generation, a KiCad
`.kicad_pcb` writer, routing, a keymap editor, splay or tenting angles
between halves beyond a gap, and keycap legends with several positions.

## 2. Terms

| Term | Meaning |
| --- | --- |
| u | One key unit. Its size in millimetres is the layout pitch. |
| pitch | `pitchX` by `pitchY` millimetres per unit. Choc v1 is 18 x 17. MX, Choc v2 with MX caps and Gateron KS-33 are 19.05 x 19.05. |
| grid | Snap step as a fraction of a unit, default 0.25. |
| layout | A `keyboard.layout` element: one half (or a whole board) with its pitch, grid and mirror setting. |
| key | A `keyboard.key` element that belongs to one layout. |
| ghost | A mirrored key drawn and exported from a layout whose mirror is `linked`. A ghost is not stored as an element. |

## 3. Data model (`packages/ir`)

### 3.1 Page kind and mode

- Append `"keyboard"` to `PAGE_KINDS` and `PAGE_MODES`, and add it to
  `DEDICATED_PAGE_MODES`. No `SCHEMA_VERSION` bump, as with `breadboard` and
  `pcb`.
- `KEYBOARD_PAGE_SCALE = 10` page units per millimetre (same as PCB), so a
  layout drawn here lines up with a PCB page of the same board.

### 3.2 Element types

Both types are `category: "node"`. Geometry lives in `visual` (x, y,
width, height, rotation) in page units, like breadboard parts, so the generic
move, rotate, select, copy and undo machinery works unchanged. The semantic
payload holds what the grid needs.

| Type | Semantic payload |
| --- | --- |
| `keyboard.layout` | `name` (string, may be empty), `switch` (`choc-v1` \| `choc-v2` \| `mx` \| `ks33`), `pitchX`, `pitchY` (mm, > 0), `grid` (unit fraction, 0 < grid <= 1), `mirror` (`none` \| `linked`), `mirrorGap` (mm, >= 0, distance between the right edge of this layout and the left edge of the ghost half) |
| `keyboard.key` | `layout` (element id of its `keyboard.layout`), `label` (string, may be empty), `width`, `height` (u, > 0), `row`, `column` (optional integers >= 0, the electrical matrix position), `role` (optional: `thumb`) |

- Key order: layout `name, switch, pitchX, pitchY, grid, mirror,
  mirrorGap`; key `layout, label, width, height, row, column, role`.
- `keyboard.key.layout` is a reference with `onReferenceDeleted:
  "cascade"`: deleting a layout deletes its keys.
- Validation is structural only (enum, finite number, positive, integer).
  Overlapping keys and off-grid keys are lint findings, never document
  errors.

### 3.3 Frames

- A layout's `visual.x, visual.y` is the origin of its unit grid (the top
  left of unit cell 0,0). Its `visual.width/height` is kept equal to the
  bounding box of its keys (planner, section 4.2), with a minimum of 1u.
- A key's unit position is
  `ux = (key.x - layout.x) / (pitchX * KEYBOARD_PAGE_SCALE)`, likewise `uy`.
- A key's `visual.width/height` is always `width * pitchX * scale` by
  `height * pitchY * scale`. The planner rewrites them when `width`,
  `height` or the layout pitch changes.
- `visual.rotation` is clockwise degrees about the key centre (the existing
  visual convention).

## 4. Core behaviour (`packages/core/src/keyboard/`)

### 4.1 Geometry

`keyboardGeometry(document, pageId)` returns, per layout, the keys and the
ghosts as `{ id?, label, centerMm: [x, y], rotation, widthU, heightU, row,
column, side: "source" | "mirror" }`, in millimetres relative to the
layout origin. All exports and the renderer use it.

Mirror of a key with centre `(cx, cy)` and rotation `r`, for a layout of
width `W` (mm) and gap `g`: `axis = W + g / 2`, `cx' = 2 * axis - cx`,
`cy' = cy`, `r' = -r`. Ghost row stays the same; ghost column is
`maxColumn - column` so the right half's matrix reads left to right from
the inner edge. Ghost labels are the source labels.

### 4.2 Planner

A derived planner (run from `Editor.apply`, like
`planBreadboardTranslations`) keeps the frame invariants of section 3.3:

1. Key size follows `width`, `height` and the layout pitch.
2. When a layout's pitch changes, its keys keep their unit positions.
3. A moved layout carries its keys (they move by the same delta).
4. The layout box tracks its keys' bounding box. Moving a key never moves
   the grid origin.

### 4.3 Snapping and nudging

- On a `keyboard` page, dragging a key snaps its unit position to the
  layout grid (`grid` u), measured from the layout origin. Rotated keys snap
  their centre. Holding the existing snap-bypass modifier disables it.
- Arrow keys nudge selected keys by one grid step; with Shift, by one unit.
  (Reuse the existing nudge path; only the step changes on keyboard pages.)

### 4.4 Editing operations

Pure functions that return editor commands, used by the desktop and the CLI:

| Operation | Effect |
| --- | --- |
| `createKeyboardGrid({ columns, rows, thumbKeys, switch, mirror })` | New layout with a `columns x rows` matrix plus an optional thumb row, `row`/`column` assigned |
| `staggerColumn(layoutId, column, offsetU)` | Moves every key of that matrix column by `offsetU` in y |
| `setKeyUnits(keyIds, { width?, height? })` | Changes key width/height in u |
| `rotateKeys(keyIds, degrees, pivot?)` | Rotates keys about a pivot (default: selection centre) |
| `assignMatrix(layoutId)` | Assigns `row`/`column` from geometry: rows by centre y, columns by centre x within each row cluster |
| `detachMirror(layoutId)` | Creates a new layout to the right with real mirrored keys and sets the source mirror to `none` |

### 4.5 Lint

`keyboardFindings(document, pageId)`: overlapping keys (by rotated
rectangles), keys off the grid, duplicate `row/column` pairs in one layout,
keys without a matrix position. Surfaced by `nodetto-cli lint` on keyboard
pages.

## 5. Import and export (`packages/io/src/keyboard/` or core)

- **KLE raw JSON export**: rows of the KLE array, using `x`, `y`, `w`, `h`,
  `r`, `rx`, `ry` properties per key, source and ghost keys both included.
  Labels become the key legend.
- **KLE raw JSON import**: reads the subset above (`x, y, w, h, r, rx, ry`
  and the first legend), creates one layout with the chosen pitch and one key
  per entry. Unknown properties are ignored with a warning.
- **Positions CSV/JSON export**: one row per switch: `side, label, row,
  column, x_mm, y_mm, rotation_deg, width_u, height_u`, centre coordinates
  in the KiCad frame (x right, y down) with the origin at the first layout's
  origin. This is what a KiCad placement script consumes.
- Output is deterministic (fixed key order, 4-decimal mm) so goldens can pin
  it.

## 6. Rendering

- Keys draw as a keycap outline (rounded rectangle inset 0.5 mm from the
  unit cell) with the switch body square (14 mm for Choc v1 / MX) and the
  label centred. Thumb keys use a tinted fill.
- A layout draws its unit grid as faint lines (every `grid` u, stronger
  every 1u) inside its box, its name, and its ghosts as dashed keycaps.
- SVG export uses the same notation function, so exported SVGs show ghosts.

## 7. Desktop

- Workspace `keyboard` (label "Keyboard") with tools: "Layout (6x3 + 3)",
  "Key 1u", "Key 1.5u", "Thumb key".
- New page menu: "Keyboard" (dedicated page name "Keyboard").
- Inspector section for a selected layout (switch, pitch, grid, mirror,
  mirror gap) and keys (label, width, height, row, column, role), plus
  buttons for "Stagger column", "Assign matrix" and "Detach mirror".
- Export dialog tab "Keyboard": KLE JSON, positions CSV, positions JSON.

## 8. CLI

`nodetto-cli keyboard <subcommand>`:

| Command | Effect |
| --- | --- |
| `keyboard new <doc> [--switch choc-v1] [--columns 6] [--rows 3] [--thumb 3] [--mirror linked] [--gap 40]` | Adds a keyboard page with one layout grid (creates the document when missing) |
| `keyboard stagger <doc> --column N --offset U [--layout id]` | Column stagger |
| `keyboard set <doc> --key id[,id] [--width U] [--height U] [--label s] [--rotate deg]` | Edits keys |
| `keyboard matrix <doc> [--layout id]` | Assigns row/column |
| `keyboard mirror <doc> --detach [--layout id]` | Detaches the mirror |
| `keyboard export <doc> --format kle\|csv\|json [--output file]` | Exports |
| `keyboard import <file.json> --output <doc> [--switch choc-v1]` | Imports KLE raw JSON |

`--layout` is optional when the page has one layout. Help text goes in
`apps/cli/src/help.ts`. The native CLI runs the same bundle.

## 9. Tests

- IR: validation of both types, key order, cascade delete.
- Core: geometry (mirror formula, rotated keys), planner invariants, each
  operation, lint, snapping step.
- IO: KLE round trip (export then import gives the same unit positions),
  CSV/JSON golden for `examples/keyboard/split-6x3-3.jsonl`.
- CLI: each subcommand, help, errors.

## 10. Open decisions (defaults in brackets)

1. Default switch [Choc v1, 18 x 17 mm]. Choc v2 or KS-33 would change the
   default pitch to 19.05.
2. Ghost column numbering [mirrored, inner edge = column 0 of the right
   half's own numbering reversed].
3. Splay angle between halves [not in this revision].
