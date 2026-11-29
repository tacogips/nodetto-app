---
name: nodetto-cad-enclosure
description: Author 3D CAD sketches, extrusions, and enclosures on cad3d pages, check interference, and export STL/3MF/OBJ/STEP.
license: MIT
---

# Nodetto 3D CAD & Enclosures

Use this workflow when designing 3D enclosures or mechanical parts on `cad3d` pages.

## Rules
- `cad3d` pages accept only CAD elements (`cad.*`) and shared resources; never mix 2D diagram elements onto a `cad3d` page.
- Use `nodetto_cad` (see `nodetto_help` with `args: ["cad"]`) and `nodetto_edit` to build sketches, extrusions, cutouts, and PCB-mounted enclosures.
- Inspect the solid with `nodetto_capture` (`--inline`, `--view iso|top|front|right`) and check interference reports before exporting.
- Export meshes/CAD formats via `nodetto_export` (`--format stl|3mf|obj|step --output <path>`).
