# Plan: fp-docs

- Wave 7; `dependsOn`: `["fp-lean-proofs-b", "fp-cli-edit-types", "fp-cli-lint-capture"]`
- Design baseline: `design-docs/specs/design-floorplan.md` Section 8; `design-docs/specs/design-formal-verification.md` Sections 3 (B9), 6.10
- Writes: `impl-plans/active/fp-docs.md`, `docs/floorplan.md`, `docs/formal.md`, `README.md`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Document the architectural floor-plan drafting mode (`docs/floorplan.md`), all 22 proved `Nodetto.Floorplan` theorems + bridging assumption B9 (`docs/formal.md`), and the top-level feature link (`README.md`) with accurate CLI syntax (`@ref` and full IDs, never `$alias` or ID prefixes).

## Non-Goals

- Do not modify design docs under `design-docs/specs/`, source code, or tests.
- Do not use emojis anywhere in documentation.

## Target Files & Contracts

1. `docs/floorplan.md` (imitate `docs/cad3d.md` and `docs/cli.md`):
   - Cover `floorplan` page kind/mode (distinct from `architecture`, isolated from `cad3d`), metric scale metadata (`1:50` default, `1:20`..`1:500` presets, custom ratios `[1, 10_000]`), all 10 `floorplan.*` element types and integer-mm semantic fields (including optional `startJunctionWallId`/`endJunctionWallId` authored T-junction refs), room validity/area display rules, all 7 architectural lint rules, CLI workflows (`types --kind floorplan`, `edit` with `add-page` `floorplanScale`, `set-floorplan-scale`, same-batch `@trunk` ref / full ID / `null` clear, `lint`, `export --format svg`, `capture --theme light|dark`), and UI controls (Add-page Floor plan menu, multi-point drafting, Inspector, Problems panel).
2. `docs/formal.md`:
   - Add `Nodetto.Floorplan` module row, bridging assumption B9 (exact runtime domain bounds from `design-formal-verification.md` Section 3), and all 22 proved theorem names matching `formal/Nodetto/Floorplan/Theorems.lean` (`proved`, 0 open).
3. `README.md`:
   - Add architectural blueprint / floor-plan drafting mode bullet/section linking to `docs/floorplan.md`.

## Pitfalls & What Not To Do

- Never document `$alias` or ID-prefix syntax for wall junction references; use `@ref` (e.g., `ref: "trunk"` + `"@trunk"`) and full element IDs.
- Verify every one of the 22 theorem names in `docs/formal.md` matches `design-docs/specs/design-formal-verification.md` Section 6.10 verbatim.
- No emojis in any markdown file.

## Test Cases (Documentation Verification)

- `docs/floorplan.md` documents all 10 `floorplan.*` types, all 7 lint rule IDs, `set-floorplan-scale`, `@trunk` syntax, and `capture --theme dark`.
- `docs/formal.md` lists B9 and all 22 `Nodetto.Floorplan` theorem names.
- `README.md` links to `docs/floorplan.md`; `git diff --check` reports zero whitespace errors and zero emojis.

## Acceptance Criteria

- `docs/floorplan.md`, `docs/formal.md`, and `README.md` accurately document the implemented floor-plan mode, CLI workflows, and all 22 Lean 4 proofs.

## Verification

- `bun -e 'import {readFileSync} from "node:fs"; const fp=readFileSync("docs/floorplan.md","utf8"), fm=readFileSync("docs/formal.md","utf8"), rm=readFileSync("README.md","utf8"); const thms=["floorplan_page_mode","floorplan_distinct_from_architecture","floorplan_type_not_cad","cad3d_rejects_floorplan","floorplan_rejects_cad","floorplan_accepts_floorplan","mmToCanvasCenti_zero","mmToCanvasCenti_mono_mm","mmToCanvasCenti_anti_ratio","clampOpening_bounds","clampOpening_width","clampOpening_idempotent","wallCutIntervals_within_wall","wallCutIntervals_disjoint_sorted","shoelaceDoubled_translate","shoelaceDoubled_reverse","shoelaceDoubled_rect","shoelaceDoubled_lt_three","opening_out_of_bounds_iff","in_bounds_opening_unclamped","hasOpeningOverlap_sound","hasOpeningOverlap_complete"]; const missing=thms.filter(t=>!fm.includes(t)); const emoji=[fp,fm,rm].reduce((n,s)=>n+[...s.matchAll(/\p{Emoji_Presentation}/gu)].length,0); console.log({missing,emoji,hasLink:rm.includes("docs/floorplan.md"),hasScale:fp.includes("set-floorplan-scale"),hasRef:fp.includes("@trunk")}); if (missing.length || emoji || !rm.includes("docs/floorplan.md") || !fp.includes("set-floorplan-scale") || !fp.includes("@trunk")) process.exit(1);'` (must exit 0).
- `git diff --check -- docs/floorplan.md docs/formal.md README.md` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
