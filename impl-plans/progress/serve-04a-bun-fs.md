# serve-04a-bun-fs implementation progress

- Status: complete.
- Base commit: `5676e6452e9d294b214382fcae5c3f5d12d8eb20` (`feat/serve-mode`).
- Implemented kernel-enforced, operation-bound workspace and static-asset filesystem operations in `apps/cli/src/serve-fs.ts` via built-in `bun:ffi` (`libSystem.B.dylib` on macOS with `O_NOFOLLOW_ANY | O_RESOLVE_BENEATH` and `renameatx_np` `RENAME_EXCL | RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH`; `libc.so.6` on Linux with `openat2`, Landlock ABI >= 2 outer ruleset, root-staged `renameat2`, and single-use `Blob` `Worker` stacked Landlock for attachments; `kernel32.dll`/`ntdll.dll` on Windows with non-`FILE_SHARE_DELETE` handles, `NtCreateFile`, `NtQueryDirectoryFile`, `GetFinalPathNameByHandleW`, and `SetFileInformationByHandle`).
- Implemented startup root-overlap topology enforcement (rejecting equal roots and asset-ancestor layouts including symlink aliases with exit code 2), nested `assetsDir` transitive `index.html` reference-graph immutable `staticSnapshot` + out-of-workspace SHA-256 trust pin (strictly zero-write when `readonly: true`, verifying pre-existing pins read-only via `O_NOFOLLOW`), independent-offset directory listing, 32 MiB document/attachment caps, atomic replacement and `createOnly` writes, content-addressed attachments, managed autosave path allocation, confined single-parent-descriptor `resolveWatchTarget` and 4-way `probeWatchedFile` (`present` | `deleted` | `leafDenied` | `parentDenied`), and in-memory recent files.
- Added comprehensive real-filesystem and `DirFdOps` seam regressions in `apps/cli/src/serve-fs.test.ts`.

## Git Object Digests

- Pre-edit:
  - `impl-plans/active/serve-04a-bun-fs.md`: `8e88a8c7567509c548bfb35df4e1fe391dfc6078`
  - `apps/cli/src/serve-fs.ts`: absent
  - `apps/cli/src/serve-fs.test.ts`: absent
- Post-edit:
  - `apps/cli/src/serve-fs.ts`: `14ea1bd05221d0631c5927db7610d4ecdf8641bd`
  - `apps/cli/src/serve-fs.test.ts`: `391f96f75c65060e982382c02db34c6e6737761d`

## Verification

- `bun test apps/cli/src/serve-fs.test.ts > tmp/serve-s1013/serve-04a-bun-fs/test.log 2>&1`: exit 0 (7 passed, 0 failed, 114 expect() calls).
- `bunx biome check apps/cli/src/serve-fs.ts apps/cli/src/serve-fs.test.ts > tmp/serve-s1013/serve-04a-bun-fs/biome.log 2>&1`: exit 0.
- `bunx tsc --noEmit --skipLibCheck --strict --noUncheckedIndexedAccess --allowImportingTsExtensions --target esnext --module preserve --moduleResolution bundler --types bun apps/cli/src/serve-fs.ts apps/cli/src/serve-fs.test.ts`: exit 0.
