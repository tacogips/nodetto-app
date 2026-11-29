---
name: nodetto-diagram-authoring
description: Create, inspect, edit, lint, and format nodetto .jsonl diagrams safely through nodetto MCP tools.
license: MIT
---

# Nodetto Diagram Authoring

Use this workflow when creating or editing `.jsonl` diagram files with nodetto MCP tools.

## Core Loop
1. Discover available element types and page kinds with `nodetto_types` (pass `args: []` or `args: ["--json"]`).
2. Inspect an existing document with `nodetto_inspect` or `nodetto_pages` before editing so you reuse real page and element IDs.
3. Apply structured edits with `nodetto_edit` using `args: ["<file.jsonl>", "--ops", "-"]` and pass the JSON operations array in the tool's `stdin` field.
   - Read `references/edit-ops.md` for common operation patterns (`add-page`, `add`, `update`, `move`, `connect`, `arrange`, `delete`).
   - Use `--dry-run` first if you want to validate operations without modifying disk.
4. Run `nodetto_lint` on the updated file to check schema, layout overlaps, text clipping, and notation rules.
5. For visual verification, load the `nodetto-visual-capture` skill and run `nodetto_capture` with `--inline`.

## Rules
- Pass each CLI flag and value as a separate item in `args` (never shell-quote into one string).
- Always provide `stdin` when using `--ops -`.
- Respect non-zero `exitCode` values; exit code 4 on `edit` means concurrent write contention—re-read and retry.
