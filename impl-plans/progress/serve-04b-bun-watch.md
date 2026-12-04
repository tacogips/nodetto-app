# serve-04b-bun-watch implementation progress

- Issue: feat/serve-mode@5d09518; workflow: issue-resolution, implementation step.
- The assigned dependency list is empty; design and plan were checked for alignment.
- Implemented injected confined-probe polling, parent/leaf denial scopes, deletion and digest transitions, per-client self-write suppression, SSE fan-out, and disconnect/close cleanup. The filesystem adapter and server wiring belong to dependent plans.
- Added deterministic probe tests and a real-filesystem transient parent swap fixture. The fixture tests the manager's injected-callback contract; kernel confinement is owned by the filesystem plan.
- Pre-edit git object hashes: `apps/cli/src/serve-watch.ts`, `apps/cli/src/serve-watch.test.ts`, and this progress file did not exist. Plan `impl-plans/active/serve-04b-bun-watch.md`: `13342b614219d4f99c77ff2061cd4de05bb14745`; policy `apps/cli/src/serve-policy.ts`: `548d75910b84836cbe86287ba9ef832b571f7ed5`.
- Post-edit git object hashes: `apps/cli/src/serve-watch.ts`: `805e9555af47c257b54f817c841bb4a232c38a8c`; `apps/cli/src/serve-watch.test.ts`: `d70dfb048576ff9bb74f68b402a69295b66c2009`. The plan remains unchanged.
- `bun test apps/cli/src/serve-watch.test.ts > tmp/serve-s1015/serve-04b-bun-watch/test.log 2>&1`: exit 0, 8 passed, 0 failed.
- `bunx biome check apps/cli/src/serve-watch.ts apps/cli/src/serve-watch.test.ts > tmp/serve-s1015/serve-04b-bun-watch/biome.log 2>&1`: exit 0.
- `bunx tsc --noEmit --skipLibCheck --strict --target esnext --module preserve --moduleResolution bundler --types bun apps/cli/src/serve-watch.ts apps/cli/src/serve-watch.test.ts > tmp/serve-s1015/serve-04b-bun-watch/typecheck.log 2>&1`: exit 0. Workspace-wide typecheck is reserved for integration.
- Earlier Biome check found four declaration-style errors; corrected and reran successfully. Results reflect the moving shared working tree; final integration must reverify. Formal review and integration remain downstream.

## Test-integrity revision

- `serve-04b-test-leaf-denied-teardown`: revived the denied leaf and asserted only the sibling remains probed and receives a change before parent teardown, for both denial variants.
- `serve-04b-test-timer-cleanup`: deterministic interval spies verify keepalive firing, one shared poll, cancellation on `clearWatch` and zero live intervals on detach before `close`; mocks are restored in `finally`.
- Revision pre-edit object hashes: source `805e9555af47c257b54f817c841bb4a232c38a8c`; test `d70dfb048576ff9bb74f68b402a69295b66c2009`. Revision post-edit hashes: source `805e9555af47c257b54f817c841bb4a232c38a8c`; test `0301fb9e440ca1262e39e1b6b35763725c88adc8`.
- Final `bun test apps/cli/src/serve-watch.test.ts > tmp/serve-s1015/serve-04b-bun-watch/test.log 2>&1`: exit 0, 9 passed, 0 failed.
- Final `bunx biome check apps/cli/src/serve-watch.ts apps/cli/src/serve-watch.test.ts > tmp/serve-s1015/serve-04b-bun-watch/biome.log 2>&1`: exit 0.
- Final `bunx tsc --noEmit --skipLibCheck --strict --target esnext --module preserve --moduleResolution bundler --types bun apps/cli/src/serve-watch.ts apps/cli/src/serve-watch.test.ts > tmp/serve-s1015/serve-04b-bun-watch/typecheck.log 2>&1`: exit 0.
- Superseded TypeScript failures are preserved in `tmp/serve-s1015/serve-04b-bun-watch/typecheck-review-attempt1.log` and `tmp/serve-s1015/serve-04b-bun-watch/typecheck-review-attempt2.log`; the superseded formatting failure is in `tmp/serve-s1015/serve-04b-bun-watch/biome-review-attempt2.log`. They were resolved by typing and formatting the timer mock. Independent review remains pending.
