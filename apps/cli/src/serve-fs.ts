import { dlopen, FFIType, ptr, read, CString } from "bun:ffi";
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  isStrictDescendant,
  isWithinRoot,
  normalizeAttachmentPath,
  normalizeRelPath,
} from "./serve-policy";

export const MAX_DOCUMENT_BYTES = 32 * 1024 * 1024;
export const MAX_CONTROL_BODY_BYTES = 64 * 1024;
const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;
const MAX_SNAPSHOT_FILES = 1024;
const MAX_RECENT_ENTRIES = 10;

const ALLOWED_ATTACHMENT_EXTENSIONS = new Set([
  "png",
  "jpeg",
  "jpg",
  "webp",
  "gif",
  "html",
  "css",
  "woff",
  "woff2",
  "ttf",
]);

const SNAPSHOT_ALLOWED_EXTENSIONS = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".ico",
  ".wasm",
  ".woff",
  ".woff2",
  ".ttf",
  ".map",
]);

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".json": "application/json; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json; charset=utf-8",
};

export function mimeTypeForPath(relPath: string): string {
  const dot = relPath.lastIndexOf(".");
  if (dot < 0) return "application/octet-stream";
  const ext = relPath.slice(dot).toLowerCase();
  return MIME_TYPES[ext] ?? "application/octet-stream";
}

export class ServeFsError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 413;
  readonly exitCode: number | undefined;
  constructor(
    status: 400 | 403 | 404 | 409 | 413,
    message: string,
    exitCode?: number,
  ) {
    super(message);
    this.name = "ServeFsError";
    this.status = status;
    this.exitCode = exitCode;
  }
}

export type DirIdentity =
  | {
      readonly kind: "unix";
      readonly dev: bigint;
      readonly ino: bigint;
    }
  | {
      readonly kind: "windows";
      readonly volumeSerial: number;
      readonly fileIndexHigh: number;
      readonly fileIndexLow: number;
      readonly finalPath: string;
    };

export type WorkspaceEntry = {
  readonly name: string;
  readonly path: string;
  readonly kind: "dir" | "file";
  readonly size?: number;
  readonly modifiedMs?: number;
};

export type RecentEntry = {
  readonly path: string;
  readonly openedAtMs: number;
};

export type WatchReadProbe =
  | { readonly kind: "present"; readonly bytes: Uint8Array }
  | { readonly kind: "deleted" }
  | { readonly kind: "leafDenied" }
  | { readonly kind: "parentDenied" };

export type VerifiedWatchTarget = {
  readonly relPath: string;
  readonly parentRel: string;
  readonly dirId: DirIdentity;
  readonly initialProbe:
    | { readonly kind: "present"; readonly bytes: Uint8Array }
    | { readonly kind: "deleted" };
};

export type RawDirEntry = {
  readonly name: string;
  readonly kind: "dir" | "file";
  readonly size?: number;
  readonly modifiedMs?: number;
  readonly dirId?: DirIdentity;
};

export type DirFdHandle = number | bigint;

export type DirFdHooks = {
  readonly beforeWriteCommit?: (relPath: string) => void;
  readonly beforeAttachmentCommit?: (docDir: string, leafName: string) => void;
  readonly beforeWatchLeafOpen?: (parentRel: string, leafName: string) => void;
};

export interface DirFdOps {
  openRootDir(absPath: string): DirFdHandle;
  closeHandle(handle: DirFdHandle): void;
  getDirIdentity(handle: DirFdHandle): DirIdentity;
  openConfinedFileRead(
    root: DirFdHandle,
    relPath: string,
    maxBytes?: number,
  ):
    | { readonly kind: "ok"; readonly bytes: Uint8Array }
    | { readonly kind: "notFound" }
    | { readonly kind: "tooLarge" }
    | { readonly kind: "denied" };
  openConfinedDir(
    root: DirFdHandle,
    relDir: string,
  ):
    | {
        readonly kind: "ok";
        readonly handle: DirFdHandle;
        readonly dirId: DirIdentity;
      }
    | { readonly kind: "notFound" }
    | { readonly kind: "denied" };
  listDirEntries(
    root: DirFdHandle,
    relDir: string,
    excludedIdentity: DirIdentity | null,
  ):
    | { readonly kind: "ok"; readonly entries: readonly RawDirEntry[] }
    | { readonly kind: "notFound" }
    | { readonly kind: "denied" };
  probeLeafInParent(
    parentHandle: DirFdHandle,
    parentRel: string,
    leafName: string,
  ):
    | { readonly kind: "present"; readonly bytes: Uint8Array }
    | { readonly kind: "deleted" }
    | { readonly kind: "leafDenied" };
  writeFileAtomic(
    root: DirFdHandle,
    relPath: string,
    bytes: Uint8Array,
    options: {
      readonly createOnly: boolean;
      readonly nestedAssetsPrefix: readonly string[] | null;
      readonly assetsIdentity: DirIdentity | null;
    },
  ): Promise<"ok" | "exists" | "denied">;
  storeAttachmentAtomic(
    root: DirFdHandle,
    docDir: string,
    leafName: string,
    bytes: Uint8Array,
    options: {
      readonly nestedAssetsPrefix: readonly string[] | null;
      readonly assetsIdentity: DirIdentity | null;
    },
  ): Promise<
    | { readonly kind: "ok" }
    | { readonly kind: "exists"; readonly existingBytes: Uint8Array }
    | { readonly kind: "denied" }
  >;
  existsAtRoot(root: DirFdHandle, leafName: string): boolean;
  activateProcessSandbox(
    root: DirFdHandle,
    assets: DirFdHandle | null,
    readonly: boolean,
  ): void;
}

export interface ServeWorkspaceFs {
  readonly workspaceRoot: string;
  readonly assetsDir: string;
  readonly initialFile: string | null;
  readonly readonly: boolean;
  readonly nestedAssetsRelPrefix: readonly string[] | null;
  activateProcessSandbox(): void;
  readStaticAsset(assetRel: string): {
    readonly bytes: Uint8Array;
    readonly contentType: string;
  };
  listDirectory(relDir: string): WorkspaceEntry[];
  readDocumentBytes(relPath: string): Uint8Array;
  readDocumentText(relPath: string): string;
  writeDocument(
    relPath: string,
    text: string,
    options?: { readonly createOnly?: boolean },
  ): Promise<void>;
  allocateAutosavePath(name?: string | null): string;
  readAttachment(documentPath: string, relative: string): Uint8Array;
  storeAttachment(
    documentPath: string,
    extension: string,
    bytes: Uint8Array,
  ): Promise<string>;
  resolveWatchTarget(relPath: string): VerifiedWatchTarget;
  probeWatchedFile(
    relPath: string,
    expectedParentDirId: DirIdentity,
  ): WatchReadProbe;
  listRecent(): RecentEntry[];
  addRecent(relPath: string): RecentEntry[];
  removeRecent(relPath: string): RecentEntry[];
  close(): void;
}

export interface CreateServeWorkspaceFsOptions {
  readonly workspaceRoot: string;
  readonly assetsDir: string;
  readonly initialFile: string | null;
  readonly readonly?: boolean;
  readonly trustDir?: string;
  readonly ops?: DirFdOps;
}

// ---------------------------------------------------------------------------
// Helpers shared across backends
// ---------------------------------------------------------------------------

function cstr(s: string): Buffer {
  return Buffer.from(`${s}\0`, "utf8");
}

function sameDirIdentity(
  a: DirIdentity | null,
  b: DirIdentity | null,
): boolean {
  if (a === null || b === null) return false;
  return isDeepStrictEqual(a, b);
}

function readAllFromFd(
  fd: number,
  maxBytes: number,
):
  | { readonly kind: "ok"; readonly bytes: Uint8Array }
  | { readonly kind: "tooLarge" }
  | { readonly kind: "denied" } {
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return { kind: "denied" };
    if (stat.size > maxBytes) return { kind: "tooLarge" };
    const chunks: Buffer[] = [];
    let total = 0;
    const buf = Buffer.allocUnsafe(65536);
    while (true) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) return { kind: "tooLarge" };
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return {
      kind: "ok",
      bytes: new Uint8Array(Buffer.concat(chunks, total)),
    };
  } catch {
    return { kind: "denied" };
  }
}

function writeAllToFd(fd: number, bytes: Uint8Array): void {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const written = writeSync(fd, bytes, offset, bytes.byteLength - offset);
    if (written <= 0) throw new Error("short write");
    offset += written;
  }
}

function randomTempName(prefix: string): string {
  return `${prefix}${randomBytes(12).toString("hex")}`;
}

function splitPathToSegments(absPath: string): string[] {
  const normalized = path.resolve(absPath);
  const parsed = path.parse(normalized);
  const rest = normalized.slice(parsed.root.length);
  const parts = rest.split(path.sep).filter(Boolean);
  if (process.platform === "win32") {
    return [
      parsed.root.toLowerCase(),
      ...parts.map((part) => part.toLowerCase()),
    ];
  }
  return [parsed.root, ...parts];
}

function isSameOrDescendantPath(parentAbs: string, childAbs: string): boolean {
  const parentSegs = splitPathToSegments(parentAbs);
  const childSegs = splitPathToSegments(childAbs);
  return isWithinRoot(parentSegs, childSegs);
}

function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// macOS (XNU) backend via bun:ffi libSystem.B.dylib
// ---------------------------------------------------------------------------

const MAC_O_RDONLY = 0x0;
const MAC_O_WRONLY = 0x1;
const MAC_O_NONBLOCK = 0x4;
const MAC_O_CREAT = 0x200;
const MAC_O_EXCL = 0x800;
const MAC_O_DIRECTORY = 0x100000;
const MAC_O_CLOEXEC = 0x1000000;
const MAC_O_RESOLVE_BENEATH = 0x1000;
const MAC_O_NOFOLLOW_ANY = 0x20000000;
const MAC_AT_REMOVEDIR = 0x80;
const MAC_AT_SYMLINK_NOFOLLOW_ANY = 0x800;
const MAC_AT_RESOLVE_BENEATH = 0x2000;
const MAC_RENAME_EXCL = 0x4;
const MAC_RENAME_NOFOLLOW_ANY = 0x10;
const MAC_RENAME_RESOLVE_BENEATH = 0x20;
const MAC_ENOENT = 2;
const MAC_EEXIST = 17;
const MAC_DIRENT_NAME_OFFSET = 21;

type MacLib = ReturnType<typeof openMacLib>;

let cachedMacLib: MacLib | null = null;

function openMacLib() {
  const readdirSym = process.arch === "x64" ? "readdir$INODE64" : "readdir";
  return dlopen("libSystem.B.dylib", {
    open: {
      args: [FFIType.ptr, FFIType.i32],
      returns: FFIType.i32,
    },
    openat: {
      args: [FFIType.i32, FFIType.ptr, FFIType.i32],
      returns: FFIType.i32,
    },
    mkdirat: {
      args: [FFIType.i32, FFIType.ptr, FFIType.u32],
      returns: FFIType.i32,
    },
    renameatx_np: {
      args: [FFIType.i32, FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32],
      returns: FFIType.i32,
    },
    unlinkat: {
      args: [FFIType.i32, FFIType.ptr, FFIType.i32],
      returns: FFIType.i32,
    },
    fdopendir: {
      args: [FFIType.i32],
      returns: FFIType.ptr,
    },
    readdir: {
      args: [FFIType.ptr],
      returns: FFIType.ptr,
      ...(readdirSym !== "readdir" ? { symbol: readdirSym } : {}),
    },
    closedir: {
      args: [FFIType.ptr],
      returns: FFIType.i32,
    },
    __error: {
      args: [],
      returns: FFIType.ptr,
    },
  });
}

function getMacLib(): MacLib {
  if (!cachedMacLib) cachedMacLib = openMacLib();
  return cachedMacLib;
}

function macErrno(lib: MacLib): number {
  const errPtr = lib.symbols.__error();
  if (!errPtr) return 0;
  return read.i32(errPtr, 0);
}

function createMacDirFdOps(hooks: DirFdHooks = {}): DirFdOps {
  const lib = getMacLib();
  const confinedOpenFlags =
    MAC_O_NOFOLLOW_ANY | MAC_O_RESOLVE_BENEATH | MAC_O_CLOEXEC;

  const getIdentity = (fd: number): DirIdentity => {
    const st = fstatSync(fd, { bigint: true });
    return { kind: "unix", dev: st.dev, ino: st.ino };
  };

  const openConfinedDir = (
    root: DirFdHandle,
    relDir: string,
  ):
    | {
        readonly kind: "ok";
        readonly handle: DirFdHandle;
        readonly dirId: DirIdentity;
      }
    | { readonly kind: "notFound" }
    | { readonly kind: "denied" } => {
    const target = relDir === "" ? "." : relDir;
    const buf = cstr(target);
    const fd = lib.symbols.openat(
      Number(root),
      ptr(buf),
      MAC_O_RDONLY | MAC_O_DIRECTORY | confinedOpenFlags,
    );
    if (fd < 0) {
      return macErrno(lib) === MAC_ENOENT
        ? { kind: "notFound" }
        : { kind: "denied" };
    }
    try {
      const dirId = getIdentity(fd);
      return { kind: "ok", handle: fd, dirId };
    } catch {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
      return { kind: "denied" };
    }
  };

  const openConfinedFileRead = (
    root: DirFdHandle,
    relPath: string,
    maxBytes = MAX_DOCUMENT_BYTES,
  ):
    | { readonly kind: "ok"; readonly bytes: Uint8Array }
    | { readonly kind: "notFound" }
    | { readonly kind: "tooLarge" }
    | { readonly kind: "denied" } => {
    const buf = cstr(relPath);
    const fd = lib.symbols.openat(
      Number(root),
      ptr(buf),
      MAC_O_RDONLY | MAC_O_NONBLOCK | confinedOpenFlags,
    );
    if (fd < 0) {
      return macErrno(lib) === MAC_ENOENT
        ? { kind: "notFound" }
        : { kind: "denied" };
    }
    try {
      return readAllFromFd(fd, maxBytes);
    } finally {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
    }
  };

  const ensureConfinedDirPrefixes = (
    rootFd: number,
    segments: readonly string[],
    nestedAssetsPrefix: readonly string[] | null,
    assetsIdentity: DirIdentity | null,
  ): boolean => {
    for (let i = 1; i <= segments.length; i++) {
      const prefixSegs = segments.slice(0, i);
      if (
        nestedAssetsPrefix !== null &&
        isWithinRoot(nestedAssetsPrefix, prefixSegs)
      ) {
        return false;
      }
      const prefix = prefixSegs.join("/");
      const check = openConfinedDir(rootFd, prefix);
      if (check.kind === "ok") {
        const sameAssets = sameDirIdentity(check.dirId, assetsIdentity);
        closeSync(Number(check.handle));
        if (sameAssets) return false;
        continue;
      }
      if (check.kind !== "notFound") return false;
      const tmpDir = randomTempName(".nodetto-dir-");
      const tmpBuf = cstr(tmpDir);
      if (lib.symbols.mkdirat(rootFd, ptr(tmpBuf), 0o755) < 0) {
        return false;
      }
      const prefixBuf = cstr(prefix);
      const rc = lib.symbols.renameatx_np(
        rootFd,
        ptr(tmpBuf),
        rootFd,
        ptr(prefixBuf),
        MAC_RENAME_EXCL | MAC_RENAME_NOFOLLOW_ANY | MAC_RENAME_RESOLVE_BENEATH,
      );
      if (rc < 0) {
        const err = macErrno(lib);
        lib.symbols.unlinkat(rootFd, ptr(tmpBuf), MAC_AT_REMOVEDIR);
        if (err !== MAC_EEXIST) return false;
      }
      const verified = openConfinedDir(rootFd, prefix);
      if (verified.kind !== "ok") return false;
      const sameAssets = sameDirIdentity(verified.dirId, assetsIdentity);
      closeSync(Number(verified.handle));
      if (sameAssets) return false;
    }
    return true;
  };

  const stageTempFileInRoot = (
    rootFd: number,
    bytes: Uint8Array,
  ): string | null => {
    const tmpName = randomTempName(".nodetto-tmp-");
    const tmpBuf = cstr(tmpName);
    const tmpFd = lib.symbols.openat(
      rootFd,
      ptr(tmpBuf),
      MAC_O_WRONLY | MAC_O_CREAT | MAC_O_EXCL | confinedOpenFlags,
    );
    if (tmpFd < 0) return null;
    let closed = false;
    const closeOnce = () => {
      if (closed) return;
      closed = true;
      try {
        closeSync(tmpFd);
      } catch {
        // ignore
      }
    };
    try {
      fchmodSync(tmpFd, 0o644);
      writeAllToFd(tmpFd, bytes);
      fsyncSync(tmpFd);
      return tmpName;
    } catch {
      closeOnce();
      lib.symbols.unlinkat(
        rootFd,
        ptr(tmpBuf),
        MAC_AT_SYMLINK_NOFOLLOW_ANY | MAC_AT_RESOLVE_BENEATH,
      );
      return null;
    } finally {
      closeOnce();
    }
  };

  const unlinkTempInRoot = (rootFd: number, tmpName: string): void => {
    const tmpBuf = cstr(tmpName);
    lib.symbols.unlinkat(
      rootFd,
      ptr(tmpBuf),
      MAC_AT_SYMLINK_NOFOLLOW_ANY | MAC_AT_RESOLVE_BENEATH,
    );
  };

  const fsyncConfinedDir = (rootFd: number, relDir: string): void => {
    const opened = openConfinedDir(rootFd, relDir);
    if (opened.kind === "ok") {
      try {
        fsyncSync(Number(opened.handle));
      } catch {
        // some filesystems do not support directory fsync
      } finally {
        closeSync(Number(opened.handle));
      }
    }
  };

  return {
    openRootDir(absPath: string): DirFdHandle {
      const buf = cstr(absPath);
      const fd = lib.symbols.open(
        ptr(buf),
        MAC_O_RDONLY | MAC_O_DIRECTORY | MAC_O_CLOEXEC,
      );
      if (fd < 0) {
        throw new ServeFsError(
          403,
          `Cannot open directory ${absPath} (errno ${macErrno(lib)})`,
          2,
        );
      }
      return fd;
    },
    closeHandle(handle: DirFdHandle): void {
      try {
        closeSync(Number(handle));
      } catch {
        // ignore
      }
    },
    getDirIdentity(handle: DirFdHandle): DirIdentity {
      return getIdentity(Number(handle));
    },
    openConfinedFileRead,
    openConfinedDir,
    listDirEntries(root, relDir, excludedIdentity) {
      const opened = openConfinedDir(root, relDir);
      if (opened.kind !== "ok") return opened;
      if (sameDirIdentity(opened.dirId, excludedIdentity)) {
        closeSync(Number(opened.handle));
        return { kind: "denied" };
      }
      const dirPtr = lib.symbols.fdopendir(Number(opened.handle));
      if (!dirPtr) {
        closeSync(Number(opened.handle));
        return { kind: "denied" };
      }
      const names: string[] = [];
      try {
        while (true) {
          const ent = lib.symbols.readdir(dirPtr);
          if (!ent) break;
          const name = new CString(ent, MAC_DIRENT_NAME_OFFSET).toString();
          if (!name || name.startsWith(".")) continue;
          names.push(name);
        }
      } finally {
        lib.symbols.closedir(dirPtr);
      }
      const entries: RawDirEntry[] = [];
      for (const name of names) {
        const entryRel = relDir ? `${relDir}/${name}` : name;
        const buf = cstr(entryRel);
        const fd = lib.symbols.openat(
          Number(root),
          ptr(buf),
          MAC_O_RDONLY | MAC_O_NONBLOCK | confinedOpenFlags,
        );
        if (fd < 0) continue;
        try {
          const st = fstatSync(fd, { bigint: true });
          if (st.isDirectory()) {
            const dirId: DirIdentity = {
              kind: "unix",
              dev: st.dev,
              ino: st.ino,
            };
            if (sameDirIdentity(dirId, excludedIdentity)) continue;
            entries.push({ name, kind: "dir", dirId });
          } else if (st.isFile()) {
            entries.push({
              name,
              kind: "file",
              size: Number(st.size),
              modifiedMs: Math.round(Number(st.mtimeMs)),
            });
          }
        } catch {
          // skip inaccessible/disappeared entries
        } finally {
          try {
            closeSync(fd);
          } catch {
            // ignore
          }
        }
      }
      return { kind: "ok", entries };
    },
    probeLeafInParent(parentHandle, parentRel, leafName) {
      hooks.beforeWatchLeafOpen?.(parentRel, leafName);
      const buf = cstr(leafName);
      const fd = lib.symbols.openat(
        Number(parentHandle),
        ptr(buf),
        MAC_O_RDONLY | MAC_O_NONBLOCK | confinedOpenFlags,
      );
      if (fd < 0) {
        return macErrno(lib) === MAC_ENOENT
          ? { kind: "deleted" }
          : { kind: "leafDenied" };
      }
      try {
        const readRes = readAllFromFd(fd, MAX_DOCUMENT_BYTES);
        if (readRes.kind === "ok") {
          return { kind: "present", bytes: readRes.bytes };
        }
        return { kind: "leafDenied" };
      } finally {
        try {
          closeSync(fd);
        } catch {
          // ignore
        }
      }
    },
    async writeFileAtomic(root, relPath, bytes, options) {
      const rootFd = Number(root);
      const segments = relPath.split("/");
      const parentSegs = segments.slice(0, -1);
      if (
        parentSegs.length > 0 &&
        !ensureConfinedDirPrefixes(
          rootFd,
          parentSegs,
          options.nestedAssetsPrefix,
          options.assetsIdentity,
        )
      ) {
        return "denied";
      }
      const tmpName = stageTempFileInRoot(rootFd, bytes);
      if (!tmpName) return "denied";

      if (!options.createOnly) {
        const dstBuf = cstr(relPath);
        const existingFd = lib.symbols.openat(
          rootFd,
          ptr(dstBuf),
          MAC_O_RDONLY | MAC_O_NONBLOCK | confinedOpenFlags,
        );
        if (existingFd >= 0) {
          let isRegular = false;
          try {
            isRegular = fstatSync(existingFd).isFile();
          } finally {
            closeSync(existingFd);
          }
          if (!isRegular) {
            unlinkTempInRoot(rootFd, tmpName);
            return "denied";
          }
        } else if (macErrno(lib) !== MAC_ENOENT) {
          unlinkTempInRoot(rootFd, tmpName);
          return "denied";
        }
      }

      hooks.beforeWriteCommit?.(relPath);

      const tmpBuf = cstr(tmpName);
      const dstBuf = cstr(relPath);
      const renameFlags =
        (options.createOnly ? MAC_RENAME_EXCL : 0) |
        MAC_RENAME_NOFOLLOW_ANY |
        MAC_RENAME_RESOLVE_BENEATH;
      const rc = lib.symbols.renameatx_np(
        rootFd,
        ptr(tmpBuf),
        rootFd,
        ptr(dstBuf),
        renameFlags,
      );
      if (rc < 0) {
        const err = macErrno(lib);
        unlinkTempInRoot(rootFd, tmpName);
        if (options.createOnly && err === MAC_EEXIST) return "exists";
        return "denied";
      }
      fsyncConfinedDir(rootFd, parentSegs.join("/"));
      return "ok";
    },
    async storeAttachmentAtomic(root, docDir, leafName, bytes, options) {
      const rootFd = Number(root);
      const dirSegs = docDir
        ? [...docDir.split("/"), "artifacts"]
        : ["artifacts"];
      if (
        !ensureConfinedDirPrefixes(
          rootFd,
          dirSegs,
          options.nestedAssetsPrefix,
          options.assetsIdentity,
        )
      ) {
        return { kind: "denied" };
      }
      const tmpName = stageTempFileInRoot(rootFd, bytes);
      if (!tmpName) return { kind: "denied" };

      hooks.beforeAttachmentCommit?.(docDir, leafName);

      const destRel = `${dirSegs.join("/")}/${leafName}`;
      const tmpBuf = cstr(tmpName);
      const dstBuf = cstr(destRel);
      const rc = lib.symbols.renameatx_np(
        rootFd,
        ptr(tmpBuf),
        rootFd,
        ptr(dstBuf),
        MAC_RENAME_EXCL | MAC_RENAME_NOFOLLOW_ANY | MAC_RENAME_RESOLVE_BENEATH,
      );
      if (rc < 0) {
        const err = macErrno(lib);
        unlinkTempInRoot(rootFd, tmpName);
        if (err === MAC_EEXIST) {
          const existing = openConfinedFileRead(rootFd, destRel);
          if (existing.kind === "ok") {
            return { kind: "exists", existingBytes: existing.bytes };
          }
          return { kind: "denied" };
        }
        return { kind: "denied" };
      }
      fsyncConfinedDir(rootFd, dirSegs.join("/"));
      return { kind: "ok" };
    },
    existsAtRoot(root, leafName) {
      const buf = cstr(leafName);
      const fd = lib.symbols.openat(
        Number(root),
        ptr(buf),
        MAC_O_RDONLY | MAC_O_NONBLOCK | confinedOpenFlags,
      );
      if (fd >= 0) {
        closeSync(fd);
        return true;
      }
      return macErrno(lib) !== MAC_ENOENT;
    },
    activateProcessSandbox() {
      // No-op on macOS (XNU kernel enforces *_NOFOLLOW_ANY | *_RESOLVE_BENEATH per syscall).
    },
  };
}

// ---------------------------------------------------------------------------
// Linux backend via bun:ffi libc.so.6 (openat2 + Landlock ABI >= 2 + Worker)
// ---------------------------------------------------------------------------

const LINUX_O_RDONLY = 0x0;
const LINUX_O_WRONLY = 0x1;
const LINUX_O_CREAT = 0x40;
const LINUX_O_EXCL = 0x80;
const LINUX_O_NONBLOCK = 0x800;
const LINUX_O_DIRECTORY = 0x10000;
const LINUX_O_CLOEXEC = 0x80000;
const LINUX_RESOLVE_NO_SYMLINKS = 0x04n;
const LINUX_RESOLVE_BENEATH = 0x08n;
const LINUX_RENAME_NOREPLACE = 1;
const LINUX_ENOENT = 2;
const LINUX_EEXIST = 17;
const LINUX_EINVAL = 22;
const LINUX_ENOSYS = 38;
const LINUX_DIRENT_NAME_OFFSET = 19;

const SYS_OPENAT2 = 437;
const SYS_LANDLOCK_CREATE_RULESET = 444;
const SYS_LANDLOCK_ADD_RULE = 445;
const SYS_LANDLOCK_RESTRICT_SELF = 446;
const PR_SET_NO_NEW_PRIVS = 38;
const LANDLOCK_CREATE_RULESET_VERSION = 1;
const LANDLOCK_RULE_PATH_BENEATH = 1;

const LL_WRITE_FILE = 1n << 1n;
const LL_READ_FILE = 1n << 2n;
const LL_READ_DIR = 1n << 3n;
const LL_REMOVE_FILE = 1n << 5n;
const LL_MAKE_REG = 1n << 7n;
const LL_MAKE_DIR = 1n << 8n;
const LL_REFER = 1n << 13n;
const LL_TRUNCATE = 1n << 14n;

type LinuxLib = ReturnType<typeof openLinuxLib>;
let cachedLinuxLib: LinuxLib | null = null;

function openLinuxLib() {
  return dlopen("libc.so.6", {
    open: {
      args: [FFIType.ptr, FFIType.i32],
      returns: FFIType.i32,
    },
    mkdirat: {
      args: [FFIType.i32, FFIType.ptr, FFIType.u32],
      returns: FFIType.i32,
    },
    renameat2: {
      args: [FFIType.i32, FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32],
      returns: FFIType.i32,
    },
    linkat: {
      args: [FFIType.i32, FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.i32],
      returns: FFIType.i32,
    },
    unlinkat: {
      args: [FFIType.i32, FFIType.ptr, FFIType.i32],
      returns: FFIType.i32,
    },
    fdopendir: {
      args: [FFIType.i32],
      returns: FFIType.ptr,
    },
    readdir: {
      args: [FFIType.ptr],
      returns: FFIType.ptr,
    },
    closedir: {
      args: [FFIType.ptr],
      returns: FFIType.i32,
    },
    prctl: {
      args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64],
      returns: FFIType.i32,
    },
    syscall: {
      args: [FFIType.i64, FFIType.i64, FFIType.i64, FFIType.i64, FFIType.i64],
      returns: FFIType.i64,
    },
    __errno_location: {
      args: [],
      returns: FFIType.ptr,
    },
  });
}

function getLinuxLib(): LinuxLib {
  if (!cachedLinuxLib) cachedLinuxLib = openLinuxLib();
  return cachedLinuxLib;
}

function linuxErrno(lib: LinuxLib): number {
  const p = lib.symbols.__errno_location();
  return p ? read.i32(p, 0) : 0;
}

function linuxOpenat2(
  lib: LinuxLib,
  dirfd: number,
  relPath: string,
  flags: number,
  mode = 0,
): number {
  const pathBuf = cstr(relPath);
  const how = new BigUint64Array(3);
  how[0] = BigInt(flags);
  how[1] = BigInt(mode);
  how[2] = LINUX_RESOLVE_BENEATH | LINUX_RESOLVE_NO_SYMLINKS;
  return Number(
    lib.symbols.syscall(
      BigInt(SYS_OPENAT2),
      BigInt(dirfd),
      BigInt(ptr(pathBuf)),
      BigInt(ptr(how)),
      24n,
    ),
  );
}

function linuxLandlockAbi(lib: LinuxLib): number {
  return Number(
    lib.symbols.syscall(
      BigInt(SYS_LANDLOCK_CREATE_RULESET),
      0n,
      0n,
      BigInt(LANDLOCK_CREATE_RULESET_VERSION),
      0n,
    ),
  );
}

function createLinuxDirFdOps(hooks: DirFdHooks = {}): DirFdOps {
  const lib = getLinuxLib();

  const getIdentity = (fd: number): DirIdentity => {
    const st = fstatSync(fd, { bigint: true });
    return { kind: "unix", dev: st.dev, ino: st.ino };
  };

  const openConfinedDir = (
    root: DirFdHandle,
    relDir: string,
  ):
    | {
        readonly kind: "ok";
        readonly handle: DirFdHandle;
        readonly dirId: DirIdentity;
      }
    | { readonly kind: "notFound" }
    | { readonly kind: "denied" } => {
    const fd = linuxOpenat2(
      lib,
      Number(root),
      relDir === "" ? "." : relDir,
      LINUX_O_RDONLY | LINUX_O_DIRECTORY | LINUX_O_CLOEXEC,
    );
    if (fd < 0) {
      return linuxErrno(lib) === LINUX_ENOENT
        ? { kind: "notFound" }
        : { kind: "denied" };
    }
    try {
      return { kind: "ok", handle: fd, dirId: getIdentity(fd) };
    } catch {
      closeSync(fd);
      return { kind: "denied" };
    }
  };

  const openConfinedFileRead = (
    root: DirFdHandle,
    relPath: string,
    maxBytes = MAX_DOCUMENT_BYTES,
  ):
    | { readonly kind: "ok"; readonly bytes: Uint8Array }
    | { readonly kind: "notFound" }
    | { readonly kind: "tooLarge" }
    | { readonly kind: "denied" } => {
    const fd = linuxOpenat2(
      lib,
      Number(root),
      relPath,
      LINUX_O_RDONLY | LINUX_O_NONBLOCK | LINUX_O_CLOEXEC,
    );
    if (fd < 0) {
      return linuxErrno(lib) === LINUX_ENOENT
        ? { kind: "notFound" }
        : { kind: "denied" };
    }
    try {
      return readAllFromFd(fd, maxBytes);
    } finally {
      closeSync(fd);
    }
  };

  const ensureDirPrefixes = (
    rootFd: number,
    segments: readonly string[],
    nestedAssetsPrefix: readonly string[] | null,
    assetsIdentity: DirIdentity | null,
  ): number | null => {
    let curFd = linuxOpenat2(
      lib,
      rootFd,
      ".",
      LINUX_O_RDONLY | LINUX_O_DIRECTORY | LINUX_O_CLOEXEC,
    );
    if (curFd < 0) return null;
    for (let i = 0; i < segments.length; i++) {
      const prefixSegs = segments.slice(0, i + 1);
      if (
        nestedAssetsPrefix !== null &&
        isWithinRoot(nestedAssetsPrefix, prefixSegs)
      ) {
        closeSync(curFd);
        return null;
      }
      const seg = segments[i] as string;
      const prefix = prefixSegs.join("/");
      let nextFd = linuxOpenat2(
        lib,
        rootFd,
        prefix,
        LINUX_O_RDONLY | LINUX_O_DIRECTORY | LINUX_O_CLOEXEC,
      );
      if (nextFd < 0 && linuxErrno(lib) === LINUX_ENOENT) {
        const segBuf = cstr(seg);
        const mk = lib.symbols.mkdirat(curFd, ptr(segBuf), 0o755);
        if (mk < 0 && linuxErrno(lib) !== LINUX_EEXIST) {
          closeSync(curFd);
          return null;
        }
        nextFd = linuxOpenat2(
          lib,
          rootFd,
          prefix,
          LINUX_O_RDONLY | LINUX_O_DIRECTORY | LINUX_O_CLOEXEC,
        );
      }
      closeSync(curFd);
      if (nextFd < 0) return null;
      if (sameDirIdentity(getIdentity(nextFd), assetsIdentity)) {
        closeSync(nextFd);
        return null;
      }
      curFd = nextFd;
    }
    return curFd;
  };

  const commitFromRoot = (
    rootFd: number,
    tmpName: string,
    dstDirFd: number,
    leafName: string,
    createOnly: boolean,
  ): "ok" | "exists" | "denied" => {
    const tmpBuf = cstr(tmpName);
    const leafBuf = cstr(leafName);
    const flags = createOnly ? LINUX_RENAME_NOREPLACE : 0;
    const rc = lib.symbols.renameat2(
      rootFd,
      ptr(tmpBuf),
      dstDirFd,
      ptr(leafBuf),
      flags,
    );
    if (rc === 0) return "ok";
    const err = linuxErrno(lib);
    if (createOnly && (err === LINUX_EINVAL || err === LINUX_ENOSYS)) {
      const lrc = lib.symbols.linkat(
        rootFd,
        ptr(tmpBuf),
        dstDirFd,
        ptr(leafBuf),
        0,
      );
      if (lrc === 0) {
        lib.symbols.unlinkat(rootFd, ptr(tmpBuf), 0);
        return "ok";
      }
      const lerr = linuxErrno(lib);
      lib.symbols.unlinkat(rootFd, ptr(tmpBuf), 0);
      return lerr === LINUX_EEXIST ? "exists" : "denied";
    }
    lib.symbols.unlinkat(rootFd, ptr(tmpBuf), 0);
    return createOnly && err === LINUX_EEXIST ? "exists" : "denied";
  };

  return {
    openRootDir(absPath) {
      const buf = cstr(absPath);
      const fd = lib.symbols.open(
        ptr(buf),
        LINUX_O_RDONLY | LINUX_O_DIRECTORY | LINUX_O_CLOEXEC,
      );
      if (fd < 0) {
        throw new ServeFsError(
          403,
          `Cannot open directory ${absPath} (errno ${linuxErrno(lib)})`,
          2,
        );
      }
      return fd;
    },
    closeHandle(handle) {
      try {
        closeSync(Number(handle));
      } catch {
        // ignore
      }
    },
    getDirIdentity(handle) {
      return getIdentity(Number(handle));
    },
    openConfinedFileRead,
    openConfinedDir,
    listDirEntries(root, relDir, excludedIdentity) {
      const opened = openConfinedDir(root, relDir);
      if (opened.kind !== "ok") return opened;
      if (sameDirIdentity(opened.dirId, excludedIdentity)) {
        closeSync(Number(opened.handle));
        return { kind: "denied" };
      }
      const dirPtr = lib.symbols.fdopendir(Number(opened.handle));
      if (!dirPtr) {
        closeSync(Number(opened.handle));
        return { kind: "denied" };
      }
      const names: string[] = [];
      try {
        while (true) {
          const ent = lib.symbols.readdir(dirPtr);
          if (!ent) break;
          const name = new CString(ent, LINUX_DIRENT_NAME_OFFSET).toString();
          if (!name || name.startsWith(".")) continue;
          names.push(name);
        }
      } finally {
        lib.symbols.closedir(dirPtr);
      }
      const entries: RawDirEntry[] = [];
      for (const name of names) {
        const entryRel = relDir ? `${relDir}/${name}` : name;
        const fd = linuxOpenat2(
          lib,
          Number(root),
          entryRel,
          LINUX_O_RDONLY | LINUX_O_NONBLOCK | LINUX_O_CLOEXEC,
        );
        if (fd < 0) continue;
        try {
          const st = fstatSync(fd, { bigint: true });
          if (st.isDirectory()) {
            const dirId: DirIdentity = {
              kind: "unix",
              dev: st.dev,
              ino: st.ino,
            };
            if (sameDirIdentity(dirId, excludedIdentity)) continue;
            entries.push({ name, kind: "dir", dirId });
          } else if (st.isFile()) {
            entries.push({
              name,
              kind: "file",
              size: Number(st.size),
              modifiedMs: Math.round(Number(st.mtimeMs)),
            });
          }
        } catch {
          // ignore
        } finally {
          closeSync(fd);
        }
      }
      return { kind: "ok", entries };
    },
    probeLeafInParent(parentHandle, parentRel, leafName) {
      hooks.beforeWatchLeafOpen?.(parentRel, leafName);
      const fd = linuxOpenat2(
        lib,
        Number(parentHandle),
        leafName,
        LINUX_O_RDONLY | LINUX_O_NONBLOCK | LINUX_O_CLOEXEC,
      );
      if (fd < 0) {
        return linuxErrno(lib) === LINUX_ENOENT
          ? { kind: "deleted" }
          : { kind: "leafDenied" };
      }
      try {
        const res = readAllFromFd(fd, MAX_DOCUMENT_BYTES);
        return res.kind === "ok"
          ? { kind: "present", bytes: res.bytes }
          : { kind: "leafDenied" };
      } finally {
        closeSync(fd);
      }
    },
    async writeFileAtomic(root, relPath, bytes, options) {
      const rootFd = Number(root);
      const segments = relPath.split("/");
      const parentSegs = segments.slice(0, -1);
      const leaf = segments[segments.length - 1] as string;
      const parentFd = ensureDirPrefixes(
        rootFd,
        parentSegs,
        options.nestedAssetsPrefix,
        options.assetsIdentity,
      );
      if (parentFd === null) return "denied";

      const tmpName = randomTempName(".nodetto-tmp-");
      const tmpFd = linuxOpenat2(
        lib,
        rootFd,
        tmpName,
        LINUX_O_WRONLY | LINUX_O_CREAT | LINUX_O_EXCL | LINUX_O_CLOEXEC,
        0o644,
      );
      if (tmpFd < 0) {
        closeSync(parentFd);
        return "denied";
      }
      try {
        writeAllToFd(tmpFd, bytes);
        fsyncSync(tmpFd);
      } catch {
        closeSync(tmpFd);
        lib.symbols.unlinkat(rootFd, ptr(cstr(tmpName)), 0);
        closeSync(parentFd);
        return "denied";
      }
      closeSync(tmpFd);

      if (!options.createOnly) {
        const existingFd = linuxOpenat2(
          lib,
          rootFd,
          relPath,
          LINUX_O_RDONLY | LINUX_O_NONBLOCK | LINUX_O_CLOEXEC,
        );
        if (existingFd >= 0) {
          let isRegular = false;
          try {
            isRegular = fstatSync(existingFd).isFile();
          } finally {
            closeSync(existingFd);
          }
          if (!isRegular) {
            lib.symbols.unlinkat(rootFd, ptr(cstr(tmpName)), 0);
            closeSync(parentFd);
            return "denied";
          }
        } else if (linuxErrno(lib) !== LINUX_ENOENT) {
          lib.symbols.unlinkat(rootFd, ptr(cstr(tmpName)), 0);
          closeSync(parentFd);
          return "denied";
        }
      }

      hooks.beforeWriteCommit?.(relPath);

      const res = commitFromRoot(
        rootFd,
        tmpName,
        parentFd,
        leaf,
        options.createOnly,
      );
      if (res === "ok") {
        try {
          fsyncSync(parentFd);
        } catch {
          // ignore
        }
      }
      closeSync(parentFd);
      return res;
    },
    async storeAttachmentAtomic(root, docDir, leafName, bytes, options) {
      const rootFd = Number(root);
      const docSegs = docDir ? docDir.split("/") : [];
      const docDirFd = ensureDirPrefixes(
        rootFd,
        docSegs,
        options.nestedAssetsPrefix,
        options.assetsIdentity,
      );
      if (docDirFd === null) return { kind: "denied" };

      const abi = linuxLandlockAbi(lib);
      if (abi < 2) {
        closeSync(docDirFd);
        return { kind: "denied" };
      }

      // Single-use in-memory Blob Worker stacking Layer 1 (root_fd) and Layer 2
      // (root_fd remove/refer-only + doc_dir_fd full write) using pre-resolved pointers.
      const tmpName = randomTempName(".nodetto-tmp-");
      const workerCode = `
        import { CFunction, FFIType, ptr, read } from "bun:ffi";
        import { closeSync, fsyncSync, writeSync } from "node:fs";
        self.onmessage = (ev) => {
          const msg = ev.data;
          const cstr = (s) => Buffer.from(s + "\\0", "utf8");
          const syscall = new CFunction({ ptr: msg.ptrs.syscall, args: [FFIType.i64, FFIType.i64, FFIType.i64, FFIType.i64, FFIType.i64], returns: FFIType.i64 });
          const prctl = new CFunction({ ptr: msg.ptrs.prctl, args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 });
          const mkdirat = new CFunction({ ptr: msg.ptrs.mkdirat, args: [FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 });
          const renameat2 = new CFunction({ ptr: msg.ptrs.renameat2, args: [FFIType.i32, FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 });
          const linkat = new CFunction({ ptr: msg.ptrs.linkat, args: [FFIType.i32, FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.i32], returns: FFIType.i32 });
          const unlinkat = new CFunction({ ptr: msg.ptrs.unlinkat, args: [FFIType.i32, FFIType.ptr, FFIType.i32], returns: FFIType.i32 });
          const errnoLoc = new CFunction({ ptr: msg.ptrs.errnoLoc, args: [], returns: FFIType.ptr });
          const getErrno = () => { const p = errnoLoc(); return p ? read.i32(p, 0) : 0; };
          const openat2 = (dirfd, rel, flags, mode) => {
            const p = cstr(rel);
            const how = new BigUint64Array([BigInt(flags), BigInt(mode), 12n]);
            return Number(syscall(437n, BigInt(dirfd), BigInt(ptr(p)), BigInt(ptr(how)), 24n));
          };
          const installLayer = (handled, rules) => {
            const attr = new BigUint64Array([handled]);
            const rs = Number(syscall(444n, BigInt(ptr(attr)), 8n, 0n, 0n));
            if (rs < 0) return false;
            for (const r of rules) {
              const buf = new ArrayBuffer(12);
              const dv = new DataView(buf);
              dv.setBigUint64(0, r.access, true);
              dv.setInt32(8, r.fd, true);
              if (Number(syscall(445n, BigInt(rs), 1n, BigInt(ptr(new Uint8Array(buf))), 0n)) < 0) {
                closeSync(rs);
                return false;
              }
            }
            const ok = Number(syscall(446n, BigInt(rs), 0n, 0n, 0n)) === 0;
            closeSync(rs);
            return ok;
          };
          try {
            if (prctl(38, 1n, 0n, 0n, 0n) !== 0) { self.postMessage({ kind: "denied" }); return; }
            const trunc = msg.abi >= 3 ? (1n << 14n) : 0n;
            const fullMask = (1n << 1n) | (1n << 2n) | (1n << 3n) | (1n << 5n) | (1n << 7n) | (1n << 8n) | (1n << 13n) | trunc;
            const rootOnlyRemoveMask = (1n << 1n) | (1n << 2n) | (1n << 5n) | (1n << 13n) | trunc;
            if (!installLayer(fullMask, [{ fd: msg.rootFd, access: fullMask }])) { self.postMessage({ kind: "denied" }); return; }
            const tmpFd = openat2(msg.rootFd, msg.tmpName, 0x1 | 0x40 | 0x80 | 0x80000, 0o644);
            if (tmpFd < 0) { self.postMessage({ kind: "denied" }); return; }
            try {
              let off = 0;
              while (off < msg.bytes.byteLength) {
                const n = writeSync(tmpFd, msg.bytes, off, msg.bytes.byteLength - off);
                if (n <= 0) throw new Error("short write");
                off += n;
              }
              fsyncSync(tmpFd);
            } catch {
              closeSync(tmpFd);
              unlinkat(msg.rootFd, ptr(cstr(msg.tmpName)), 0);
              self.postMessage({ kind: "denied" });
              return;
            }
            closeSync(tmpFd);
            if (!installLayer(fullMask, [{ fd: msg.rootFd, access: rootOnlyRemoveMask }, { fd: msg.docDirFd, access: fullMask }])) {
              unlinkat(msg.rootFd, ptr(cstr(msg.tmpName)), 0);
              self.postMessage({ kind: "denied" });
              return;
            }
            let attFd = openat2(msg.docDirFd, "artifacts", 0x10000 | 0x80000, 0);
            if (attFd < 0 && getErrno() === 2) {
              const mk = mkdirat(msg.docDirFd, ptr(cstr("artifacts")), 0o755);
              if (mk < 0 && getErrno() !== 17) {
                unlinkat(msg.rootFd, ptr(cstr(msg.tmpName)), 0);
                self.postMessage({ kind: "denied" });
                return;
              }
              attFd = openat2(msg.docDirFd, "artifacts", 0x10000 | 0x80000, 0);
            }
            if (attFd < 0) {
              unlinkat(msg.rootFd, ptr(cstr(msg.tmpName)), 0);
              self.postMessage({ kind: "denied" });
              return;
            }
            const tmpBuf = cstr(msg.tmpName);
            const leafBuf = cstr(msg.leafName);
            const rc = renameat2(msg.rootFd, ptr(tmpBuf), attFd, ptr(leafBuf), 1);
            if (rc === 0) {
              try { fsyncSync(attFd); } catch {}
              closeSync(attFd);
              self.postMessage({ kind: "ok" });
              return;
            }
            const err = getErrno();
            if (err === 22 || err === 38) {
              const lrc = linkat(msg.rootFd, ptr(tmpBuf), attFd, ptr(leafBuf), 0);
              const lerr = lrc < 0 ? getErrno() : 0;
              unlinkat(msg.rootFd, ptr(tmpBuf), 0);
              closeSync(attFd);
              if (lrc === 0) { self.postMessage({ kind: "ok" }); return; }
              self.postMessage({ kind: lerr === 17 ? "exists" : "denied" });
              return;
            }
            unlinkat(msg.rootFd, ptr(tmpBuf), 0);
            closeSync(attFd);
            self.postMessage({ kind: err === 17 ? "exists" : "denied" });
          } catch {
            try { unlinkat(msg.rootFd, ptr(cstr(msg.tmpName)), 0); } catch {}
            self.postMessage({ kind: "denied" });
          }
        };
      `;

      hooks.beforeAttachmentCommit?.(docDir, leafName);

      const url = URL.createObjectURL(
        new Blob([workerCode], { type: "application/javascript" }),
      );
      const worker = new Worker(url);
      try {
        const result = await new Promise<{ kind: "ok" | "exists" | "denied" }>(
          (resolve) => {
            worker.onmessage = (ev) =>
              resolve(ev.data as { kind: "ok" | "exists" | "denied" });
            worker.onerror = () => resolve({ kind: "denied" });
            const symPtr = (sym: unknown): number =>
              (sym as { readonly ptr: number }).ptr;
            worker.postMessage({
              rootFd,
              docDirFd,
              tmpName,
              leafName,
              bytes,
              abi,
              ptrs: {
                syscall: symPtr(lib.symbols.syscall),
                prctl: symPtr(lib.symbols.prctl),
                mkdirat: symPtr(lib.symbols.mkdirat),
                renameat2: symPtr(lib.symbols.renameat2),
                linkat: symPtr(lib.symbols.linkat),
                unlinkat: symPtr(lib.symbols.unlinkat),
                errnoLoc: symPtr(lib.symbols.__errno_location),
              },
            });
          },
        );
        if (result.kind === "ok") return { kind: "ok" };
        if (result.kind === "exists") {
          const destRel = docDir
            ? `${docDir}/artifacts/${leafName}`
            : `artifacts/${leafName}`;
          const existing = openConfinedFileRead(rootFd, destRel);
          if (existing.kind === "ok") {
            return { kind: "exists", existingBytes: existing.bytes };
          }
          return { kind: "denied" };
        }
        return { kind: "denied" };
      } finally {
        worker.terminate();
        URL.revokeObjectURL(url);
        closeSync(docDirFd);
      }
    },
    existsAtRoot(root, leafName) {
      const fd = linuxOpenat2(
        lib,
        Number(root),
        leafName,
        LINUX_O_RDONLY | LINUX_O_NONBLOCK | LINUX_O_CLOEXEC,
      );
      if (fd >= 0) {
        closeSync(fd);
        return true;
      }
      return linuxErrno(lib) !== LINUX_ENOENT;
    },
    activateProcessSandbox(root, assets, readonly) {
      const abi = linuxLandlockAbi(lib);
      if (abi < 2) {
        throw new ServeFsError(
          403,
          `Linux Landlock ABI >= 2 is required (detected ABI ${abi})`,
          2,
        );
      }
      if (lib.symbols.prctl(PR_SET_NO_NEW_PRIVS, 1n, 0n, 0n, 0n) !== 0) {
        throw new ServeFsError(403, "prctl(PR_SET_NO_NEW_PRIVS) failed", 2);
      }
      const trunc = abi >= 3 ? LL_TRUNCATE : 0n;
      const handled =
        LL_READ_FILE |
        LL_WRITE_FILE |
        LL_READ_DIR |
        LL_REMOVE_FILE |
        LL_MAKE_REG |
        LL_MAKE_DIR |
        LL_REFER |
        trunc;
      const rootAccess = readonly ? LL_READ_FILE | LL_READ_DIR : handled;
      const attr = new BigUint64Array([handled]);
      const rulesetFd = Number(
        lib.symbols.syscall(
          BigInt(SYS_LANDLOCK_CREATE_RULESET),
          BigInt(ptr(attr)),
          8n,
          0n,
          0n,
        ),
      );
      if (rulesetFd < 0) {
        throw new ServeFsError(403, "landlock_create_ruleset failed", 2);
      }
      try {
        const addRule = (fd: number, access: bigint) => {
          const buf = new ArrayBuffer(12);
          const dv = new DataView(buf);
          dv.setBigUint64(0, access, true);
          dv.setInt32(8, fd, true);
          const rc = Number(
            lib.symbols.syscall(
              BigInt(SYS_LANDLOCK_ADD_RULE),
              BigInt(rulesetFd),
              BigInt(LANDLOCK_RULE_PATH_BENEATH),
              BigInt(ptr(new Uint8Array(buf))),
              0n,
            ),
          );
          if (rc < 0) {
            throw new ServeFsError(403, "landlock_add_rule failed", 2);
          }
        };
        addRule(Number(root), rootAccess);
        if (assets !== null) {
          addRule(Number(assets), LL_READ_FILE | LL_READ_DIR);
        }
        const restrictRc = Number(
          lib.symbols.syscall(
            BigInt(SYS_LANDLOCK_RESTRICT_SELF),
            BigInt(rulesetFd),
            0n,
            0n,
            0n,
          ),
        );
        if (restrictRc < 0) {
          throw new ServeFsError(403, "landlock_restrict_self failed", 2);
        }
      } finally {
        closeSync(rulesetFd);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Windows backend via bun:ffi kernel32.dll / ntdll.dll
// ---------------------------------------------------------------------------

const WIN_INVALID_HANDLE = -1n;
const WIN_FILE_SHARE_READ = 0x1;
const WIN_FILE_SHARE_WRITE = 0x2;
const WIN_OPEN_EXISTING = 3;
const WIN_FILE_FLAG_BACKUP_SEMANTICS = 0x02000000;
const WIN_FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000;
const WIN_FILE_ATTRIBUTE_DIRECTORY = 0x10;
const WIN_FILE_ATTRIBUTE_REPARSE_POINT = 0x400;
const WIN_VOLUME_NAME_NT = 0x2;
const WIN_FILE_RENAME_INFO = 3;
const WIN_FILE_DISPOSITION_INFO = 4;
const WIN_FILE_DIRECTORY_FILE = 0x00000001;
const WIN_FILE_NON_DIRECTORY_FILE = 0x00000040;
const WIN_FILE_OPEN_REPARSE_POINT = 0x00200000;
const WIN_FILE_SYNCHRONOUS_IO_NONALERT = 0x00000020;
const WIN_FILE_OPEN = 1;
const WIN_FILE_CREATE = 2;
const WIN_SYNCHRONIZE = 0x00100000;
const WIN_DELETE = 0x00010000;
const WIN_FILE_GENERIC_READ = 0x00120089;
const WIN_FILE_GENERIC_WRITE = 0x00120116;
const WIN_FILE_LIST_DIRECTORY = 0x00000001;
const WIN_STATUS_OBJECT_NAME_NOT_FOUND = 0xc0000034;
const WIN_STATUS_OBJECT_PATH_NOT_FOUND = 0xc000003a;
const WIN_STATUS_OBJECT_NAME_COLLISION = 0xc0000035;
const WIN_STATUS_NO_MORE_FILES = 0x80000006;
const WIN_ERROR_FILE_EXISTS = 80;
const WIN_ERROR_ALREADY_EXISTS = 183;

function utf16leNull(s: string): Buffer {
  return Buffer.from(`${s}\0`, "utf16le");
}

function createWindowsDirFdOps(hooks: DirFdHooks = {}): DirFdOps {
  const k32 = dlopen("kernel32.dll", {
    CreateFileW: {
      args: [
        FFIType.ptr,
        FFIType.u32,
        FFIType.u32,
        FFIType.ptr,
        FFIType.u32,
        FFIType.u32,
        FFIType.ptr,
      ],
      returns: FFIType.i64,
    },
    CloseHandle: { args: [FFIType.i64], returns: FFIType.i32 },
    GetFileInformationByHandle: {
      args: [FFIType.i64, FFIType.ptr],
      returns: FFIType.i32,
    },
    GetFinalPathNameByHandleW: {
      args: [FFIType.i64, FFIType.ptr, FFIType.u32, FFIType.u32],
      returns: FFIType.u32,
    },
    ReadFile: {
      args: [FFIType.i64, FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    },
    WriteFile: {
      args: [FFIType.i64, FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    },
    FlushFileBuffers: { args: [FFIType.i64], returns: FFIType.i32 },
    SetFileInformationByHandle: {
      args: [FFIType.i64, FFIType.u32, FFIType.ptr, FFIType.u32],
      returns: FFIType.i32,
    },
    GetLastError: { args: [], returns: FFIType.u32 },
  });
  const ntdll = dlopen("ntdll.dll", {
    NtCreateFile: {
      args: [
        FFIType.ptr,
        FFIType.u32,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.u32,
        FFIType.u32,
        FFIType.u32,
        FFIType.u32,
        FFIType.ptr,
        FFIType.u32,
      ],
      returns: FFIType.u32,
    },
    NtQueryDirectoryFile: {
      args: [
        FFIType.i64,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.ptr,
        FFIType.u32,
        FFIType.u32,
        FFIType.u8,
        FFIType.ptr,
        FFIType.u8,
      ],
      returns: FFIType.u32,
    },
  });

  const getFinalNtPath = (handle: bigint): string | null => {
    const buf = Buffer.alloc(65536);
    const len = k32.symbols.GetFinalPathNameByHandleW(
      handle,
      ptr(buf),
      32768,
      WIN_VOLUME_NAME_NT,
    );
    if (len === 0 || len >= 32768) return null;
    return buf.subarray(0, len * 2).toString("utf16le");
  };

  const getFileInfo = (
    handle: bigint,
  ): {
    attrs: number;
    volumeSerial: number;
    size: number;
    fileIndexHigh: number;
    fileIndexLow: number;
    modifiedMs: number;
  } | null => {
    const info = Buffer.alloc(52);
    if (k32.symbols.GetFileInformationByHandle(handle, ptr(info)) === 0) {
      return null;
    }
    const attrs = info.readUInt32LE(0);
    const writeLo = info.readUInt32LE(20);
    const writeHi = info.readUInt32LE(24);
    const fileTime = (BigInt(writeHi) << 32n) | BigInt(writeLo);
    const modifiedMs = Math.max(
      0,
      Number((fileTime - 116444736000000000n) / 10000n),
    );
    const volumeSerial = info.readUInt32LE(28);
    const sizeHi = info.readUInt32LE(32);
    const sizeLo = info.readUInt32LE(36);
    const fileIndexHigh = info.readUInt32LE(44);
    const fileIndexLow = info.readUInt32LE(48);
    return {
      attrs,
      volumeSerial,
      size: sizeHi * 0x100000000 + sizeLo,
      fileIndexHigh,
      fileIndexLow,
      modifiedMs,
    };
  };

  const ntCreateRelative = (
    rootHandle: bigint,
    name: string,
    access: number,
    share: number,
    disposition: number,
    createOptions: number,
  ): { status: number; handle: bigint } => {
    const nameBuf = Buffer.from(name, "utf16le");
    const unicodeStr = Buffer.alloc(16);
    unicodeStr.writeUInt16LE(nameBuf.byteLength, 0);
    unicodeStr.writeUInt16LE(nameBuf.byteLength, 2);
    unicodeStr.writeBigUInt64LE(BigInt(ptr(nameBuf)), 8);

    const objAttr = Buffer.alloc(48);
    objAttr.writeUInt32LE(48, 0);
    objAttr.writeBigInt64LE(rootHandle, 8);
    objAttr.writeBigUInt64LE(BigInt(ptr(unicodeStr)), 16);
    objAttr.writeUInt32LE(0x40, 24); // OBJ_CASE_INSENSITIVE

    const outHandle = new BigInt64Array(1);
    const iosb = Buffer.alloc(16);
    const status = ntdll.symbols.NtCreateFile(
      ptr(outHandle),
      access,
      ptr(objAttr),
      ptr(iosb),
      null,
      0x80,
      share,
      disposition,
      createOptions | WIN_FILE_SYNCHRONOUS_IO_NONALERT,
      null,
      0,
    );
    return { status, handle: outHandle[0] ?? WIN_INVALID_HANDLE };
  };

  const verifyWithinRoot = (
    rootHandle: bigint,
    childHandle: bigint,
  ): boolean => {
    const rootPath = getFinalNtPath(rootHandle);
    const childPath = getFinalNtPath(childHandle);
    if (!rootPath || !childPath) return false;
    const r = rootPath.toLowerCase();
    const c = childPath.toLowerCase();
    return c === r || c.startsWith(`${r}\\`);
  };

  const getIdentity = (handle: bigint): DirIdentity => {
    const info = getFileInfo(handle);
    const finalPath = getFinalNtPath(handle);
    if (!info || !finalPath) {
      throw new ServeFsError(403, "Cannot inspect Windows handle identity", 2);
    }
    return {
      kind: "windows",
      volumeSerial: info.volumeSerial,
      fileIndexHigh: info.fileIndexHigh,
      fileIndexLow: info.fileIndexLow,
      finalPath: finalPath.toLowerCase(),
    };
  };

  const readWinHandle = (
    handle: bigint,
    maxBytes: number,
  ):
    | { readonly kind: "ok"; readonly bytes: Uint8Array }
    | { readonly kind: "tooLarge" }
    | { readonly kind: "denied" } => {
    const info = getFileInfo(handle);
    if (
      !info ||
      (info.attrs & WIN_FILE_ATTRIBUTE_REPARSE_POINT) !== 0 ||
      (info.attrs & WIN_FILE_ATTRIBUTE_DIRECTORY) !== 0
    ) {
      return { kind: "denied" };
    }
    if (info.size > maxBytes) return { kind: "tooLarge" };
    const chunks: Buffer[] = [];
    let total = 0;
    const chunk = Buffer.allocUnsafe(65536);
    const bytesRead = new Uint32Array(1);
    while (true) {
      const ok = k32.symbols.ReadFile(
        handle,
        ptr(chunk),
        chunk.byteLength,
        ptr(bytesRead),
        null,
      );
      if (ok === 0) return { kind: "denied" };
      const n = bytesRead[0] ?? 0;
      if (n === 0) break;
      total += n;
      if (total > maxBytes) return { kind: "tooLarge" };
      chunks.push(Buffer.from(chunk.subarray(0, n)));
    }
    return { kind: "ok", bytes: new Uint8Array(Buffer.concat(chunks, total)) };
  };

  const openDirWalk = (
    root: DirFdHandle,
    relDir: string,
    createMissing = false,
  ):
    | {
        readonly kind: "ok";
        readonly handle: bigint;
        readonly dirId: DirIdentity;
      }
    | { readonly kind: "notFound" }
    | { readonly kind: "denied" } => {
    const rootH = BigInt(root);
    const segments = relDir ? relDir.split("/") : [];
    const opened: bigint[] = [];
    let cur = rootH;
    const closeAll = () => {
      for (const h of opened) k32.symbols.CloseHandle(h);
    };
    if (segments.length === 0) {
      const fresh = ntCreateRelative(
        rootH,
        "",
        WIN_FILE_LIST_DIRECTORY | WIN_SYNCHRONIZE,
        WIN_FILE_SHARE_READ | WIN_FILE_SHARE_WRITE,
        WIN_FILE_OPEN,
        WIN_FILE_DIRECTORY_FILE | WIN_FILE_OPEN_REPARSE_POINT,
      );
      if (fresh.status !== 0) return { kind: "denied" };
      try {
        return {
          kind: "ok",
          handle: fresh.handle,
          dirId: getIdentity(fresh.handle),
        };
      } catch {
        k32.symbols.CloseHandle(fresh.handle);
        return { kind: "denied" };
      }
    }
    for (const seg of segments) {
      let res = ntCreateRelative(
        cur,
        seg,
        WIN_FILE_LIST_DIRECTORY | WIN_SYNCHRONIZE,
        WIN_FILE_SHARE_READ | WIN_FILE_SHARE_WRITE,
        WIN_FILE_OPEN,
        WIN_FILE_DIRECTORY_FILE | WIN_FILE_OPEN_REPARSE_POINT,
      );
      if (
        createMissing &&
        (res.status === WIN_STATUS_OBJECT_NAME_NOT_FOUND ||
          res.status === WIN_STATUS_OBJECT_PATH_NOT_FOUND)
      ) {
        res = ntCreateRelative(
          cur,
          seg,
          WIN_FILE_LIST_DIRECTORY | WIN_SYNCHRONIZE,
          WIN_FILE_SHARE_READ | WIN_FILE_SHARE_WRITE,
          WIN_FILE_CREATE,
          WIN_FILE_DIRECTORY_FILE | WIN_FILE_OPEN_REPARSE_POINT,
        );
        if (res.status === WIN_STATUS_OBJECT_NAME_COLLISION) {
          res = ntCreateRelative(
            cur,
            seg,
            WIN_FILE_LIST_DIRECTORY | WIN_SYNCHRONIZE,
            WIN_FILE_SHARE_READ | WIN_FILE_SHARE_WRITE,
            WIN_FILE_OPEN,
            WIN_FILE_DIRECTORY_FILE | WIN_FILE_OPEN_REPARSE_POINT,
          );
        }
      }
      if (res.status !== 0) {
        closeAll();
        return res.status === WIN_STATUS_OBJECT_NAME_NOT_FOUND ||
          res.status === WIN_STATUS_OBJECT_PATH_NOT_FOUND
          ? { kind: "notFound" }
          : { kind: "denied" };
      }
      const info = getFileInfo(res.handle);
      if (
        !info ||
        (info.attrs & WIN_FILE_ATTRIBUTE_REPARSE_POINT) !== 0 ||
        (info.attrs & WIN_FILE_ATTRIBUTE_DIRECTORY) === 0 ||
        !verifyWithinRoot(rootH, res.handle)
      ) {
        k32.symbols.CloseHandle(res.handle);
        closeAll();
        return { kind: "denied" };
      }
      opened.push(res.handle);
      cur = res.handle;
    }
    const finalHandle = opened.pop() as bigint;
    closeAll();
    try {
      return {
        kind: "ok",
        handle: finalHandle,
        dirId: getIdentity(finalHandle),
      };
    } catch {
      k32.symbols.CloseHandle(finalHandle);
      return { kind: "denied" };
    }
  };

  const markForDeleteAndClose = (handle: bigint): void => {
    const disp = Buffer.from([1]);
    k32.symbols.SetFileInformationByHandle(
      handle,
      WIN_FILE_DISPOSITION_INFO,
      ptr(disp),
      1,
    );
    k32.symbols.CloseHandle(handle);
  };

  const openConfinedFileRead: DirFdOps["openConfinedFileRead"] = (
    root,
    relPath,
    maxBytes = MAX_DOCUMENT_BYTES,
  ) => {
    const segs = relPath.split("/");
    const parentRel = segs.slice(0, -1).join("/");
    const leaf = segs[segs.length - 1] as string;
    const parent = openDirWalk(root, parentRel, false);
    if (parent.kind !== "ok") return parent;
    try {
      const opened = ntCreateRelative(
        parent.handle,
        leaf,
        WIN_FILE_GENERIC_READ | WIN_SYNCHRONIZE,
        WIN_FILE_SHARE_READ | WIN_FILE_SHARE_WRITE,
        WIN_FILE_OPEN,
        WIN_FILE_NON_DIRECTORY_FILE | WIN_FILE_OPEN_REPARSE_POINT,
      );
      if (opened.status !== 0) {
        return opened.status === WIN_STATUS_OBJECT_NAME_NOT_FOUND ||
          opened.status === WIN_STATUS_OBJECT_PATH_NOT_FOUND
          ? { kind: "notFound" }
          : { kind: "denied" };
      }
      try {
        if (!verifyWithinRoot(BigInt(root), opened.handle)) {
          return { kind: "denied" };
        }
        return readWinHandle(opened.handle, maxBytes);
      } finally {
        k32.symbols.CloseHandle(opened.handle);
      }
    } finally {
      k32.symbols.CloseHandle(parent.handle);
    }
  };

  return {
    openRootDir(absPath) {
      const h = k32.symbols.CreateFileW(
        ptr(utf16leNull(absPath)),
        WIN_FILE_LIST_DIRECTORY | WIN_SYNCHRONIZE,
        WIN_FILE_SHARE_READ | WIN_FILE_SHARE_WRITE,
        null,
        WIN_OPEN_EXISTING,
        WIN_FILE_FLAG_BACKUP_SEMANTICS | WIN_FILE_FLAG_OPEN_REPARSE_POINT,
        null,
      );
      if (h === WIN_INVALID_HANDLE) {
        throw new ServeFsError(403, `Cannot open directory ${absPath}`, 2);
      }
      const info = getFileInfo(h);
      if (
        !info ||
        (info.attrs & WIN_FILE_ATTRIBUTE_REPARSE_POINT) !== 0 ||
        (info.attrs & WIN_FILE_ATTRIBUTE_DIRECTORY) === 0
      ) {
        k32.symbols.CloseHandle(h);
        throw new ServeFsError(403, `Invalid directory ${absPath}`, 2);
      }
      return h;
    },
    closeHandle(handle) {
      k32.symbols.CloseHandle(BigInt(handle));
    },
    getDirIdentity(handle) {
      return getIdentity(BigInt(handle));
    },
    openConfinedFileRead,
    openConfinedDir(root, relDir) {
      return openDirWalk(root, relDir, false);
    },
    listDirEntries(root, relDir, excludedIdentity) {
      const opened = openDirWalk(root, relDir, false);
      if (opened.kind !== "ok") return opened;
      if (sameDirIdentity(opened.dirId, excludedIdentity)) {
        k32.symbols.CloseHandle(opened.handle);
        return { kind: "denied" };
      }
      const entries: RawDirEntry[] = [];
      const buf = Buffer.alloc(65536);
      const iosb = Buffer.alloc(16);
      let restart = 1;
      try {
        while (true) {
          const status = ntdll.symbols.NtQueryDirectoryFile(
            opened.handle,
            null,
            null,
            null,
            ptr(iosb),
            ptr(buf),
            buf.byteLength,
            1, // FileDirectoryInformation
            0,
            null,
            restart,
          );
          restart = 0;
          if (status === WIN_STATUS_NO_MORE_FILES) break;
          if (status !== 0) return { kind: "denied" };
          let offset = 0;
          while (true) {
            const nextOffset = buf.readUInt32LE(offset);
            const attrs = buf.readUInt32LE(offset + 56);
            const nameLen = buf.readUInt32LE(offset + 60);
            const name = buf
              .subarray(offset + 64, offset + 64 + nameLen)
              .toString("utf16le");
            if (
              name &&
              !name.startsWith(".") &&
              (attrs & WIN_FILE_ATTRIBUTE_REPARSE_POINT) === 0
            ) {
              if ((attrs & WIN_FILE_ATTRIBUTE_DIRECTORY) !== 0) {
                const sub = ntCreateRelative(
                  opened.handle,
                  name,
                  WIN_FILE_LIST_DIRECTORY | WIN_SYNCHRONIZE,
                  WIN_FILE_SHARE_READ | WIN_FILE_SHARE_WRITE,
                  WIN_FILE_OPEN,
                  WIN_FILE_DIRECTORY_FILE | WIN_FILE_OPEN_REPARSE_POINT,
                );
                if (sub.status === 0) {
                  try {
                    const dirId = getIdentity(sub.handle);
                    if (!sameDirIdentity(dirId, excludedIdentity)) {
                      entries.push({ name, kind: "dir", dirId });
                    }
                  } catch {
                    // skip inaccessible/disappeared directory entry
                  } finally {
                    k32.symbols.CloseHandle(sub.handle);
                  }
                }
              } else {
                const size = Number(buf.readBigInt64LE(offset + 40));
                const writeTime = buf.readBigInt64LE(offset + 24);
                const modifiedMs = Math.max(
                  0,
                  Number((writeTime - 116444736000000000n) / 10000n),
                );
                entries.push({ name, kind: "file", size, modifiedMs });
              }
            }
            if (nextOffset === 0) break;
            offset += nextOffset;
          }
        }
      } finally {
        k32.symbols.CloseHandle(opened.handle);
      }
      return { kind: "ok", entries };
    },
    probeLeafInParent(parentHandle, parentRel, leafName) {
      hooks.beforeWatchLeafOpen?.(parentRel, leafName);
      const opened = ntCreateRelative(
        BigInt(parentHandle),
        leafName,
        WIN_FILE_GENERIC_READ | WIN_SYNCHRONIZE,
        WIN_FILE_SHARE_READ | WIN_FILE_SHARE_WRITE,
        WIN_FILE_OPEN,
        WIN_FILE_NON_DIRECTORY_FILE | WIN_FILE_OPEN_REPARSE_POINT,
      );
      if (opened.status !== 0) {
        return opened.status === WIN_STATUS_OBJECT_NAME_NOT_FOUND ||
          opened.status === WIN_STATUS_OBJECT_PATH_NOT_FOUND
          ? { kind: "deleted" }
          : { kind: "leafDenied" };
      }
      try {
        const res = readWinHandle(opened.handle, MAX_DOCUMENT_BYTES);
        return res.kind === "ok"
          ? { kind: "present", bytes: res.bytes }
          : { kind: "leafDenied" };
      } finally {
        k32.symbols.CloseHandle(opened.handle);
      }
    },
    async writeFileAtomic(root, relPath, bytes, options) {
      const segs = relPath.split("/");
      const parentRel = segs.slice(0, -1).join("/");
      const leaf = segs[segs.length - 1] as string;
      const parent = openDirWalk(root, parentRel, true);
      if (parent.kind !== "ok") return "denied";
      if (sameDirIdentity(parent.dirId, options.assetsIdentity)) {
        k32.symbols.CloseHandle(parent.handle);
        return "denied";
      }
      try {
        const tmpName = randomTempName(".nodetto-tmp-");
        const created = ntCreateRelative(
          parent.handle,
          tmpName,
          WIN_FILE_GENERIC_WRITE | WIN_DELETE | WIN_SYNCHRONIZE,
          WIN_FILE_SHARE_READ | WIN_FILE_SHARE_WRITE,
          WIN_FILE_CREATE,
          WIN_FILE_NON_DIRECTORY_FILE | WIN_FILE_OPEN_REPARSE_POINT,
        );
        if (created.status !== 0) return "denied";
        const tmpHandle = created.handle;
        const written = new Uint32Array(1);
        let offset = 0;
        while (offset < bytes.byteLength) {
          const slice = bytes.subarray(offset);
          if (
            k32.symbols.WriteFile(
              tmpHandle,
              ptr(slice),
              slice.byteLength,
              ptr(written),
              null,
            ) === 0
          ) {
            markForDeleteAndClose(tmpHandle);
            return "denied";
          }
          offset += written[0] ?? 0;
        }
        k32.symbols.FlushFileBuffers(tmpHandle);
        if (!verifyWithinRoot(BigInt(root), tmpHandle)) {
          markForDeleteAndClose(tmpHandle);
          return "denied";
        }
        if (!options.createOnly) {
          const existing = ntCreateRelative(
            parent.handle,
            leaf,
            WIN_FILE_GENERIC_READ | WIN_SYNCHRONIZE,
            WIN_FILE_SHARE_READ | WIN_FILE_SHARE_WRITE,
            WIN_FILE_OPEN,
            WIN_FILE_OPEN_REPARSE_POINT,
          );
          if (existing.status === 0) {
            const info = getFileInfo(existing.handle);
            k32.symbols.CloseHandle(existing.handle);
            if (
              !info ||
              (info.attrs & WIN_FILE_ATTRIBUTE_REPARSE_POINT) !== 0 ||
              (info.attrs & WIN_FILE_ATTRIBUTE_DIRECTORY) !== 0
            ) {
              markForDeleteAndClose(tmpHandle);
              return "denied";
            }
          }
        }
        hooks.beforeWriteCommit?.(relPath);
        const leafUtf16 = Buffer.from(leaf, "utf16le");
        const renameInfo = Buffer.alloc(24 + leafUtf16.byteLength);
        renameInfo.writeUInt8(options.createOnly ? 0 : 1, 0);
        renameInfo.writeBigInt64LE(parent.handle, 8);
        renameInfo.writeUInt32LE(leafUtf16.byteLength, 16);
        leafUtf16.copy(renameInfo, 20);
        const ok = k32.symbols.SetFileInformationByHandle(
          tmpHandle,
          WIN_FILE_RENAME_INFO,
          ptr(renameInfo),
          renameInfo.byteLength,
        );
        if (ok === 0) {
          const err = k32.symbols.GetLastError();
          markForDeleteAndClose(tmpHandle);
          if (
            options.createOnly &&
            (err === WIN_ERROR_FILE_EXISTS || err === WIN_ERROR_ALREADY_EXISTS)
          ) {
            return "exists";
          }
          return "denied";
        }
        k32.symbols.CloseHandle(tmpHandle);
        return "ok";
      } finally {
        k32.symbols.CloseHandle(parent.handle);
      }
    },
    async storeAttachmentAtomic(root, docDir, leafName, bytes, options) {
      const attDirRel = docDir ? `${docDir}/artifacts` : "artifacts";
      const destRel = `${attDirRel}/${leafName}`;
      hooks.beforeAttachmentCommit?.(docDir, leafName);
      const res = await this.writeFileAtomic(root, destRel, bytes, {
        ...options,
        createOnly: true,
      });
      if (res === "ok") return { kind: "ok" };
      if (res === "exists") {
        const existing = openConfinedFileRead(root, destRel);
        if (existing.kind === "ok") {
          return { kind: "exists", existingBytes: existing.bytes };
        }
        return { kind: "denied" };
      }
      return { kind: "denied" };
    },
    existsAtRoot(root, leafName) {
      const opened = ntCreateRelative(
        BigInt(root),
        leafName,
        WIN_FILE_GENERIC_READ | WIN_SYNCHRONIZE,
        WIN_FILE_SHARE_READ | WIN_FILE_SHARE_WRITE,
        WIN_FILE_OPEN,
        WIN_FILE_OPEN_REPARSE_POINT,
      );
      if (opened.status === 0) {
        k32.symbols.CloseHandle(opened.handle);
        return true;
      }
      return (
        opened.status !== WIN_STATUS_OBJECT_NAME_NOT_FOUND &&
        opened.status !== WIN_STATUS_OBJECT_PATH_NOT_FOUND
      );
    },
    activateProcessSandbox() {
      // No-op on Windows (non-FILE_SHARE_DELETE handle pinning enforces confinement).
    },
  };
}

export function createDefaultDirFdOps(hooks: DirFdHooks = {}): DirFdOps {
  if (process.platform === "darwin") return createMacDirFdOps(hooks);
  if (process.platform === "linux") return createLinuxDirFdOps(hooks);
  if (process.platform === "win32") return createWindowsDirFdOps(hooks);
  throw new ServeFsError(
    403,
    `Unsupported platform for serve mode: ${process.platform}`,
    2,
  );
}

// ---------------------------------------------------------------------------
// Nested static snapshot (transitive reference-graph admission) & Trust Pin
// ---------------------------------------------------------------------------

function extractAssetRefs(relPath: string, text: string): string[] {
  const refs: string[] = [];
  const ext = relPath.slice(relPath.lastIndexOf(".")).toLowerCase();
  if (ext === ".html") {
    const htmlAttrRe = /\b(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
    let match: RegExpExecArray | null = htmlAttrRe.exec(text);
    while (match !== null) {
      const raw = match[1] ?? match[2];
      if (raw) refs.push(raw);
      match = htmlAttrRe.exec(text);
    }
  } else if (ext === ".css") {
    const cssUrlRe = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)/gi;
    let match: RegExpExecArray | null = cssUrlRe.exec(text);
    while (match !== null) {
      const raw = match[1] ?? match[2] ?? match[3];
      if (raw) refs.push(raw);
      match = cssUrlRe.exec(text);
    }
  } else if (ext === ".js" || ext === ".mjs") {
    const jsLiteralRe = /(?:"([^"\n\\]+)"|'([^'\n\\]+)'|`([^`\n\\$]+)`)/g;
    let match: RegExpExecArray | null = jsLiteralRe.exec(text);
    while (match !== null) {
      const raw = match[1] ?? match[2] ?? match[3];
      if (
        raw &&
        (raw.startsWith("./") ||
          raw.startsWith("../") ||
          raw.startsWith("/assets/") ||
          raw.startsWith("assets/") ||
          raw.startsWith("/"))
      ) {
        refs.push(raw);
      }
      match = jsLiteralRe.exec(text);
    }
  }
  return refs;
}

function resolveSnapshotRef(fromRel: string, rawRef: string): string | null {
  const trimmed = rawRef.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("//") ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
  ) {
    return null;
  }
  const clean = trimmed.split(/[?#]/, 1)[0] ?? "";
  if (!clean) return null;
  let candidate: string;
  if (clean.startsWith("/")) {
    candidate = path.posix.normalize(clean.slice(1));
  } else {
    const baseDir = fromRel.includes("/")
      ? fromRel.slice(0, fromRel.lastIndexOf("/"))
      : "";
    candidate = path.posix.normalize(baseDir ? `${baseDir}/${clean}` : clean);
  }
  const segs = normalizeRelPath(candidate, false);
  if (!segs) return null;
  const normalized = segs.join("/");
  const dot = normalized.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = normalized.slice(dot).toLowerCase();
  if (!SNAPSHOT_ALLOWED_EXTENSIONS.has(ext)) return null;
  return normalized;
}

type StaticSnapshot = Map<
  string,
  { readonly bytes: Uint8Array; readonly contentType: string }
>;

function buildNestedStaticSnapshot(
  ops: DirFdOps,
  assetsHandle: DirFdHandle,
): StaticSnapshot {
  const snapshot: StaticSnapshot = new Map();
  const queue: string[] = ["index.html"];
  const seen = new Set<string>(["index.html"]);
  let totalBytes = 0;

  while (queue.length > 0) {
    const relPath = queue.shift() as string;
    const readRes = ops.openConfinedFileRead(
      assetsHandle,
      relPath,
      MAX_SNAPSHOT_BYTES,
    );
    if (readRes.kind !== "ok") {
      if (relPath === "index.html") {
        throw new ServeFsError(
          403,
          "Cannot read index.html from nested assetsDir",
          2,
        );
      }
      continue;
    }
    totalBytes += readRes.bytes.byteLength;
    if (
      snapshot.size >= MAX_SNAPSHOT_FILES ||
      totalBytes > MAX_SNAPSHOT_BYTES
    ) {
      throw new ServeFsError(
        403,
        "Nested static asset snapshot exceeds size or file count limits",
        2,
      );
    }
    snapshot.set(relPath, {
      bytes: readRes.bytes,
      contentType: mimeTypeForPath(relPath),
    });
    const dot = relPath.lastIndexOf(".");
    const ext = dot >= 0 ? relPath.slice(dot).toLowerCase() : "";
    if (ext === ".html" || ext === ".js" || ext === ".mjs" || ext === ".css") {
      const text = new TextDecoder("utf-8", { fatal: false }).decode(
        readRes.bytes,
      );
      for (const rawRef of extractAssetRefs(relPath, text)) {
        const resolved = resolveSnapshotRef(relPath, rawRef);
        if (resolved && !seen.has(resolved)) {
          seen.add(resolved);
          queue.push(resolved);
        }
      }
    }
  }
  return snapshot;
}

function defaultOsTrustDir(): string {
  if (process.platform === "darwin") {
    return path.join(homedir(), "Library", "Caches", "nodetto", "serve-assets");
  }
  if (process.platform === "win32") {
    const base =
      process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local");
    return path.join(base, "nodetto", "serve-assets");
  }
  const stateHome =
    process.env.XDG_STATE_HOME || path.join(homedir(), ".local", "state");
  return path.join(stateHome, "nodetto", "serve-assets");
}

function resolveCanonicalOrLexical(targetPath: string): string {
  const abs = path.resolve(targetPath);
  const parts: string[] = [];
  let current = abs;
  while (true) {
    try {
      const real = realpathSync(current);
      return parts.length > 0 ? path.join(real, ...parts.reverse()) : real;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return abs;
      parts.push(path.basename(current));
      current = parent;
    }
  }
}

interface TrustPinPayload {
  readonly version: 1;
  readonly canonicalAssetsDir: string;
  readonly files: Readonly<Record<string, string>>;
}

function verifyOrEnrollTrustPin(options: {
  readonly canonicalWorkspaceRoot: string;
  readonly canonicalAssetsDir: string;
  readonly snapshot: StaticSnapshot;
  readonly readonly: boolean;
  readonly explicitTrustDir: string | undefined;
}): void {
  const {
    canonicalWorkspaceRoot,
    canonicalAssetsDir,
    snapshot,
    readonly,
    explicitTrustDir,
  } = options;

  let trustDir: string | null = null;
  if (explicitTrustDir !== undefined && explicitTrustDir !== "") {
    const resolvedTrust = resolveCanonicalOrLexical(explicitTrustDir);
    if (isSameOrDescendantPath(canonicalWorkspaceRoot, resolvedTrust)) {
      throw new ServeFsError(
        403,
        `Trust directory (${explicitTrustDir}) must be outside workspaceRoot`,
        2,
      );
    }
    trustDir = resolvedTrust;
  } else {
    const osDir = resolveCanonicalOrLexical(defaultOsTrustDir());
    if (isSameOrDescendantPath(canonicalWorkspaceRoot, osDir)) {
      if (readonly) {
        // Strictly zero writes in readonly mode: never create fallback temp dir.
        return;
      }
      const uid =
        typeof process.getuid === "function"
          ? String(process.getuid())
          : "user";
      const fallback = path.join(
        realpathSync(tmpdir()),
        `nodetto-serve-trust-${uid}`,
      );
      if (isSameOrDescendantPath(canonicalWorkspaceRoot, fallback)) {
        throw new ServeFsError(
          403,
          "Cannot locate a trust directory outside workspaceRoot",
          2,
        );
      }
      trustDir = fallback;
    } else {
      trustDir = osDir;
    }
  }

  const expectedFiles: Record<string, string> = {};
  for (const [relPath, entry] of snapshot) {
    expectedFiles[relPath] = sha256Hex(entry.bytes);
  }

  const pinFileName = `${sha256Hex(canonicalAssetsDir)}.json`;
  const pinPath = path.join(trustDir, pinFileName);

  const openFlags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  let pinFd: number | null = null;
  let pinMissing = false;
  try {
    pinFd = openSync(pinPath, openFlags);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      pinMissing = true;
    } else {
      throw new ServeFsError(
        403,
        `Cannot open trust pin ${pinPath}: ${code ?? String(err)}`,
        2,
      );
    }
  }

  if (!pinMissing && pinFd !== null) {
    let rawText: string;
    try {
      const readRes = readAllFromFd(pinFd, 4 * 1024 * 1024);
      if (readRes.kind !== "ok") {
        throw new ServeFsError(
          403,
          `Trust pin ${pinPath} is not a valid regular file`,
          2,
        );
      }
      rawText = new TextDecoder("utf-8", { fatal: true }).decode(readRes.bytes);
    } catch (err) {
      if (err instanceof ServeFsError) throw err;
      throw new ServeFsError(403, `Malformed trust pin ${pinPath}`, 2);
    } finally {
      closeSync(pinFd);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new ServeFsError(403, `Malformed JSON in trust pin ${pinPath}`, 2);
    }
    if (
      !parsed ||
      typeof parsed !== "object" ||
      (parsed as Partial<TrustPinPayload>).version !== 1 ||
      (parsed as Partial<TrustPinPayload>).canonicalAssetsDir !==
        canonicalAssetsDir ||
      !(parsed as Partial<TrustPinPayload>).files ||
      typeof (parsed as Partial<TrustPinPayload>).files !== "object"
    ) {
      throw new ServeFsError(403, `Invalid trust pin schema at ${pinPath}`, 2);
    }

    const pinnedFiles = (parsed as TrustPinPayload).files;
    const expectedKeys = Object.keys(expectedFiles).sort();
    const pinnedKeys = Object.keys(pinnedFiles).sort();
    if (
      expectedKeys.length !== pinnedKeys.length ||
      expectedKeys.some((k, idx) => k !== pinnedKeys[idx])
    ) {
      throw new ServeFsError(
        403,
        `Nested assets path-set mismatch against trust pin ${pinPath}`,
        2,
      );
    }
    for (const key of expectedKeys) {
      if (pinnedFiles[key] !== expectedFiles[key]) {
        throw new ServeFsError(
          403,
          `Nested asset digest mismatch for ${key} against trust pin ${pinPath}`,
          2,
        );
      }
    }
    return;
  }

  // Pin is absent: strictly zero writes when readonly === true.
  if (readonly) return;

  // Writable mode first-start enrollment: create trustDir (0700) and atomically write pin (0600).
  try {
    mkdirSync(trustDir, { recursive: true, mode: 0o700 });
    const tmpPin = path.join(
      trustDir,
      `.${pinFileName}.${randomBytes(8).toString("hex")}.tmp`,
    );
    const payload: TrustPinPayload = {
      version: 1,
      canonicalAssetsDir,
      files: expectedFiles,
    };
    const bytes = new TextEncoder().encode(
      `${JSON.stringify(payload, null, 2)}\n`,
    );
    const writeFlags =
      fsConstants.O_WRONLY |
      fsConstants.O_CREAT |
      fsConstants.O_EXCL |
      (fsConstants.O_NOFOLLOW ?? 0);
    const fd = openSync(tmpPin, writeFlags, 0o600);
    try {
      fchmodSync(fd, 0o600);
      writeAllToFd(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      renameSync(tmpPin, pinPath);
    } catch (renameErr) {
      try {
        unlinkSync(tmpPin);
      } catch {
        // ignore
      }
      throw renameErr;
    }
  } catch (err) {
    if (err instanceof ServeFsError) throw err;
    throw new ServeFsError(
      403,
      `Failed to write trust pin ${pinPath}: ${err instanceof Error ? err.message : String(err)}`,
      2,
    );
  }
}

// ---------------------------------------------------------------------------
// Managed autosave stem sanitization (matches Tauri apps/desktop/src-tauri/src/fs.rs)
// ---------------------------------------------------------------------------

function managedStem(raw: string): string | null {
  const base = raw.split(/[\\/]/).at(-1) ?? "";
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const safe = Array.from(stem, (ch) =>
    /[\p{L}\p{N}_ -]/u.test(ch) ? ch : "-",
  )
    .join("")
    .trim()
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return safe.length > 0 ? safe : null;
}

// ---------------------------------------------------------------------------
// Factory: createServeWorkspaceFs
// ---------------------------------------------------------------------------

export function createServeWorkspaceFs(
  options: CreateServeWorkspaceFsOptions,
): ServeWorkspaceFs {
  const ops = options.ops ?? createDefaultDirFdOps();
  const readonly = options.readonly === true;

  let canonicalWorkspaceRoot: string;
  let canonicalAssetsDir: string;
  try {
    canonicalWorkspaceRoot = realpathSync(options.workspaceRoot);
    canonicalAssetsDir = realpathSync(options.assetsDir);
  } catch (err) {
    throw new ServeFsError(
      403,
      `Cannot resolve workspace or assets directory: ${err instanceof Error ? err.message : String(err)}`,
      2,
    );
  }

  const rootHandle = ops.openRootDir(canonicalWorkspaceRoot);
  let assetsHandle: DirFdHandle | null = null;
  try {
    assetsHandle = ops.openRootDir(canonicalAssetsDir);
  } catch (err) {
    ops.closeHandle(rootHandle);
    throw err;
  }

  let rootId: DirIdentity;
  let assetsId: DirIdentity;
  try {
    rootId = ops.getDirIdentity(rootHandle);
    assetsId = ops.getDirIdentity(assetsHandle);
  } catch (err) {
    ops.closeHandle(assetsHandle);
    ops.closeHandle(rootHandle);
    throw err;
  }
  const wsSegs = splitPathToSegments(canonicalWorkspaceRoot);
  const assetSegs = splitPathToSegments(canonicalAssetsDir);

  if (
    canonicalAssetsDir === canonicalWorkspaceRoot ||
    sameDirIdentity(rootId, assetsId)
  ) {
    ops.closeHandle(assetsHandle);
    ops.closeHandle(rootHandle);
    throw new ServeFsError(403, "assetsDir must not equal workspaceRoot", 2);
  }

  if (isStrictDescendant(assetSegs, wsSegs)) {
    ops.closeHandle(assetsHandle);
    ops.closeHandle(rootHandle);
    throw new ServeFsError(
      403,
      "assetsDir must not be an ancestor of workspaceRoot",
      2,
    );
  }

  let nestedAssetsRelPrefix: readonly string[] | null = null;
  let assetsIdentity: DirIdentity | null = null;
  let staticSnapshot: StaticSnapshot | null = null;

  if (isStrictDescendant(wsSegs, assetSegs)) {
    const relFromWs = path
      .relative(canonicalWorkspaceRoot, canonicalAssetsDir)
      .split(path.sep)
      .filter(Boolean);
    nestedAssetsRelPrefix = relFromWs;
    assetsIdentity = assetsId;
    try {
      staticSnapshot = buildNestedStaticSnapshot(ops, assetsHandle);
      const explicitTrustDir =
        options.trustDir !== undefined
          ? options.trustDir
          : process.env.NODETTO_SERVE_TRUST_DIR;
      verifyOrEnrollTrustPin({
        canonicalWorkspaceRoot,
        canonicalAssetsDir,
        snapshot: staticSnapshot,
        readonly,
        explicitTrustDir,
      });
    } catch (err) {
      ops.closeHandle(assetsHandle);
      ops.closeHandle(rootHandle);
      throw err;
    }
    ops.closeHandle(assetsHandle);
    assetsHandle = null;
  }

  const isNestedAssetsSegments = (segments: readonly string[]): boolean =>
    nestedAssetsRelPrefix !== null &&
    isWithinRoot(nestedAssetsRelPrefix, segments);

  let initialFile: string | null = null;
  const recent: RecentEntry[] = [];
  if (options.initialFile !== null) {
    const norm = normalizeRelPath(options.initialFile, false);
    if (!norm) {
      if (assetsHandle !== null) ops.closeHandle(assetsHandle);
      ops.closeHandle(rootHandle);
      throw new ServeFsError(
        400,
        `Invalid initial file: ${options.initialFile}`,
        2,
      );
    }
    if (isNestedAssetsSegments(norm)) {
      if (assetsHandle !== null) ops.closeHandle(assetsHandle);
      ops.closeHandle(rootHandle);
      throw new ServeFsError(
        403,
        "Access to nested assets directory is forbidden",
        2,
      );
    }
    initialFile = norm.join("/");
    recent.push({ path: initialFile, openedAtMs: Date.now() });
  }

  const allocatedAutosavePaths = new Set<string>();
  let autosaveCounter = 0;
  let closed = false;

  const assertOpen = () => {
    if (closed) throw new ServeFsError(403, "Workspace filesystem is closed");
  };

  const readDocumentBytes = (relPath: string): Uint8Array => {
    assertOpen();
    const segments = normalizeRelPath(relPath, false);
    if (!segments) {
      throw new ServeFsError(400, `Invalid path: ${relPath}`);
    }
    if (isNestedAssetsSegments(segments)) {
      throw new ServeFsError(
        403,
        "Access to nested assets directory is forbidden",
      );
    }
    const normalized = segments.join("/");
    const res = ops.openConfinedFileRead(rootHandle, normalized);
    if (res.kind === "ok") return res.bytes;
    if (res.kind === "notFound") {
      throw new ServeFsError(404, `file not found: ${normalized}`);
    }
    if (res.kind === "tooLarge") {
      throw new ServeFsError(413, "File exceeds 32 MiB limit");
    }
    throw new ServeFsError(403, `Forbidden path: ${normalized}`);
  };

  return {
    workspaceRoot: canonicalWorkspaceRoot,
    assetsDir: canonicalAssetsDir,
    initialFile,
    readonly,
    nestedAssetsRelPrefix,
    activateProcessSandbox(): void {
      assertOpen();
      ops.activateProcessSandbox(rootHandle, assetsHandle, readonly);
    },
    readStaticAsset(assetRel: string) {
      assertOpen();
      const segments = normalizeRelPath(assetRel, false);
      if (!segments) {
        throw new ServeFsError(403, "Invalid static asset path");
      }
      const normalized = segments.join("/");
      if (staticSnapshot !== null) {
        const entry = staticSnapshot.get(normalized);
        if (!entry) throw new ServeFsError(404, "Not found");
        return entry;
      }
      if (assetsHandle === null) {
        throw new ServeFsError(404, "Not found");
      }
      const res = ops.openConfinedFileRead(assetsHandle, normalized);
      if (res.kind === "ok") {
        return { bytes: res.bytes, contentType: mimeTypeForPath(normalized) };
      }
      if (res.kind === "notFound") {
        throw new ServeFsError(404, "Not found");
      }
      if (res.kind === "tooLarge") {
        throw new ServeFsError(413, "Asset exceeds 32 MiB limit");
      }
      throw new ServeFsError(403, "Forbidden static asset path");
    },
    listDirectory(relDir: string): WorkspaceEntry[] {
      assertOpen();
      const segments = normalizeRelPath(relDir, true);
      if (!segments) {
        throw new ServeFsError(400, `Invalid directory path: ${relDir}`);
      }
      if (isNestedAssetsSegments(segments)) {
        throw new ServeFsError(
          403,
          "Access to nested assets directory is forbidden",
        );
      }
      const normalized = segments.join("/");
      const res = ops.listDirEntries(rootHandle, normalized, assetsIdentity);
      if (res.kind === "notFound") {
        throw new ServeFsError(404, `Directory not found: ${normalized}`);
      }
      if (res.kind === "denied") {
        throw new ServeFsError(403, `Forbidden directory: ${normalized}`);
      }
      const entries: WorkspaceEntry[] = [];
      for (const raw of res.entries) {
        const entrySegs = [...segments, raw.name];
        if (isNestedAssetsSegments(entrySegs)) continue;
        if (raw.dirId && sameDirIdentity(raw.dirId, assetsIdentity)) continue;
        const entryPath = normalized ? `${normalized}/${raw.name}` : raw.name;
        if (raw.kind === "dir") {
          entries.push({ name: raw.name, path: entryPath, kind: "dir" });
        } else {
          entries.push({
            name: raw.name,
            path: entryPath,
            kind: "file",
            ...(raw.size !== undefined ? { size: raw.size } : {}),
            ...(raw.modifiedMs !== undefined
              ? { modifiedMs: raw.modifiedMs }
              : {}),
          });
        }
      }
      entries.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      });
      return entries;
    },
    readDocumentBytes,
    readDocumentText(relPath: string): string {
      const bytes = readDocumentBytes(relPath);
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new ServeFsError(400, `File is not valid UTF-8: ${relPath}`);
      }
    },
    async writeDocument(relPath, text, writeOptions) {
      assertOpen();
      if (readonly) {
        throw new ServeFsError(403, "workspace is read-only");
      }
      const segments = normalizeRelPath(relPath, false);
      if (!segments) {
        throw new ServeFsError(400, `Invalid path: ${relPath}`);
      }
      if (isNestedAssetsSegments(segments)) {
        throw new ServeFsError(
          403,
          "Access to nested assets directory is forbidden",
        );
      }
      const bytes = new TextEncoder().encode(text);
      if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
        throw new ServeFsError(413, "Document exceeds 32 MiB limit");
      }
      const normalized = segments.join("/");
      const res = await ops.writeFileAtomic(rootHandle, normalized, bytes, {
        createOnly: writeOptions?.createOnly === true,
        nestedAssetsPrefix: nestedAssetsRelPrefix,
        assetsIdentity,
      });
      if (res === "exists") {
        throw new ServeFsError(409, `file already exists: ${normalized}`);
      }
      if (res === "denied") {
        throw new ServeFsError(403, `Forbidden write target: ${normalized}`);
      }
    },
    allocateAutosavePath(name?: string | null): string {
      assertOpen();
      if (readonly) {
        throw new ServeFsError(403, "workspace is read-only");
      }
      const blockedRootEntry = nestedAssetsRelPrefix?.[0] ?? null;
      const isAvailable = (candidate: string): boolean => {
        if (blockedRootEntry !== null && candidate === blockedRootEntry) {
          return false;
        }
        if (allocatedAutosavePaths.has(candidate)) return false;
        return !ops.existsAtRoot(rootHandle, candidate);
      };
      const stem = name ? managedStem(name) : null;
      if (stem) {
        for (let index = 1; index < 10_000; index++) {
          const candidate =
            index === 1 ? `${stem}.jsonl` : `${stem}-${index}.jsonl`;
          if (isAvailable(candidate)) {
            allocatedAutosavePaths.add(candidate);
            return candidate;
          }
        }
      }
      while (true) {
        const nanos = process.hrtime.bigint();
        const candidate = `Untitled-${nanos}-${autosaveCounter++}.jsonl`;
        if (isAvailable(candidate)) {
          allocatedAutosavePaths.add(candidate);
          return candidate;
        }
      }
    },
    readAttachment(documentPath: string, relative: string): Uint8Array {
      assertOpen();
      const docSegs = normalizeRelPath(documentPath, false);
      const attSegs = normalizeAttachmentPath(relative);
      if (!docSegs || !attSegs) {
        throw new ServeFsError(400, "Invalid attachment path");
      }
      const combined = [...docSegs.slice(0, -1), ...attSegs];
      if (isNestedAssetsSegments(docSegs) || isNestedAssetsSegments(combined)) {
        throw new ServeFsError(
          403,
          "Access to nested assets directory is forbidden",
        );
      }
      const normalized = combined.join("/");
      const res = ops.openConfinedFileRead(rootHandle, normalized);
      if (res.kind === "ok") return res.bytes;
      if (res.kind === "notFound") {
        throw new ServeFsError(404, `Attachment not found: ${relative}`);
      }
      if (res.kind === "tooLarge") {
        throw new ServeFsError(413, "Attachment exceeds 32 MiB limit");
      }
      throw new ServeFsError(403, `Forbidden attachment path: ${relative}`);
    },
    async storeAttachment(documentPath, extension, bytes) {
      assertOpen();
      if (readonly) {
        throw new ServeFsError(403, "workspace is read-only");
      }
      const docSegs = normalizeRelPath(documentPath, false);
      if (!docSegs) {
        throw new ServeFsError(400, `Invalid document path: ${documentPath}`);
      }
      const ext = extension.toLowerCase();
      if (!ALLOWED_ATTACHMENT_EXTENSIONS.has(ext)) {
        throw new ServeFsError(
          400,
          `Unsupported attachment extension: ${extension}`,
        );
      }
      if (bytes.byteLength === 0) {
        throw new ServeFsError(400, "Attachment body must not be empty");
      }
      if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
        throw new ServeFsError(413, "Attachment exceeds 32 MiB limit");
      }
      const docDirSegs = docSegs.slice(0, -1);
      const leafName = `${sha256Hex(bytes)}.${ext}`;
      const combined = [...docDirSegs, "artifacts", leafName];
      if (
        isNestedAssetsSegments(docSegs) ||
        isNestedAssetsSegments(docDirSegs) ||
        isNestedAssetsSegments(combined)
      ) {
        throw new ServeFsError(
          403,
          "Access to nested assets directory is forbidden",
        );
      }
      const res = await ops.storeAttachmentAtomic(
        rootHandle,
        docDirSegs.join("/"),
        leafName,
        bytes,
        {
          nestedAssetsPrefix: nestedAssetsRelPrefix,
          assetsIdentity,
        },
      );
      if (res.kind === "ok") {
        return `artifacts/${leafName}`;
      }
      if (res.kind === "exists") {
        if (bytesEqual(res.existingBytes, bytes)) {
          return `artifacts/${leafName}`;
        }
        throw new ServeFsError(
          409,
          "Attachment hash collision with differing content",
        );
      }
      throw new ServeFsError(403, "Forbidden attachment target");
    },
    resolveWatchTarget(relPath: string): VerifiedWatchTarget {
      assertOpen();
      const segments = normalizeRelPath(relPath, false);
      if (!segments) {
        throw new ServeFsError(400, `Invalid watch path: ${relPath}`);
      }
      if (isNestedAssetsSegments(segments)) {
        throw new ServeFsError(
          403,
          "Watching nested assets directory is forbidden",
        );
      }
      const normalized = segments.join("/");
      const parentSegs = segments.slice(0, -1);
      const parentRel = parentSegs.join("/");
      const leafName = segments[segments.length - 1] as string;

      // Step 1: open and verify parent directory from pinned root_fd.
      const parent = ops.openConfinedDir(rootHandle, parentRel);
      if (parent.kind === "notFound") {
        throw new ServeFsError(404, `Parent directory not found: ${parentRel}`);
      }
      if (
        parent.kind === "denied" ||
        sameDirIdentity(parent.dirId, assetsIdentity)
      ) {
        if (parent.kind === "ok") ops.closeHandle(parent.handle);
        throw new ServeFsError(403, `Forbidden watch parent: ${parentRel}`);
      }

      // Step 2: open single-segment leaf directly on THAT verified parent handle.
      let leafProbe:
        | { readonly kind: "present"; readonly bytes: Uint8Array }
        | { readonly kind: "deleted" }
        | { readonly kind: "leafDenied" };
      try {
        leafProbe = ops.probeLeafInParent(parent.handle, parentRel, leafName);
      } finally {
        ops.closeHandle(parent.handle);
      }

      // Step 3: re-verify parent from root_fd still matches dirId.
      const recheck = ops.openConfinedDir(rootHandle, parentRel);
      if (recheck.kind === "ok") ops.closeHandle(recheck.handle);
      if (
        recheck.kind !== "ok" ||
        sameDirIdentity(recheck.dirId, assetsIdentity) ||
        !sameDirIdentity(recheck.dirId, parent.dirId)
      ) {
        throw new ServeFsError(
          403,
          `Watch parent changed during verification: ${parentRel}`,
        );
      }

      if (leafProbe.kind === "leafDenied") {
        throw new ServeFsError(403, `Forbidden watch target: ${normalized}`);
      }

      return {
        relPath: normalized,
        parentRel,
        dirId: parent.dirId,
        initialProbe: leafProbe,
      };
    },
    probeWatchedFile(
      relPath: string,
      expectedParentDirId: DirIdentity,
    ): WatchReadProbe {
      if (closed) return { kind: "parentDenied" };
      const segments = normalizeRelPath(relPath, false);
      if (!segments) return { kind: "parentDenied" };
      const parentSegs = segments.slice(0, -1);
      if (isNestedAssetsSegments(parentSegs)) return { kind: "parentDenied" };
      const parentRel = parentSegs.join("/");
      const leafName = segments[segments.length - 1] as string;

      // Step 1: open parent from root_fd and verify expectedParentDirId.
      const parent = ops.openConfinedDir(rootHandle, parentRel);
      if (parent.kind !== "ok") return { kind: "parentDenied" };
      if (
        sameDirIdentity(parent.dirId, assetsIdentity) ||
        !sameDirIdentity(parent.dirId, expectedParentDirId)
      ) {
        ops.closeHandle(parent.handle);
        return { kind: "parentDenied" };
      }

      // Step 2: open single-segment leaf directly on verified parent handle.
      let leafResult:
        | { readonly kind: "present"; readonly bytes: Uint8Array }
        | { readonly kind: "deleted" }
        | { readonly kind: "leafDenied" };
      try {
        if (isNestedAssetsSegments(segments)) {
          leafResult = { kind: "leafDenied" };
        } else {
          leafResult = ops.probeLeafInParent(
            parent.handle,
            parentRel,
            leafName,
          );
        }
      } finally {
        ops.closeHandle(parent.handle);
      }

      // Step 3: unconditionally revalidate parent from root_fd BEFORE classifying Step 2.
      const recheck = ops.openConfinedDir(rootHandle, parentRel);
      if (recheck.kind === "ok") ops.closeHandle(recheck.handle);
      if (
        recheck.kind !== "ok" ||
        sameDirIdentity(recheck.dirId, assetsIdentity) ||
        !sameDirIdentity(recheck.dirId, expectedParentDirId)
      ) {
        return { kind: "parentDenied" };
      }

      return leafResult;
    },
    listRecent(): RecentEntry[] {
      return [...recent];
    },
    addRecent(relPath: string): RecentEntry[] {
      const segments = normalizeRelPath(relPath, false);
      if (!segments) {
        throw new ServeFsError(400, `Invalid path: ${relPath}`);
      }
      if (isNestedAssetsSegments(segments)) {
        throw new ServeFsError(
          403,
          "Access to nested assets directory is forbidden",
        );
      }
      const normalized = segments.join("/");
      const existingIdx = recent.findIndex((e) => e.path === normalized);
      if (existingIdx >= 0) recent.splice(existingIdx, 1);
      recent.unshift({ path: normalized, openedAtMs: Date.now() });
      if (recent.length > MAX_RECENT_ENTRIES) {
        recent.length = MAX_RECENT_ENTRIES;
      }
      return [...recent];
    },
    removeRecent(relPath: string): RecentEntry[] {
      const segments = normalizeRelPath(relPath, false);
      if (!segments) {
        throw new ServeFsError(400, `Invalid path: ${relPath}`);
      }
      const normalized = segments.join("/");
      const idx = recent.findIndex((e) => e.path === normalized);
      if (idx >= 0) recent.splice(idx, 1);
      return [...recent];
    },
    close(): void {
      if (closed) return;
      closed = true;
      if (assetsHandle !== null) {
        ops.closeHandle(assetsHandle);
        assetsHandle = null;
      }
      ops.closeHandle(rootHandle);
    },
  };
}
