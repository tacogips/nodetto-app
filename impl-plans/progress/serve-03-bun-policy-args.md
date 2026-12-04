# serve-03-bun-policy-args progress

Implementation complete; integrity, adversarial and integration review are downstream. The plan is aligned with the accepted serve design and has no plan dependencies. The 494 formal vectors across all seven groups are asserted without skips. Argument parsing validates workspace paths and explicit asset overrides, and browser URLs and launch specifications follow the design.

Pre-edit: all four TypeScript files and this progress file were absent; see `tmp/serve-s1014/serve-03-bun-policy-args/pre-hashes.log`. Post-edit `git hash-object` values in file order:

- `apps/cli/src/serve-policy.ts`: `548d75910b84836cbe86287ba9ef832b571f7ed5`
- `apps/cli/src/serve-policy.formal.test.ts`: `11939ee486ffd11b04efb2ee25510a143bbbd1dd`
- `apps/cli/src/serve-args.ts`: `1c6f49f847d36ae1ac16f5d44f1570975b2dfd63`
- `apps/cli/src/serve-args.test.ts`: `3645ff3847d694eae0c7753a671fb69b98f41a51`

Final-source checks (moving shared tree; 0 exit each):

- `bun test apps/cli/src/serve-policy.formal.test.ts apps/cli/src/serve-args.test.ts > tmp/serve-s1014/serve-03-bun-policy-args/test.log 2>&1`: 5 tests passed, 0 failed; 494 vectors.
- `bunx biome check apps/cli/src/serve-policy.ts apps/cli/src/serve-policy.formal.test.ts apps/cli/src/serve-args.ts apps/cli/src/serve-args.test.ts > tmp/serve-s1014/serve-03-bun-policy-args/biome.log 2>&1`.
- `bunx tsc --noEmit --strict --skipLibCheck --module esnext --moduleResolution bundler --target esnext --allowSyntheticDefaultImports --resolveJsonModule --types bun apps/cli/src/serve-policy.ts apps/cli/src/serve-policy.formal.test.ts apps/cli/src/serve-args.ts apps/cli/src/serve-args.test.ts > tmp/serve-s1014/serve-03-bun-policy-args/typecheck.log 2>&1`.

Initial test attempt exited 1 because macOS resolves `/var` to `/private/var`; corrected the fixture expectation to compare canonical paths. Complete prior log: `tmp/serve-s1014/serve-03-bun-policy-args/test-attempt.log`. Per-edit intent and formatting logs reside alongside these logs. No workspace-wide checks were run during fanout.

## Test-integrity revision: serve-03-args-flag-equals-and-separator

Implemented first-equals value parsing for all four value flags, positional-only handling after `--`, and fail-fast rejection of empty explicit asset directories. Regression tests cover embedded equals, `--token=--secret`, dash-prefixed files, extra positionals, boolean equals forms, and invalid asset overrides. The earlier source hashes and checks above describe the pre-revision source; their logs were preserved as `pre-revision-test.log`, `pre-revision-biome.log`, and `pre-revision-typecheck.log` in the evidence directory. The review correction awaits independent review.

Revision pre-edit hashes are in `tmp/serve-s1014/serve-03-bun-policy-args/revision-pre-hashes.log`. Final source `git hash-object` digests:

- `apps/cli/src/serve-policy.ts`: `548d75910b84836cbe86287ba9ef832b571f7ed5`
- `apps/cli/src/serve-policy.formal.test.ts`: `11939ee486ffd11b04efb2ee25510a143bbbd1dd`
- `apps/cli/src/serve-args.ts`: `1e6bf057fa022a5d834eadbcca28b5d27f045827`
- `apps/cli/src/serve-args.test.ts`: `d1d012faf4c8357381c5db08cb7e3ac8c1042eba`

Revision checks on the moving shared tree:

- `bun test apps/cli/src/serve-policy.formal.test.ts apps/cli/src/serve-args.test.ts > tmp/serve-s1014/serve-03-bun-policy-args/test.log 2>&1`: exit 0, 7 passed, 0 failed, 494 formal vectors.
- `bunx biome check apps/cli/src/serve-policy.ts apps/cli/src/serve-policy.formal.test.ts apps/cli/src/serve-args.ts apps/cli/src/serve-args.test.ts > tmp/serve-s1014/serve-03-bun-policy-args/biome.log 2>&1`: exit 0.
- `bunx tsc --noEmit --strict --skipLibCheck --target ES2022 --module ESNext --moduleResolution bundler --allowImportingTsExtensions --isolatedModules --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch apps/cli/src/serve-policy.ts apps/cli/src/serve-policy.formal.test.ts apps/cli/src/serve-args.ts apps/cli/src/serve-args.test.ts > tmp/serve-s1014/serve-03-bun-policy-args/typecheck.log 2>&1`: exit 0.
