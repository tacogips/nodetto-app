# freehand-02-io-jsonl — JSONL Golden Fixture, Roundtrip, and D2 Omission

- Wave: 2 | `dependsOn`: `freehand-01-ir` | Design: `design-docs/specs/design-freehand.md` (Sections 4.4-4.5, 7)
- Owned source/tests: `packages/io/src/d2/export.ts`, `packages/io/src/__fixtures__/freehand.jsonl` (new), `packages/io/src/jsonl/golden.test.ts`, `packages/io/src/jsonl/freehand-roundtrip.test.ts` (new)
- Plan file: `impl-plans/active/freehand-02-io-jsonl.md` | `artifactRoots`: `target`, `tmp/cad3d`

## Intent & non-goals

Add canonical JSONL golden fixture coverage for `freehand` pages, upgraded `draw.freehand`, and multi-stroke `draw.sketch`, verify deterministic roundtrip including `MIN_SKETCH_VIEWBOX = 1` rounding alignment (`FH-D01`) and capacity-warning reload (`FH-D07`), and omit `draw.sketch` with a warning in D2 export.
Non-goals: do not import `@nodetto/core` in `packages/io`, do not modify `packages/io/src/jsonl/serialize.ts` or `canonical.ts`, and do not change any existing golden fixture bytes.

## Changes

1. `packages/io/src/d2/export.ts` (imitate existing `draw.freehand` omission warning):
   - Handle `element.type === "draw.sketch"` alongside `draw.freehand`, omitting it with warning `"Freehand sketch boxes have no native D2 shape and were omitted."`.
2. `packages/io/src/__fixtures__/freehand.jsonl` (new; imitate `packages/io/src/__fixtures__/bpmn.jsonl` canonical formatting):
   - Minimal valid canonical JSONL document containing one `kind: "freehand"` page with:
     - one upgraded `draw.freehand` element (`brush: "highlighter"`, `smoothing`, `streamline`, explicit `opacity`),
     - one multi-stroke `draw.sketch` element (`label`, `viewBoxWidth: 320`, `viewBoxHeight: 220`, `padStyle: "ruled"`, two strokes: a pressured `pen` stroke with a `break: true` subpath and a `highlighter` stroke).
3. `packages/io/src/jsonl/golden.test.ts`:
   - Append `"freehand"` to `GOLDEN` so `draw.sketch` satisfies the exhaustive `ELEMENT_TYPES` coverage assertion.
4. `packages/io/src/jsonl/freehand-roundtrip.test.ts` (new):
   - Verify deterministic `parseDocument` -> `serializeDocument` -> `parseDocument` roundtrip on `freehand.jsonl`, `mode: "freehand"` on a dedicated non-`cad3d` page (e.g. `pcb`), `viewBoxWidth: 1.004` rounding canonically to `1` and reloading with zero errors (`FH-D01`), `viewBoxWidth: 0.004` failing validation, `draw.sketch` with `513` strokes saving via `serializeDocument` and reloading cleanly with `sketch.capacityExceeded` warning (`FH-D07`), and D2 export emitting the `draw.sketch` omission warning.

## Pitfalls

- `packages/io` MUST NEVER import `@nodetto/core`.
- Keep `freehand.jsonl` canonically formatted (`serializeDocument(parseDocument(src)) === src`) or `golden.test.ts` will fail.
- Never alter existing fixtures in `packages/io/src/__fixtures__/`.

## Tests (input -> expected)

- `golden.test.ts`: every `ELEMENT_TYPES` member including `"draw.sketch"` is present in `GOLDEN` and roundtrips byte-identically.
- `freehand-roundtrip.test.ts`:
  - `viewBoxWidth: 1.004`, `viewBoxHeight: 1` -> canonical JSONL writes `1`, reloads with `hasErrors === false`.
  - `viewBoxWidth: 0.004` -> validation error.
  - `draw.sketch` with `513` strokes -> `serializeDocument` succeeds, reload returns `hasErrors === false` with `sketch.capacityExceeded` warning.
  - `pcb` page with `mode: "freehand"` -> roundtrips `mode: "freehand"`.
  - D2 export of a page with `draw.sketch` -> omits shape and includes `"Freehand sketch boxes have no native D2 shape and were omitted."`.

## Acceptance criteria

- `freehand.jsonl` is canonical, `golden.test.ts` and `freehand-roundtrip.test.ts` pass, and all prior golden fixtures remain byte-identical.
- Zero imports from `@nodetto/core` in `packages/io`.

## Verification

- `bunx biome check packages/io/src/d2/export.ts packages/io/src/jsonl/golden.test.ts packages/io/src/jsonl/freehand-roundtrip.test.ts && bun test packages/io/src/jsonl/golden.test.ts packages/io/src/jsonl/freehand-roundtrip.test.ts`

## Progress

Pending. Record date, fresh-read `git hash-object` before/after each owned file, command, exit status, and pass/fail counts.

### 2026-11-28 implementation

Implemented the canonical freehand fixture, JSONL roundtrip boundary and overflow tests, and D2 sketch omission. Existing fixtures were not edited. Per-edit intents and hashes are in `tmp/freehand-s983/freehand-02-io-jsonl/edit-*.json`.

- `packages/io/src/d2/export.ts`: before `3f9089645ea38adeb2ec1857bd25ef6408b991c5` (existing); after `aa908e60f91421307e8f7188ac4f845bf033c5bb`.
- `packages/io/src/jsonl/golden.test.ts`: before `daa0a2a1987488b1a63955857f47fe2e2a3d121e` (existing); after `ca3fee95ce2d843061d837af22b378528db06f16`.
- `packages/io/src/__fixtures__/freehand.jsonl`: before `e69de29bb2d1d6434b8b29ae775ad8c2e48c5391` (absent); after `ef35e859098c16d63d847b8460ea0500f626b848`.
- `packages/io/src/jsonl/freehand-roundtrip.test.ts`: before `e69de29bb2d1d6434b8b29ae775ad8c2e48c5391` (absent); after `43c64b6a8024ef747776f10d1ad94dfd46ebafed`.
- Plan before append: `c3aaec7814ae420e6970e69db2f337705504213a`; after hash is recorded in `tmp/freehand-s983/freehand-02-io-jsonl/edit-9-after.json`.

Focused Biome and Bun gate passed (77 tests, 0 failures), log `tmp/freehand-s983/freehand-02-io-jsonl/verification-final.log`; scoped strict TypeScript passed, log `tmp/freehand-s983/freehand-02-io-jsonl/typecheck-final.log`. The package-wide zero-core-import criterion remains blocked: pre-existing `packages/io/src/jsonl/cad-format.test.ts:11` imports `@nodetto/core` and is outside this plan’s write paths; see `tmp/freehand-s983/freehand-02-io-jsonl/core-imports.log`. Amend ownership or assign its removal, then rerun the import check. Formal review and integration remain downstream.
