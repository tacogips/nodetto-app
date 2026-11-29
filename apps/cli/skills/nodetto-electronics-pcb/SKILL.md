---
name: nodetto-electronics-pcb
description: Author breadboard and PCB pages, verify electrical connectivity and ratsnest parity, and export Gerber files.
license: MIT
---

# Nodetto Breadboard & PCB Design

Use this workflow for electronics pages (`breadboard` and `pcb`).

## Steps
1. Use `nodetto_breadboard` and `nodetto_pcb` (check `nodetto_help` with `args: ["breadboard"]` or `args: ["pcb"]`) alongside `nodetto_edit` for board setup, components, nets, tracks, and vias.
2. Run `nodetto_lint` to surface ERC/DRC issues (unconnected pins, shorted rails, clearance violations, missing ratsnest connections).
3. Export fabrication outputs with `nodetto_gerber` or render inspection images with `nodetto_capture --inline`.
