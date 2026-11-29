# Plan: fp-formal-conformance

- Wave 4; `dependsOn`: `["fp-lean-proofs-b", "fp-core-lint"]`
- Design baseline: `design-docs/specs/design-formal-verification.md` Sections 3 (B9), 4, 7
- Writes: `impl-plans/active/fp-formal-conformance.md`, `packages/core/src/floorplan/floorplan.formal.test.ts`
- Artifact roots: `target`, `tmp/cad3d`, `formal/.lake`

## Intent & Context

Verify the real TypeScript implementations (`@nodetto/ir` `pageAcceptsElementType` / `pageModeOf` and `packages/core/src/floorplan/` `mmToCanvasCenti`, `clampOpening`, `wallCutIntervals`, `shoelaceDoubled`, `isOpeningOutOfBounds`, `hasOpeningOverlap`) against every deterministic vector in `formal/vectors/floorplan.json`.

## Non-Goals

- Do not modify `formal/vectors/floorplan.json` or any Lean file (owned by `fp-lean-model` / `fp-lean-proofs-*`).
- Never use `any`, add a fake 3-arg `pageAccepts` wrapper, or skip vector cases.

## Target Files & Contracts

1. `packages/core/src/floorplan/floorplan.formal.test.ts` (imitate `packages/core/src/z-order.formal.test.ts` and `packages/core/src/cad/enclosure.formal.test.ts:54-62`):
   - Load `formal/vectors/floorplan.json` relative to `import.meta.url` with `readFileSync`.
   - Validate JSON structure with strict typed guards (no `any`, safe under `noUncheckedIndexedAccess`).
   - Dispatch every case by `fn` to the REAL TypeScript implementation:
     - `pageAccepts` -> `pageAcceptsElementType(in.kind, in.type)` (`packages/ir/src/page-content.ts:5`, imitating `enclosure.formal.test.ts:61`)
     - `pageModeOf` -> `pageModeOf({ kind: in.kind, mode: in.mode ?? undefined }) ?? null` (`packages/ir/src/types.ts`)
     - `mmToCanvasCenti` -> `mmToCanvasCenti(in.mm, in.ratio)` (`./scale.ts`)
     - `clampOpening` -> `clampOpening(in.wallLengthMm, { offsetMm: in.offsetMm, widthMm: in.widthMm })` (`./openings.ts`)
     - `wallCutIntervals` -> `wallCutIntervals(in.wallLengthMm, in.openings)` (`./openings.ts`)
     - `shoelaceDoubled` -> `shoelaceDoubled(in.points)` (`./room.ts`)
     - `isOpeningOutOfBounds` -> `isOpeningOutOfBounds(in.wallLengthMm, { offsetMm: in.offsetMm, widthMm: in.widthMm })` (`./lint.ts`)
     - `hasOpeningOverlap` -> `hasOpeningOverlap(in.openings)` (`./lint.ts`)
   - Assert exact deep equality with `out.ok` on every case, plus assert `cases.length >= 200` and every one of the 8 `fn` groups has `>= 20` cases.

## Pitfalls & What Not To Do

- Do not re-implement helper math inside the test file; import and call the real runtime exports only.
- Check `-0` vs `0` in `shoelaceDoubled` / `mmToCanvasCenti` (`Object.is` / normalize `0` if needed so `toEqual` matches JSON `0`).

## Test Cases

- Every case in `formal/vectors/floorplan.json` (`>= 200` total, `>= 20` per function, including B9 runtime extrema) matches the real TypeScript implementation with 0 mismatches.

## Acceptance Criteria

- `packages/core/src/floorplan/floorplan.formal.test.ts` exits 0 with 100% pass rate against `formal/vectors/floorplan.json`.

## Verification

- `bun test packages/core/src/floorplan/floorplan.formal.test.ts` (must exit 0).
- `bunx biome check packages/core/src/floorplan/floorplan.formal.test.ts` (must exit 0).

## Progress & Drift Protocol

- Read owned files fresh and log `git hash-object` before/after each edit; stop on drift.
- Update only `## Progress` below; no git commits, branches, or worktrees.

## Progress

Pending implementation.
