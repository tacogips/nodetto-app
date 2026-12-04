# serve-02-formal-proofs progress

Implementation is incomplete. The model, umbrella imports, and audit registration are wired. Fourteen of the 23 specification theorems compile. Nine remain: normalizeRelPath_no_traversal, normalizeRelPath_nonempty_when_required, resolveInWorkspace_file_strict, resolveAttachment_confined, authorize_loopback_requires_loopback_host, authorize_rejects_cross_origin, authorize_readonly_blocks_mutations, authorize_api_requires_token, authorize_events_requires_token. Complete these and rerun every gate before review.

Pre-edit and post-edit file digests are recorded in `tmp/serve-s1014/serve-02-formal-proofs/pre-digests.log` and `post-digests.log`. Per-edit intentions and snapshots are in that directory. The prior unsuccessful proof attempt is in `build-attempt-2.log`.

| Command | Exit | Complete log |
| --- | --- | --- |
| `cd formal && MISE_AUTO_INSTALL=false mise exec -- lake build Nodetto.Serve` | 0 | `tmp/serve-s1014/serve-02-formal-proofs/build.log` |
| `MISE_AUTO_INSTALL=false formal/scripts/audit --module Serve --theorem <all 23 plan names>` | 1 | `tmp/serve-s1014/serve-02-formal-proofs/audit-theorems.log` |
| `MISE_AUTO_INSTALL=false formal/scripts/audit --module Serve --vectors` | 0 | `tmp/serve-s1014/serve-02-formal-proofs/audit-vectors.log` |
| `MISE_AUTO_INSTALL=false formal/scripts/audit --list` | 0 | `tmp/serve-s1014/serve-02-formal-proofs/audit-list.log` |
| `bunx biome check formal/scripts/audit.ts` | 0 | `tmp/serve-s1014/serve-02-formal-proofs/biome.log` |

The theorem audit fails due to the nine missing declarations. Formal review, integration, and commit remain downstream.

## Continuation 1

Proved `normalizeRelPath_no_traversal`; 15 of 23 theorem statements now compile. The eight remaining are `normalizeRelPath_nonempty_when_required`, `resolveInWorkspace_file_strict`, `resolveAttachment_confined`, `authorize_loopback_requires_loopback_host`, `authorize_rejects_cross_origin`, `authorize_readonly_blocks_mutations`, `authorize_api_requires_token`, and `authorize_events_requires_token`. The current theorem audit still fails. The intermediate proof attempts are preserved as `continuation-before-*.lean`, `continuation-intent-*.txt`, and `continuation-build-*.log`; the resulting theorem digest is in `continuation-post-digest.log` in the evidence directory.

Final-source verification on the shared tree: `cd formal && MISE_AUTO_INSTALL=false mise exec -- lake build Nodetto.Serve` exited 0 (`continuation-final-build.log`); the exact 23-theorem audit command listed in the active plan exited 1 (`continuation-final-theorems.log`, 15/23 reported); `MISE_AUTO_INSTALL=false formal/scripts/audit --module Serve --vectors` exited 0 (`continuation-final-vectors.log`); `MISE_AUTO_INSTALL=false formal/scripts/audit --list` exited 0 (`continuation-final-list.log`); `bunx biome check formal/scripts/audit.ts` exited 0 (`continuation-final-biome.log`). All logs are under `tmp/serve-s1014/serve-02-formal-proofs/`. Completion requires the eight remaining proofs and a passing full theorem audit.

## Continuation 2

Proved `normalizeRelPath_nonempty_when_required`, `resolveInWorkspace_file_strict`, and `resolveAttachment_confined`, including a general nonempty string-split helper. The audit now reports 18/23. Five authorization theorems remain: `authorize_loopback_requires_loopback_host`, `authorize_rejects_cross_origin`, `authorize_readonly_blocks_mutations`, `authorize_api_requires_token`, and `authorize_events_requires_token`. The exact design statements and complete proof attempts are preserved in the plan evidence directory. Source digest: `continuation2-post-digest.log`.

On the shared tree, `cd formal && MISE_AUTO_INSTALL=false mise exec -- lake build Nodetto.Serve` exited 0 (`continuation2-final-build.log`); the exact 23-theorem plan audit exited 1 (`continuation2-final-theorems.log`); `MISE_AUTO_INSTALL=false formal/scripts/audit --module Serve --vectors` exited 0 (`continuation2-final-vectors.log`); `MISE_AUTO_INSTALL=false formal/scripts/audit --list` exited 0 (`continuation2-final-list.log`); `bunx biome check formal/scripts/audit.ts` exited 0 (`continuation2-final-biome.log`). Logs are under `tmp/serve-s1014/serve-02-formal-proofs/`. Completion requires the five authorization proofs and a passing theorem audit.
