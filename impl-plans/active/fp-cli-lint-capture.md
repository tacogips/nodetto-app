# Plan: fp-cli-lint-capture

- Wave 6; `dependsOn`: `["fp-core-commands-barrel", "fp-io-jsonl"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Section 5 (CLI lint eligibility & capture)
- Writes: `impl-plans/active/fp-cli-lint-capture.md`, `apps/cli/src/commands.ts`, `apps/cli/src/capture-artwork.ts`, `apps/cli/src/floorplan-commands.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Enable `floorplan` page eligibility before page selection in `lintCommand`, wire architectural lint reporting (`lintFloorplanPage`), and pass dark-theme `SvgTheme` tokens for `floorplan` pages during `--theme dark` PNG capture in `capture-artwork.ts`.

## Non-Goals

- Do not change `LINT_NO_PAGES_MESSAGE` (pinned by `apps/cli/src/breadboard-commands.test.ts`) or non-floorplan lint/capture behavior.
- Do not touch `apps/cli/src/edit/*` (`fp-cli-edit-types`) or `apps/cli/src/native-parity/*` (`fp-cli-native-parity`).

## Target Files & Contracts

1. `apps/cli/src/commands.ts` (`lintCommand:375-423`, imitate `"bpmn"` / `"breadboard"` / `"pcb"` eligibility):
   - BEFORE page selection (`--page` and whole-document) and BEFORE the `LINT_NO_PAGES_MESSAGE` gate, include `page.kind === "floorplan"` in both the eligible `pages` filter and `notationIds` so clean/empty floorplan-only documents are selected and exit 0.
   - In the per-page reporting branch BEFORE the `lintTextLayoutPage` fallback, dispatch `page.kind === "floorplan"` to `lintFloorplanPage(document, page.id)`, emitting standard text and `--format json` findings (exit `0` when clean or warnings-only; exit `1` when any finding has severity `"error"`).
2. `apps/cli/src/capture-artwork.ts`:
   - When `request.page.kind === "floorplan"` and `theme === "dark"`, pass dark `SvgTheme` tokens matching `apps/desktop/src/styles/base.css` (`ink: "#e6e9ea"`, `muted: "#a3adb1"`, `line: "#3a4245"`, `surface: "#1f2427"`, `accent: "#7fb3bf"`, `accentSoft: "#24393e"`) to `exportPageSvg`/`exportSelectionSvg`.
3. `apps/cli/src/floorplan-commands.test.ts`:
   - Test `lintCommand` on an empty floorplan-only doc (exit 0), whole-document and explicit `--page` invocations, warnings-only (narrow door -> exit 0), errors (self-crossing room / out-of-bounds opening / degenerate wall -> exit 1, text + `--format json`), SVG export, and light/dark capture.

## Pitfalls & What Not To Do

- Never edit `LINT_NO_PAGES_MESSAGE`; verify `apps/cli/src/breadboard-commands.test.ts` stays green.
- Ensure `floorplan` reporting runs BEFORE `lintTextLayoutPage` so floorplan pages do not fall through to text-layout linting.

## Test Cases (`apps/cli/src/floorplan-commands.test.ts`)

- Empty floorplan-only document -> `lint` exits 0 (not `LINT_NO_PAGES_MESSAGE`).
- Floorplan with narrow door (`700 mm`) only -> exits 0 with warning finding; with bowtie room or out-of-bounds opening -> exits 1 with `floorplan.room-degenerate` / `floorplan.opening-out-of-bounds` in both text and `--format json`.
- Explicit `--page <floorplanId>` on multi-page doc lints only that page.
- `capture --theme light` and `--theme dark` produce valid PNGs with distinct light/dark backgrounds (`#1f2427` dark surface).

## Acceptance Criteria

- CLI `lint` and dark-theme `capture` handle `floorplan` pages cleanly without regressing existing CLI lint tests.

## Verification

- `bun test apps/cli/src/floorplan-commands.test.ts apps/cli/src/breadboard-commands.test.ts` (must exit 0).
- `bunx biome check apps/cli/src/commands.ts apps/cli/src/capture-artwork.ts apps/cli/src/floorplan-commands.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
