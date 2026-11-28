# freehand-11-cli-commands — CLI types, export --theme, capture --theme, help, and CLI Unit Tests

- Wave: 5 | `dependsOn`: `freehand-04b-core-sketch`, `freehand-07-svg-export` | Design: `design-docs/specs/design-freehand.md` (Sections 5.7, 7, FH-D05)
- Owned source/tests: `apps/cli/src/types-command.ts`, `apps/cli/src/export-command.ts`, `apps/cli/src/help.ts`, `apps/cli/src/capture-artwork.ts`, `apps/cli/src/freehand-commands.test.ts` (new), `apps/cli/src/export-command.test.ts`, `apps/cli/src/capture-command.test.ts`, `apps/cli/src/edit/label-field.test.ts`
- Plan file: `impl-plans/active/freehand-11-cli-commands.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Wire `freehand` page kind and `draw.sketch` into CLI `types`, add `--theme light|dark` to CLI `export` (and document in `help.ts`), forward `canvasMode: theme` in `capture-artwork.ts`, and verify CLI unit tests across `types`, `shapes`, `draw`, `edit`, `export`, and `capture`.
Non-goals: do not build the native Rust CLI binary or write `apps/cli/src/native-parity/freehand.test.ts` or `docs/freehand.md` here (owned by Wave 6 `freehand-14-cli-parity-docs`); do not alter default export output when `--theme` is omitted.

## Changes

1. `apps/cli/src/types-command.ts` (imitate `GENERAL` and `TYPICAL`):
   - Add `"draw.sketch"` to `GENERAL`.
   - Add `freehand: ["draw.freehand", "draw.sketch", "draw.path", "shape.geo", "text.note", "edge.generic", "frame", "group", "image.raster"]` to `TYPICAL`.
   - Add `"draw.sketch"` to `TYPICAL` for every non-`cad3d` page kind (`erd`, `uml`, `flowchart`, `state`, `sequence`, `bpmn`, `breadboard`, `pcb`, `architecture`, `freeform`), and add a note on `types draw.sketch` stating it is valid on all non-`cad3d` page kinds and uses immutable default viewBox `320x220` when omitted.
2. `apps/cli/src/export-command.ts` & `apps/cli/src/help.ts` (imitate `--theme` validation in `apps/cli/src/capture-command.ts`):
   - Add `"--theme"` to `EXPORT_OPTIONS` (valid values `"light" | "dark"`, default `"light"` when omitted; exit code `2` on invalid values or when combined with non-`svg`/`png`/`pdf` formats).
   - Forward `canvasMode: theme` into `editor.exportPageSvg`, `editor.exportSelectionSvg`, and `editor.exportArtboardSvg`.
   - Document `--theme light|dark` in `apps/cli/src/help.ts`.
3. `apps/cli/src/capture-artwork.ts`:
   - Forward `canvasMode: theme` (already parsed by `capture-command.ts`) into `editor.exportArtboardSvg`, `editor.exportSelectionSvg`, and `editor.exportPageSvg`.
4. Tests:
   - `apps/cli/src/freehand-commands.test.ts` (new): test `types --kind freehand`, `types draw.sketch`, `shapes freehand`, `draw <doc> draw.sketch --label "Notes" --size 320x220`, `edit` creating a `freehand` page, switching a `pcb` page to `mode: "freehand"`, adding `draw.sketch` on non-`cad3d` pages, and rejecting `draw.sketch` on `cad3d`.
   - `apps/cli/src/export-command.test.ts`: add `export --format svg --theme light|dark` assertions, invalid `--theme` -> exit `2`, and unchanged default export (omitted `--theme`).
   - `apps/cli/src/capture-command.test.ts` & `apps/cli/src/edit/label-field.test.ts`: verify exhaustive `PAGE_KINDS` and `ELEMENT_TYPES` coverage with `freehand` and `draw.sketch`.

## Pitfalls

- Do NOT break existing `export-command.test.ts` or `capture-command.test.ts` snapshots when `--theme` is omitted (`canvasMode` defaults to `"light"`).
- Reject `--theme` with exit code `2` on invalid values (e.g. `--theme sepia`) or unsupported formats (e.g. `--format mermaid --theme dark`).

## Tests (input -> expected)

- `export --format svg --theme dark` on upgraded `draw.freehand` + `draw.sketch` -> contains `#f8fafc` and `#1f2427`; `--theme light` / omitted -> `#1d2a2e` and `#fffdf8`; `--theme invalid` -> exit `2`.
- `capture --theme dark` on `freehand` page -> dark ink/surface SVG/PNG; `capture-command.test.ts` and `label-field.test.ts` pass.
- `types --kind freehand`, `types draw.sketch`, `shapes freehand`, `draw draw.sketch`, `edit` on `cad3d` -> expected stdout / rejection.

## Acceptance criteria

- All CLI commands and tests above pass with zero Biome issues and unchanged default export output.

## Verification

- `bunx biome check apps/cli/src/types-command.ts apps/cli/src/export-command.ts apps/cli/src/help.ts apps/cli/src/capture-artwork.ts apps/cli/src/freehand-commands.test.ts apps/cli/src/export-command.test.ts apps/cli/src/capture-command.test.ts apps/cli/src/edit/label-field.test.ts && bun test apps/cli/src/freehand-commands.test.ts apps/cli/src/export-command.test.ts apps/cli/src/capture-command.test.ts apps/cli/src/edit/label-field.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.

### 2026-11-28 implementation

- Implemented CLI freehand type discovery, theme validation and SVG/PDF/capture theme forwarding; added CLI behavioral tests. Default export remains light.
- Fresh-read Git blob hashes before/after edits:
  - `apps/cli/src/types-command.ts`: `1e4f106a215c6cc145da836bde2c351e2dbbfe1f` -> `6d4064daa8d59ecc00258334041360d281cc0ec6`.
  - `apps/cli/src/export-command.ts`: `0c3daa9115e83b3e1f1a010124ce4c6afdf55229` -> `327b23931a5b3000c3c76e4165aff404361c12ef`.
  - `apps/cli/src/help.ts`: `10c1528da231ae3fc2b424311c373a5b653bb14a` -> `620e5cece8e48874f5f886534dd4df5973f59ba4`.
  - `apps/cli/src/capture-artwork.ts`: `d8005025f06ad187fce975098d3f11b7a857656f` -> `eedaeb10ea40a7d08f9f0ca48f91f03e88a0d175`.
  - `apps/cli/src/freehand-commands.test.ts`: `missing` -> `77343fe3a9cc1162e8bb8d1e3a26c9c04612f3ce`.
  - `apps/cli/src/export-command.test.ts`: `85b67d2b9c37f774d08918847bdca66e7affb85f` -> `1bb3fc78c6245f06e6fac34527d7b40cfe6c3241`.
  - `apps/cli/src/capture-command.test.ts`: `e67b9e297f6597f3f62aa0622d0842c829e442aa` -> `e78e91ffeb7cac4e461ad4d8debd65d02ef8a71d`.
- Plan before append: `ddf6c30101b9c8489104a3cbdd325b2693c07250`.
- Focused Biome and Bun gate: exit 0, 71 passed, 0 failed; `tmp/freehand-s983/freehand-11-cli-commands/gate-final.log`. Scoped repository-options TypeScript check: exit 0, `tmp/freehand-s983/freehand-11-cli-commands/typecheck-repo-options.log`. Extra strict `noUncheckedIndexedAccess` check reports two existing diagnostics in out-of-scope `apps/cli/src/raster-backend.ts:125-126`; `tmp/freehand-s983/freehand-11-cli-commands/typecheck.log`.
- Formal review and integration remain downstream.
