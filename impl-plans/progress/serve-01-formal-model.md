# serve-01-formal-model implementation progress

Implementation phase complete: bracketed IPv6 authorities now validate group syntax, compression and embedded IPv4 octets. Wildcard-policy regression vectors reject `[::::]:4747` and other malformed authorities while accepting valid IPv6 forms. Independent review and dependent proof/conformance plans remain pending.

Fresh pre-edit state: `formal/Nodetto/Serve/Model.lean`, `formal/Nodetto/Serve/Vectors.lean`, `formal/Nodetto/Serve.lean`, `formal/vectors/serve.json`, and this progress file did not exist. Existing-file pre-edit hashes are in `tmp/serve-s1013/serve-01-formal-model/pre-digests.log`; source post-edit hashes are in `tmp/serve-s1013/serve-01-formal-model/post-digests.log`. Per-edit fresh reads, intent, and after snapshots are in `tmp/serve-s1013/serve-01-formal-model/edit-*.log`.

Verification on the moving shared tree (all exit 0 unless noted):

- `cd formal && mise exec -- lake build Nodetto.Serve.Model` initially exited 1 before compilation: mise attempted to install missing Rust 1.98.1 and encountered a cross-device rename. Full log: `tmp/serve-s1013/serve-01-formal-model/model-attempt.log`.
- `cd formal && MISE_AUTO_INSTALL=false mise exec -- lake build Nodetto.Serve.Model` first reached Lean and found a syntax error (exit 1; `model-retry.log`); corrected before final build.
- `cd formal && MISE_AUTO_INSTALL=false mise exec -- lake build Nodetto.Serve.Model vectors-serve` exit 0; `tmp/serve-s1013/serve-01-formal-model/build.log`.
- `cd formal && MISE_AUTO_INSTALL=false mise exec -- lake exe vectors-serve > vectors/serve.json` exit 0; stderr `tmp/serve-s1013/serve-01-formal-model/generate-final.log`.
- `cd formal && MISE_AUTO_INSTALL=false mise exec -- lake exe vectors-serve > ../tmp/serve-s1013/serve-01-formal-model/vectors-check.json && diff -u vectors/serve.json ../tmp/serve-s1013/serve-01-formal-model/vectors-check.json` exit 0; stderr `vectors-check.log`, diff `diff.log` in the evidence directory.
- Plan's Bun metadata and count check exit 0; `tmp/serve-s1013/serve-01-formal-model/counts.log`: 479 cases, counts 58/29/29/25/48/270/20 in plan order.
- Focused Unicode boundary and authorization decision assertions exit 0, 20 checks; `tmp/serve-s1013/serve-01-formal-model/boundaries.log`.
- Forbidden token scan of `formal/Nodetto/Serve/*.lean` exit 0; `tmp/serve-s1013/serve-01-formal-model/forbidden.log`.

The environment disables mise automatic installation only for Lean commands because the unrelated configured Rust toolchain is missing. Lean 4.36.0 is already installed. No cargo commands ran. Final stable-tree integration verification is owned by downstream workflow steps.

After the Host character check was tightened, final-source build, regeneration, byte comparison, counts, boundaries, and forbidden-token scans all exited 0. Their logs are `build-final.log`, `generate-final2.log`, `vectors-check-final.log`, `diff-final.log`, `counts-final.log`, `boundaries-final.log`, and `forbidden-final.log` in `tmp/serve-s1013/serve-01-formal-model/`. Final source hashes are in `post-final-digests.log`. These checks do not cover malformed IPv6 syntax.

Continuation: final-source `cd formal && MISE_AUTO_INSTALL=false mise exec -- lake build Nodetto.Serve.Model vectors-serve` exited 0 (`continuation-build.log`). `cd formal && MISE_AUTO_INSTALL=false mise exec -- lake exe vectors-serve > vectors/serve.json` exited 0 (`continuation-generate.log`); a second generation and `diff -u` exited 0 (`continuation-check.log`, `continuation-diff.log`). The assigned Bun count check exited 0 with 494 cases (`continuation-counts.log`); IPv6 wildcard authorization assertions passed 15/15 (`continuation-ipv6.log`), Unicode and decision checks passed 20/20 (`continuation-boundaries.log`), and the forbidden-token scan exited 0 (`continuation-forbidden.log`). All paths in this paragraph are under `tmp/serve-s1013/serve-01-formal-model/`. Continuation pre/post source digests are `continuation-pre-hashes.log` and `continuation-post-hashes.log`; per-edit intentions and snapshots use the `continuation-` prefix. These checks ran on the shared moving tree.
