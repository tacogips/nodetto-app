---
name: nodetto-erd-uml
description: Author ERD schemas and UML class, component, use-case, sequence, and state diagrams and export SQL DDL, Mermaid, or D2.
license: MIT
---

# Nodetto ERD & UML Diagrams

Use this workflow when building database schemas (ERD) or software architecture diagrams (UML).

## Page Kinds
- `erd`: Entity-relationship tables (`erd.table`), views, relations (`erd.relation`), and foreign keys (`erd.foreign-key`).
- `uml`: Class diagrams (`uml.class`), component diagrams, and use-case diagrams.
- `sequence`: Actors/services/databases (`sequence.actor`, `sequence.service`, `sequence.database`) and messages (`sequence.message`).
- `state`: States, initial/final/choice nodes, and transitions.

## Recommended Workflow
1. Check exact semantic fields with `nodetto_types` (`args: ["--json"]`) or `nodetto_help` (`args: ["edit"]`).
2. Create tables/classes/participants with explicit IDs first, then add relations/edges referencing those IDs.
3. Run `nodetto_lint` to catch dangling references, text overflow, or overlapping nodes.
4. Export downstream formats with `nodetto_export`:
   - SQL DDL for ERD pages: `args: ["schema.jsonl", "--format", "sql", "--output", "schema.sql"]`
   - SVG / PNG / PDF / Mermaid / D2: pass `--format svg|png|pdf|mermaid|d2` and `--output <path>`.
