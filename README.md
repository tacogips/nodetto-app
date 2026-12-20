# Nodetto

A desktop diagram editor for ER diagrams, UML, sequence diagrams, flowcharts,
state machines, BPMN, breadboard circuits and app or web design artboards.
Documents are plain, diff-friendly JSONL files, and `nodetto-cli` lets scripts
and AI agents read, draw, check and convert them.

![Nodetto editing an ER diagram](docs/images/nodetto-erd.png)

## Install

```bash
brew install --cask tacogips/tap/nodetto
```

Or download the [macOS DMG](https://github.com/tacogips/nodetto-app/releases/latest/download/Nodetto_aarch64.dmg),
or the Linux `.deb`, AppImage or CLI archive from the
[latest release](https://github.com/tacogips/nodetto-app/releases/latest).
See [Installing Nodetto](docs/install.md) for the command-line link and file
associations.

## Features

- **Diagrams**: ER diagrams with PostgreSQL, MySQL and SQLite DDL export, UML
  class, component and use-case diagrams, sequence diagrams, state machines,
  flowcharts and BPMN operation flows. See [Editing diagrams](docs/editing.md).
- **Spreadsheet tables**: create and edit typed grids with headers and cell
  data, paste TSV from spreadsheets, and build tables from CSV/TSV with the
  CLI. See [Spreadsheet tables](docs/editing.md#spreadsheet-tables).
- **Presentation**: present pages full screen as a slideshow in tab order
  (F5, or Shift+F5 from the current page), with page frames in flow order;
  hide pages, set a slide size and show its slide area while editing. Copy shapes from another page to build
  the next slide, animate linked shapes between slides, and navigate pages in
  the collapsible Pages list. See
  [Presentation](docs/editing.md#presentation).
- **Slide animation settings**: choose slide transitions and shape entrance, exit,
  and linked motion effects in the inspector.
- **Selection toolbar**: icon buttons with hover names and shortcuts, plus a
  Text menu for font size, bold, italic, underline, strikethrough and
  alignment. See [Editing diagrams](docs/editing.md).
- **Import and export**: Mermaid, draw.io, D2, BPMN XML, SVG, PNG, PDF and
  static websites. See [Import and export](docs/import-export.md).
- **Breadboard circuits**: BOM, netlist, electrical rule checks, KiCad import,
  PCB Gerber export and Gerber import. See
  [Breadboard circuit pages](docs/breadboard/README.md).
- **PCB boards**: open KiCad boards, edit parts and tracks, export Gerber
  and drill files, and export the board as SVG, PNG or PDF. See [KiCad PCB
  boards](docs/pcb/kicad-pcb.md).
- **3D CAD**: sketch and extrude parts on dedicated pages, reference PCB
  outlines for enclosures, and exchange solid models with STL. See
  [3D CAD pages](docs/cad3d.md).
- **Design artboards**: web and iPhone screens, transitions, and code export.
  See [Design artboards](docs/design.md).
- **Precise app layers**: text, searchable icons, thin borders and styleable controls.
- **iOS kit and layouts**: editable components, device presets, frame parenting and grid snapping.
- **Prototype flows**: named starts, storyboard links and interactive desktop or HTML presentations.
- **App design checks**: find layout and touch-target issues, export artboards and compare reference images.
- **Appearance**: choose a System, Light or Dark app theme, a Light, Dark or
  Match theme diagram canvas, and a Dark-by-default PCB canvas. See
  [Appearance](docs/editing.md#appearance).
- **Command line and MCP**: an AI agent edits a document while the desktop app
  shows its changes live. See [Command line](docs/cli.md).
- **Local browser serve mode**: run `nodetto-cli serve` to view and edit local
  workspace `.jsonl` diagrams in a web browser with live reload, read-only mode,
  and workspace confinement. See [Serve mode](docs/serve-mode.md).

| Edit an imported board | Export it back to Gerber |
| --- | --- |
| ![The ErgoDash keyboard PCB opened from its Gerber ZIP, with its top silkscreen layer selected for editing](docs/images/nodetto-gerber-edit.png) | ![The Export dialog writing the edited board as Gerber and drill files](docs/images/nodetto-gerber-export.png) |

The [ErgoDash](https://github.com/omkbd/ErgoDash) Rev. 1.2 Gerber ZIP opened
from the Open dialog: copper, silkscreen, drill and outline become editable
vector layers, and **Export > Gerber** writes the edited board back as Gerber
and drill files. ErgoDash is copyright (c) 2018 omkbd and released under the
MIT License.

Code snippets and Markdown snippets are editable on the canvas, with syntax
highlighting and formatted Markdown for technical notes. See
[Code and Markdown snippets](docs/editing.md#code-and-markdown-snippets).

Page frames organize content into paper or slide sizes, with vertical or
horizontal flow and actions to add and navigate frames. See
[Page frames and document flow](docs/editing.md#page-frames-and-document-flow).

The slideshow presents each page frame in flow order, or an ordinary page as
one slide when it has no frames.

Document export produces a multi-page PDF or a Markdown ZIP with SVG assets;
the CLI also writes Markdown and a sibling assets directory. See
[Document export](docs/import-export.md#document-export).

## Command line

Open a JSONL document in the native editor with `nodetto open FILE [--page ID]`.

Use `edit --ops` to create snippets and page frames and set page flow. Export a
document with `--format pdf --document` or `--format markdown --output file.md`;
see the [document examples](examples/document/README.md).

```bash
nodetto-cli table create schema.jsonl --csv data.csv
nodetto-cli inspect schema.jsonl
nodetto-cli shapes --category uml
nodetto-cli draw schema.jsonl usecase:actor --label Customer
nodetto-cli export schema.jsonl --format png --output schema.png
nodetto-cli ddl schema.jsonl --dialect postgresql --check schema.sql
nodetto-cli gerber import board-gerbers.zip --output board.jsonl
nodetto-cli pcb import board.kicad_pcb --output board.jsonl
nodetto-cli serve ./diagrams --open
```

See [Serve mode](docs/serve-mode.md) for local browser editing flags, security
options (`--host`, `--token`, `--readonly`), and asset discovery.

## KiCad PCB boards

| Open a KiCad board | Move a part; its tracks follow |
| --- | --- |
| ![The ErgoDash keyboard PCB opened from its KiCad board file as a PCB page](docs/images/nodetto-kicad-board.png) | ![An LED footprint dragged on the ErgoDash board, with its connected tracks following and its net highlighted](docs/images/nodetto-kicad-edit.png) |

The [ErgoDash](https://github.com/omkbd/ErgoDash) Rev. 1.2 `.kicad_pcb` opened
from the Open dialog: footprints, pads, nets, tracks, vias, zones and the board
outline become a PCB page. Parts and tracks can be moved and edited, the page
saves as Nodetto JSONL, and **Export > PCB** writes Gerber and drill files.
ErgoDash is copyright (c) 2018 omkbd and released under the MIT License.

## Development

```bash
mise install
bun install
mise run dev
```

This repository is the public half of Nodetto: the editor packages and the
Tauri desktop app. The hosted cloud edition lives in a private repository. See
[Development](docs/development.md) for the layout, tasks and release process.

The Lean models in `formal/` and their verification are described in [Formal verification](docs/formal.md).

### Layout, selection, and merging

`arrange --mode tidy|overlaps|layered|route` offers `--direction`, `--page`, `--frames`, `--ids`, `--reset-manual`, `--write` and `--check`. Layered and route support state, flowchart, freeform, architecture, uml, erd and bpmn; sequence, breadboard and pcb have specialized geometry. `lint --fix` wraps text and moves labels; `lint --metrics` reports crossings, label overlaps and overlapping segment pairs. `--quiet` suppresses warnings.

`convert` changes a compatible element type while preserving its identity, geometry and connectors, reporting dropped fields. `delete` with `reconnectTo` moves direct connectors before deletion. For frame-scoped DDL, `memberIds` governs explicit content; open frames also include fully contained unclaimed tables by position, and `frame-straddle` lint warns on crossed edges. Sequence participants draw by kind in export and on the canvas: `actor` as a stick figure, `db` as a cylinder and `service` as a rounded box.

Edit references use `name:<text>`, ids and `@ref`. `update`, `convert` and `delete` accept `where` with `page`, `type`, `from`, `to`, `parent`, `name`, and `expect`; `select` binds a `ref`. `label` updates display text. `carryMembers` controls frame, `bpmn.participant`, `bpmn.lane`, `bpmn.subProcess` and `breadboard.board` box updates. See the [CLI guide](docs/cli.md#layout-selection-and-merging) for per-kind tables and limitations.

Set `*.jsonl merge=nodetto` in `.gitattributes`, then configure each clone:

```sh
git config merge.nodetto.name "nodetto three-way merge"
git config merge.nodetto.driver "nodetto-cli merge %O %A %B --output %A"
```

Treat SVG exports as build output and regenerate after merging, for example in an executable `.git/hooks/post-merge`:

```sh
#!/bin/sh
nodetto-cli export flow.jsonl --page Flow --format svg --output flow.svg
```

## License

Nodetto is released under the [MIT License](LICENSE). The editor packages,
desktop application and command-line tool use the same license.
