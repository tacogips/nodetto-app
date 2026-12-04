# serve-02-formal-proofs

- Wave 1, `dependsOn: []` (continuation from `e9e3f23`; `serve-01-formal-model` is already committed on HEAD).
- Design source: `design-docs/specs/design-formal-verification.md` (§4, §6.10, §7, §8).
- Owned `writePaths`: `formal/Nodetto/Serve/Theorems.lean`, `formal/Nodetto/Serve.lean`, `formal/Nodetto.lean`, `formal/scripts/audit.ts`, `impl-plans/progress/serve-02-formal-proofs.md`, `tmp/serve-s1013/serve-02-formal-proofs`, `target`, `tmp/cad3d`, `formal/.lake`.
- `artifactRoots`: `["target", "tmp/cad3d", "formal/.lake"]`.

## Intent & Non-Goals

Prove all 23 required theorems of `Nodetto.Serve` with zero open statements and only standard axioms (`propext`, `Classical.choice`, `Quot.sound`), wire `Nodetto.Serve` into the umbrella `formal/Nodetto.lean`, and register `Serve` in `formal/scripts/audit.ts`.
Non-goals: do not modify `formal/Nodetto/Serve/Model.lean` (unless strictly blocked — report blocker if a statement is false), do not touch `Nmesh`, `Overlap`, or any other existing Lean module or theorem statement in `design-formal-verification.md`.

## Exact File-Level Changes

1. `formal/Nodetto/Serve/Theorems.lean` (imitate `formal/Nodetto/CadEnclosure/Theorems.lean`):
   - `import Nodetto.Serve.Model` and `namespace Nodetto.Serve`.
   - Prove every one of the 23 theorem statements from `design-docs/specs/design-formal-verification.md` §6.10 (lines 1283-1381) with IDENTICAL names, binders, and conclusions:
     - Path confinement (6): `normalizeRelPath_no_traversal`, `normalizeRelPath_nonempty_when_required`, `isWithinRoot_iff_prefix`, `resolveInWorkspace_confined`, `resolveInWorkspace_file_strict`, `resolveAttachment_confined`.
     - Bind & security policy (4): `non_loopback_requires_token`, `non_loopback_never_discloses_bootstrap_token`, `port_within_u16`, `invalid_token_rejected`.
     - Request authorization (6): `authorize_rejects_missing_host`, `authorize_loopback_requires_loopback_host`, `authorize_rejects_cross_origin`, `authorize_readonly_blocks_mutations`, `authorize_api_requires_token`, `authorize_events_requires_token`.
     - Watch & self-write suppression (7): `watch_unwatched_never_emits`, `watch_other_path_never_emits`, `watch_self_write_suppressed`, `watch_external_diff_emits`, `watch_expired_emits`, `watch_replace_ignores_old`, `watch_clear_stops_events`.
2. `formal/Nodetto/Serve.lean`: import both `Nodetto.Serve.Model` and `Nodetto.Serve.Theorems`.
3. `formal/Nodetto.lean`: append `import Nodetto.Serve`.
4. `formal/scripts/audit.ts`:
   - Add `Serve: "serve"` to `modules`.
   - Add `Serve: ["normalizeRelPath", "resolveInWorkspace", "resolveAttachmentInWorkspace", "isWithinRoot", "validateServeConfig", "authorizeRequest", "onFsEvent"]` to `requiredCases`.

## Pitfalls & Invariants

- Theorem statements MUST match `design-formal-verification.md` §6.10 verbatim — `formal/scripts/audit` checks exact binder and conclusion equivalence!
- Zero forbidden tokens (`sorry`, `admit`, `axiom`, `native_decide`, `unsafe`, `partial`, `opaque`, `implemented_by`, `extern`, `skipKernelTC`, `#exit`) anywhere in `formal/Nodetto/Serve/*.lean` (including comments).
- No `maxHeartbeats` above `400000` (prefer default heartbeats); no `decide` over large finite spaces substituting for general proofs.
- Never run `lake clean`; retry up to 3 times if `formal/.lake` hits a build lock.

## Verification

- `mkdir -p tmp/serve-s1013/serve-02-formal-proofs`
- `cd formal && MISE_AUTO_INSTALL=false mise exec -- lake build Nodetto.Serve > ../tmp/serve-s1013/serve-02-formal-proofs/build.log 2>&1`
- `MISE_AUTO_INSTALL=false formal/scripts/audit --module Serve --theorem normalizeRelPath_no_traversal --theorem normalizeRelPath_nonempty_when_required --theorem isWithinRoot_iff_prefix --theorem resolveInWorkspace_confined --theorem resolveInWorkspace_file_strict --theorem resolveAttachment_confined --theorem non_loopback_requires_token --theorem non_loopback_never_discloses_bootstrap_token --theorem port_within_u16 --theorem invalid_token_rejected --theorem authorize_rejects_missing_host --theorem authorize_loopback_requires_loopback_host --theorem authorize_rejects_cross_origin --theorem authorize_readonly_blocks_mutations --theorem authorize_api_requires_token --theorem authorize_events_requires_token --theorem watch_unwatched_never_emits --theorem watch_other_path_never_emits --theorem watch_self_write_suppressed --theorem watch_external_diff_emits --theorem watch_expired_emits --theorem watch_replace_ignores_old --theorem watch_clear_stops_events > tmp/serve-s1013/serve-02-formal-proofs/audit-theorems.log 2>&1`
- `MISE_AUTO_INSTALL=false formal/scripts/audit --module Serve --vectors > tmp/serve-s1013/serve-02-formal-proofs/audit-vectors.log 2>&1`
- `MISE_AUTO_INSTALL=false formal/scripts/audit --list > tmp/serve-s1013/serve-02-formal-proofs/audit-list.log 2>&1`
- `bunx biome check formal/scripts/audit.ts > tmp/serve-s1013/serve-02-formal-proofs/biome.log 2>&1`

## Acceptance Criteria & Progress Log

- `lake build Nodetto.Serve`, theorem+axiom audit (`--module Serve --theorem <all 23 exact names>`), vector audit (`--module Serve --vectors`), `--list`, and `biome check formal/scripts/audit.ts` all exit 0 with 0 open statements in `Serve` and standard axioms only.
- Record pre/post `git hash-object` digests, command exit codes, and log paths in `impl-plans/progress/serve-02-formal-proofs.md`.
