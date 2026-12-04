import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createDefaultDirFdOps,
  createServeWorkspaceFs,
  ServeFsError,
} from "./serve-fs";

function withTempDir<T>(fn: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(path.join(tmpdir(), "nodetto-serve-fs-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      rmSync(dir, { recursive: true, force: true });
    });
}

function writeSpaFixture(assetsDir: string): void {
  mkdirSync(path.join(assetsDir, "assets"), { recursive: true });
  writeFileSync(
    path.join(assetsDir, "index.html"),
    '<!doctype html><link rel="stylesheet" href="/assets/app.css"><script type="module" src="/assets/app.js"></script>',
  );
  writeFileSync(
    path.join(assetsDir, "assets", "app.js"),
    'import "./chunk.js"; const wasm = "/assets/manifold-test.wasm"; console.log(wasm);',
  );
  writeFileSync(
    path.join(assetsDir, "assets", "chunk.js"),
    "export const ok = true;",
  );
  writeFileSync(
    path.join(assetsDir, "assets", "manifold-test.wasm"),
    new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
  );
  writeFileSync(
    path.join(assetsDir, "assets", "app.css"),
    "body { color: #111; }",
  );
}

function expectFsError(
  fn: () => unknown,
  status: ServeFsError["status"],
): ServeFsError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ServeFsError);
    const fsErr = err as ServeFsError;
    expect(fsErr.status).toBe(status);
    return fsErr;
  }
  throw new Error(`Expected ServeFsError(${status}) but succeeded`);
}

async function expectFsErrorAsync(
  fn: () => Promise<unknown>,
  status: ServeFsError["status"],
): Promise<ServeFsError> {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ServeFsError);
    const fsErr = err as ServeFsError;
    expect(fsErr.status).toBe(status);
    return fsErr;
  }
  throw new Error(`Expected ServeFsError(${status}) but succeeded`);
}

test("ancestor swapped to symlink targeting outside sentinel right before commit fails 403 and leaves sentinel untouched", async () => {
  await withTempDir(async (base) => {
    const ws = path.join(base, "ws");
    const assets = path.join(base, "assets");
    const outside = path.join(base, "outside");
    mkdirSync(path.join(ws, "nested"), { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeSpaFixture(assets);
    const sentinel = path.join(outside, "doc.jsonl");
    writeFileSync(sentinel, "ORIGINAL-SENTINEL");

    const ops = createDefaultDirFdOps({
      beforeWriteCommit() {
        rmSync(path.join(ws, "nested"), { recursive: true, force: true });
        symlinkSync(outside, path.join(ws, "nested"));
      },
    });
    const fs = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: assets,
      initialFile: null,
      ops,
    });
    try {
      await expectFsErrorAsync(
        () => fs.writeDocument("nested/doc.jsonl", "ATTACKER"),
        403,
      );
      expect(readFileSync(sentinel, "utf8")).toBe("ORIGINAL-SENTINEL");
      expect(
        readdirSync(ws).filter((n) => n.startsWith(".nodetto-tmp-")),
      ).toEqual([]);
    } finally {
      fs.close();
    }
  });
});

test("outside-workspace relocation of nested/ right before commit fails 403 and preserves relocated dir 100% unchanged", async () => {
  await withTempDir(async (base) => {
    const ws = path.join(base, "ws");
    const assets = path.join(base, "assets");
    const relocated = path.join(base, "relocated-nested");
    mkdirSync(path.join(ws, "nested"), { recursive: true });
    writeFileSync(path.join(ws, "nested", "keep.jsonl"), "KEEP");
    writeSpaFixture(assets);

    const ops = createDefaultDirFdOps({
      beforeWriteCommit() {
        renameSync(path.join(ws, "nested"), relocated);
      },
    });
    const fs = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: assets,
      initialFile: null,
      ops,
    });
    try {
      await expectFsErrorAsync(
        () => fs.writeDocument("nested/new.jsonl", "PAYLOAD"),
        403,
      );
      expect(readdirSync(relocated)).toEqual(["keep.jsonl"]);
      expect(readFileSync(path.join(relocated, "keep.jsonl"), "utf8")).toBe(
        "KEEP",
      );
      expect(
        readdirSync(ws).filter((n) => n.startsWith(".nodetto-tmp-")),
      ).toEqual([]);
    } finally {
      fs.close();
    }
  });
});

test("sibling-doc-dir and outside-workspace attachment relocations fail 403 with zero temp leaks; normal store + collisions work", async () => {
  await withTempDir(async (base) => {
    const ws = path.join(base, "ws");
    const assets = path.join(base, "assets");
    mkdirSync(path.join(ws, "docA", "artifacts"), { recursive: true });
    mkdirSync(path.join(ws, "docB"), { recursive: true });
    writeFileSync(path.join(ws, "docA", "a.jsonl"), "{}");
    writeFileSync(path.join(ws, "docB", "b.jsonl"), "{}");
    writeSpaFixture(assets);

    // 1. Sibling-document-directory relocation (docA/artifacts -> docB/artifacts)
    const opsSibling = createDefaultDirFdOps({
      beforeAttachmentCommit() {
        renameSync(
          path.join(ws, "docA", "artifacts"),
          path.join(ws, "docB", "artifacts"),
        );
      },
    });
    const fs1 = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: assets,
      initialFile: null,
      ops: opsSibling,
    });
    try {
      await expectFsErrorAsync(
        () =>
          fs1.storeAttachment("docA/a.jsonl", "png", new Uint8Array([1, 2, 3])),
        403,
      );
      expect(readdirSync(path.join(ws, "docB", "artifacts"))).toEqual([]);
      expect(
        readdirSync(ws).filter((n) => n.startsWith(".nodetto-tmp-")),
      ).toEqual([]);
    } finally {
      fs1.close();
    }

    // 2. Outside-workspace relocation of docA itself
    const outsideDocA = path.join(base, "outside-docA");
    mkdirSync(path.join(ws, "docA", "artifacts"), { recursive: true });
    const opsOutside = createDefaultDirFdOps({
      beforeAttachmentCommit() {
        renameSync(path.join(ws, "docA"), outsideDocA);
      },
    });
    const fs2 = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: assets,
      initialFile: null,
      ops: opsOutside,
    });
    try {
      await expectFsErrorAsync(
        () =>
          fs2.storeAttachment("docA/a.jsonl", "png", new Uint8Array([4, 5, 6])),
        403,
      );
      expect(readdirSync(path.join(outsideDocA, "artifacts"))).toEqual([]);
      expect(
        readdirSync(ws).filter((n) => n.startsWith(".nodetto-tmp-")),
      ).toEqual([]);
    } finally {
      fs2.close();
    }

    // 3. Ordinary store, read round-trip, identical 200 collision, differing 409 collision
    mkdirSync(path.join(ws, "docC"), { recursive: true });
    const fs3 = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: assets,
      initialFile: null,
    });
    try {
      const data = new Uint8Array([10, 20, 30, 40]);
      const rel = await fs3.storeAttachment("docC/c.jsonl", "png", data);
      const expectedHex = createHash("sha256").update(data).digest("hex");
      expect(rel).toBe(`artifacts/${expectedHex}.png`);
      expect(fs3.readAttachment("docC/c.jsonl", rel)).toEqual(data);
      // Identical bytes -> succeeds returning same path
      expect(await fs3.storeAttachment("docC/c.jsonl", "png", data)).toBe(rel);
      // Simulate hash collision with differing bytes at the exact artifact path -> 409
      writeFileSync(
        path.join(ws, "docC", "artifacts", `${expectedHex}.png`),
        new Uint8Array([99, 99, 99]),
      );
      await expectFsErrorAsync(
        () => fs3.storeAttachment("docC/c.jsonl", "png", data),
        409,
      );
    } finally {
      fs3.close();
    }
  });
});

test("root-overlap topology: equal roots and asset-ancestor (including symlink aliases) fail closed at startup", async () => {
  await withTempDir((base) => {
    const ws = path.join(base, "ws");
    const subWs = path.join(ws, "sub");
    const alias = path.join(base, "ws-alias");
    mkdirSync(subWs, { recursive: true });
    writeSpaFixture(ws);
    symlinkSync(ws, alias);

    // Equal roots
    expectFsError(
      () =>
        createServeWorkspaceFs({
          workspaceRoot: ws,
          assetsDir: ws,
          initialFile: null,
        }),
      403,
    );
    // Equal via symlink alias
    expectFsError(
      () =>
        createServeWorkspaceFs({
          workspaceRoot: ws,
          assetsDir: alias,
          initialFile: null,
        }),
      403,
    );
    // Asset root contains workspace
    expectFsError(
      () =>
        createServeWorkspaceFs({
          workspaceRoot: subWs,
          assetsDir: ws,
          initialFile: null,
        }),
      403,
    );
    // Asset root contains workspace via symlink alias
    expectFsError(
      () =>
        createServeWorkspaceFs({
          workspaceRoot: subWs,
          assetsDir: alias,
          initialFile: null,
        }),
      403,
    );
  });
});

test("nested assetsDir: immutable reference-graph snapshot, trust pin across restart, tamper fail-closed, readonly zero-write, and pre-commit relocation into nested assets", async () => {
  await withTempDir(async (base) => {
    const ws = path.join(base, "ws");
    const nestedAssets = path.join(ws, "apps", "desktop", "dist");
    const trustDir = path.join(base, "trust");
    mkdirSync(path.join(ws, "apps", "desktop"), { recursive: true });
    mkdirSync(path.join(ws, "docs"), { recursive: true });
    writeFileSync(path.join(ws, "docs", "diagram.jsonl"), '{"ok":true}\n');
    writeSpaFixture(nestedAssets);
    // Unreferenced files placed inside nestedAssets
    writeFileSync(
      path.join(nestedAssets, "assets", "private.svg"),
      "<svg>secret</svg>",
    );
    mkdirSync(path.join(nestedAssets, "nested"), { recursive: true });
    writeFileSync(path.join(nestedAssets, "nested", "doc.jsonl"), "secret");
    writeFileSync(
      path.join(nestedAssets, "nested", "evil.js"),
      "alert('evil')",
    );

    // Run 1 (writable): creates trust pin outside workspace
    const run1 = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: nestedAssets,
      initialFile: null,
      trustDir,
    });
    const originalAppJs = run1.readStaticAsset("assets/app.js").bytes;
    try {
      expect(run1.nestedAssetsRelPrefix).toEqual(["apps", "desktop", "dist"]);
      // Referenced SPA assets serve cleanly
      expect(
        new TextDecoder().decode(run1.readStaticAsset("index.html").bytes),
      ).toContain("/assets/app.js");
      expect(
        new TextDecoder().decode(run1.readStaticAsset("assets/chunk.js").bytes),
      ).toContain("ok = true");
      expect(
        run1.readStaticAsset("assets/manifold-test.wasm").contentType,
      ).toBe("application/wasm");
      expect(run1.readStaticAsset("assets/app.css").contentType).toBe(
        "text/css; charset=utf-8",
      );
      // Unreferenced files return 404
      expectFsError(() => run1.readStaticAsset("assets/private.svg"), 404);
      expectFsError(() => run1.readStaticAsset("nested/doc.jsonl"), 404);
      expectFsError(() => run1.readStaticAsset("nested/evil.js"), 404);

      // Workspace operations targeting nestedAssetsRelPrefix fail 403
      expectFsError(
        () => run1.readDocumentText("apps/desktop/dist/index.html"),
        403,
      );
      await expectFsErrorAsync(
        () => run1.writeDocument("apps/desktop/dist/pwn.jsonl", "{}"),
        403,
      );
      await expectFsErrorAsync(
        () =>
          run1.storeAttachment(
            "apps/desktop/dist/a.jsonl",
            "png",
            new Uint8Array([1]),
          ),
        403,
      );
      expectFsError(
        () => run1.resolveWatchTarget("apps/desktop/dist/index.html"),
        403,
      );
      expectFsError(() => run1.listDirectory("apps/desktop/dist"), 403);
      // Parent directory listing omits nested assets entry
      expect(run1.listDirectory("apps/desktop")).toEqual([]);
      // Ordinary writes outside nestedAssetsRelPrefix succeed
      await run1.writeDocument("docs/ok.jsonl", '{"written":true}\n');
      expect(run1.readDocumentText("docs/ok.jsonl")).toBe('{"written":true}\n');

      // Replace referenced assets/app.js on disk while Run 1 is still alive:
      // Run 1 MUST still serve the original verified bytes from immutable snapshot
      writeFileSync(
        path.join(nestedAssets, "assets", "app.js"),
        "// TAMPERED BYTES",
      );
      expect(run1.readStaticAsset("assets/app.js").bytes).toEqual(
        originalAppJs,
      );
    } finally {
      run1.close();
    }

    // Restart with tampered assets/app.js -> fails closed in BOTH writable and readonly modes
    const pinFilesBefore = readdirSync(trustDir);
    const pinContentBefore = readFileSync(
      path.join(trustDir, pinFilesBefore[0] as string),
      "utf8",
    );
    expectFsError(
      () =>
        createServeWorkspaceFs({
          workspaceRoot: ws,
          assetsDir: nestedAssets,
          initialFile: null,
          trustDir,
        }),
      403,
    );
    expectFsError(
      () =>
        createServeWorkspaceFs({
          workspaceRoot: ws,
          assetsDir: nestedAssets,
          initialFile: null,
          readonly: true,
          trustDir,
        }),
      403,
    );
    expect(readdirSync(trustDir)).toEqual(pinFilesBefore);
    expect(
      readFileSync(path.join(trustDir, pinFilesBefore[0] as string), "utf8"),
    ).toBe(pinContentBefore);

    // Restore original assets/app.js -> clean Run 2 succeeds and still excludes unreferenced files
    writeFileSync(path.join(nestedAssets, "assets", "app.js"), originalAppJs);
    const run2 = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: nestedAssets,
      initialFile: null,
      trustDir,
    });
    try {
      expect(run2.readStaticAsset("assets/app.js").bytes).toEqual(
        originalAppJs,
      );
      expectFsError(() => run2.readStaticAsset("assets/private.svg"), 404);
      expectFsError(() => run2.readStaticAsset("nested/doc.jsonl"), 404);
      expectFsError(() => run2.readStaticAsset("nested/evil.js"), 404);
    } finally {
      run2.close();
    }

    // Pre-commit relocation into nested assets fails 403 and leaves assetsDir untouched
    mkdirSync(path.join(ws, "movable"), { recursive: true });
    const opsRelocIntoAssets = createDefaultDirFdOps({
      beforeWriteCommit() {
        rmSync(path.join(ws, "movable"), { recursive: true, force: true });
        symlinkSync(nestedAssets, path.join(ws, "movable"));
      },
    });
    const runReloc = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: nestedAssets,
      initialFile: null,
      trustDir,
      ops: opsRelocIntoAssets,
    });
    try {
      await expectFsErrorAsync(
        () => runReloc.writeDocument("movable/injected.js", "evil()"),
        403,
      );
      expect(existsSync(path.join(nestedAssets, "injected.js"))).toBe(false);
      expect(
        readdirSync(ws).filter((n) => n.startsWith(".nodetto-tmp-")),
      ).toEqual([]);
    } finally {
      runReloc.close();
    }

    // Readonly first-start zero-write checks: absent, empty, and 0500 read-only trustDir
    const absentTrust = path.join(base, "absent-trust");
    const roAbsent = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: nestedAssets,
      initialFile: null,
      readonly: true,
      trustDir: absentTrust,
    });
    try {
      expect(existsSync(absentTrust)).toBe(false);
      expect(roAbsent.readStaticAsset("assets/app.js").bytes).toEqual(
        originalAppJs,
      );
      expectFsError(() => roAbsent.readStaticAsset("assets/private.svg"), 404);
    } finally {
      roAbsent.close();
    }

    const emptyTrust = path.join(base, "empty-trust");
    mkdirSync(emptyTrust);
    const roEmpty = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: nestedAssets,
      initialFile: null,
      readonly: true,
      trustDir: emptyTrust,
    });
    try {
      expect(readdirSync(emptyTrust)).toEqual([]);
      expect(roEmpty.readStaticAsset("assets/app.js").bytes).toEqual(
        originalAppJs,
      );
    } finally {
      roEmpty.close();
    }

    const roDirTrust = path.join(base, "ro-trust");
    mkdirSync(roDirTrust, { mode: 0o500 });
    try {
      const roUnwritable = createServeWorkspaceFs({
        workspaceRoot: ws,
        assetsDir: nestedAssets,
        initialFile: null,
        readonly: true,
        trustDir: roDirTrust,
      });
      try {
        expect(readdirSync(roDirTrust)).toEqual([]);
        expect(roUnwritable.readStaticAsset("assets/app.js").bytes).toEqual(
          originalAppJs,
        );
      } finally {
        roUnwritable.close();
      }
    } finally {
      chmodSync(roDirTrust, 0o700);
    }

    // Explicit trustDir inside workspaceRoot fails closed in BOTH writable and readonly modes (zero writes)
    const insideTrust = path.join(ws, "bad-trust");
    expectFsError(
      () =>
        createServeWorkspaceFs({
          workspaceRoot: ws,
          assetsDir: nestedAssets,
          initialFile: null,
          readonly: true,
          trustDir: insideTrust,
        }),
      403,
    );
    expect(existsSync(insideTrust)).toBe(false);
  });
});

test("confined watch helpers: symlink rejection, parent-to-leaf replacement race, genuine deletion, and leaf EACCES under valid parent", async () => {
  await withTempDir((base) => {
    const ws = path.join(base, "ws");
    const assets = path.join(base, "assets");
    mkdirSync(path.join(ws, "dir"), { recursive: true });
    mkdirSync(path.join(ws, "replacement"), { recursive: true });
    writeFileSync(path.join(ws, "dir", "a.jsonl"), "ORIGINAL-A");
    writeFileSync(path.join(ws, "dir", "b.jsonl"), "ORIGINAL-B");
    writeFileSync(path.join(ws, "replacement", "a.jsonl"), "REPLACEMENT-A");
    symlinkSync(path.join(ws, "dir"), path.join(ws, "sym-dir"));
    symlinkSync(
      path.join(ws, "dir", "b.jsonl"),
      path.join(ws, "dir", "sym-leaf.jsonl"),
    );
    writeSpaFixture(assets);

    const fs = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: assets,
      initialFile: null,
    });
    try {
      // Symlink parent and symlink leaf rejected with 403
      expectFsError(() => fs.resolveWatchTarget("sym-dir/a.jsonl"), 403);
      expectFsError(() => fs.resolveWatchTarget("dir/sym-leaf.jsonl"), 403);

      const target = fs.resolveWatchTarget("dir/a.jsonl");
      expect(target.relPath).toBe("dir/a.jsonl");
      expect(target.parentRel).toBe("dir");
      expect(target.initialProbe.kind).toBe("present");

      // Genuine missing leaf -> deleted
      rmSync(path.join(ws, "dir", "a.jsonl"));
      expect(fs.probeWatchedFile("dir/a.jsonl", target.dirId)).toEqual({
        kind: "deleted",
      });

      // Unreadable leaf (EACCES) under valid parent -> leafDenied (NOT parentDenied!)
      writeFileSync(path.join(ws, "dir", "a.jsonl"), "LOCKED");
      chmodSync(path.join(ws, "dir", "a.jsonl"), 0o000);
      try {
        expect(fs.probeWatchedFile("dir/a.jsonl", target.dirId)).toEqual({
          kind: "leafDenied",
        });
      } finally {
        chmodSync(path.join(ws, "dir", "a.jsonl"), 0o644);
      }

      // Symlink leaf under valid parent -> leafDenied
      expect(fs.probeWatchedFile("dir/sym-leaf.jsonl", target.dirId)).toEqual({
        kind: "leafDenied",
      });
    } finally {
      fs.close();
    }

    // Intervening parent replacement between Step 1 (parent validation) and Step 2 (leaf open)
    // in BOTH resolveWatchTarget and probeWatchedFile
    let shouldSwap = false;
    const opsRace = createDefaultDirFdOps({
      beforeWatchLeafOpen() {
        if (!shouldSwap) return;
        shouldSwap = false;
        renameSync(path.join(ws, "dir"), path.join(ws, "dir-old"));
        renameSync(path.join(ws, "replacement"), path.join(ws, "dir"));
      },
    });
    const fsRace = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: assets,
      initialFile: null,
      ops: opsRace,
    });
    try {
      const targetBefore = fsRace.resolveWatchTarget("dir/a.jsonl");
      shouldSwap = true;
      const probeRes = fsRace.probeWatchedFile(
        "dir/a.jsonl",
        targetBefore.dirId,
      );
      expect(probeRes).toEqual({ kind: "parentDenied" });

      // Swap back for resolveWatchTarget race test
      renameSync(path.join(ws, "dir"), path.join(ws, "replacement"));
      renameSync(path.join(ws, "dir-old"), path.join(ws, "dir"));

      shouldSwap = true;
      expectFsError(() => fsRace.resolveWatchTarget("dir/a.jsonl"), 403);
    } finally {
      fsRace.close();
    }
  });
});

test("consecutive and overlapping root listings return identical sorted entries; dangling symlink, sibling attachment symlink, createOnly 409, autosave, and recent work", async () => {
  await withTempDir(async (base) => {
    const ws = path.join(base, "ws");
    const assets = path.join(base, "assets");
    mkdirSync(path.join(ws, "zeta"), { recursive: true });
    mkdirSync(path.join(ws, "alpha"), { recursive: true });
    mkdirSync(path.join(ws, "docA", "artifacts"), { recursive: true });
    mkdirSync(path.join(ws, "docB"), { recursive: true });
    writeFileSync(path.join(ws, "b.jsonl"), "B");
    writeFileSync(path.join(ws, "a.jsonl"), "A");
    writeFileSync(path.join(ws, ".hidden"), "H");
    writeFileSync(path.join(ws, "docB", "secret.png"), "SECRET");
    symlinkSync(
      path.join(ws, "nonexistent.jsonl"),
      path.join(ws, "dangling.jsonl"),
    );
    symlinkSync(
      path.join(ws, "docB", "secret.png"),
      path.join(ws, "docA", "artifacts", "escape.png"),
    );
    writeSpaFixture(assets);

    const fs = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: assets,
      initialFile: "a.jsonl",
    });
    try {
      // Consecutive & overlapping root listings
      const list1 = fs.listDirectory("");
      const list2 = fs.listDirectory("");
      expect(list1).toEqual(list2);
      expect(list1.map((e) => `${e.kind}:${e.name}`)).toEqual([
        "dir:alpha",
        "dir:docA",
        "dir:docB",
        "dir:zeta",
        "file:a.jsonl",
        "file:b.jsonl",
      ]);

      // Dangling leaf symlink -> 403 on read and write
      expectFsError(() => fs.readDocumentText("dangling.jsonl"), 403);
      await expectFsErrorAsync(
        () => fs.writeDocument("dangling.jsonl", "NOPE"),
        403,
      );

      // Attachment symlink into sibling doc dir -> 403
      expectFsError(
        () => fs.readAttachment("docA/a.jsonl", "artifacts/escape.png"),
        403,
      );

      // createOnly: true collision -> 409 preserving competing file bytes
      await expectFsErrorAsync(
        () => fs.writeDocument("a.jsonl", "OVERWRITE", { createOnly: true }),
        409,
      );
      expect(fs.readDocumentText("a.jsonl")).toBe("A");

      // createOnly: true to free path succeeds
      await fs.writeDocument("fresh.jsonl", "FRESH", { createOnly: true });
      expect(fs.readDocumentText("fresh.jsonl")).toBe("FRESH");

      // allocateAutosavePath does not create file on disk and avoids collisions
      const auto1 = fs.allocateAutosavePath("a.jsonl");
      expect(auto1).toBe("a-2.jsonl");
      expect(existsSync(path.join(ws, auto1))).toBe(false);
      const auto2 = fs.allocateAutosavePath("a.jsonl");
      expect(auto2).toBe("a-3.jsonl");

      // Recent list seeded with initialFile, deduplicated, capped at 10
      expect(fs.listRecent().map((r) => r.path)).toEqual(["a.jsonl"]);
      for (let i = 1; i <= 12; i++) {
        fs.addRecent(`doc-${i}.jsonl`);
      }
      expect(fs.listRecent().length).toBe(10);
      expect(fs.listRecent()[0]?.path).toBe("doc-12.jsonl");
      fs.removeRecent("doc-12.jsonl");
      expect(fs.listRecent()[0]?.path).toBe("doc-11.jsonl");
    } finally {
      fs.close();
    }
  });
});

test("readonly ServeWorkspaceFs rejects writeDocument, allocateAutosavePath, and storeAttachment with 403", async () => {
  await withTempDir(async (base) => {
    const ws = path.join(base, "ws");
    const assets = path.join(base, "assets");
    mkdirSync(ws, { recursive: true });
    writeSpaFixture(assets);

    const fs = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: assets,
      initialFile: null,
      readonly: true,
    });
    try {
      const writeErr = await expectFsErrorAsync(
        () => fs.writeDocument("a.jsonl", "{}"),
        403,
      );
      expect(writeErr.message).toBe("workspace is read-only");
      const autoErr = expectFsError(() => fs.allocateAutosavePath("a"), 403);
      expect(autoErr.message).toBe("workspace is read-only");
      const attErr = await expectFsErrorAsync(
        () => fs.storeAttachment("a.jsonl", "png", new Uint8Array([1, 2, 3])),
        403,
      );
      expect(attErr.message).toBe("workspace is read-only");
    } finally {
      fs.close();
    }
  });
});

test("createServeWorkspaceFs closes opened handles when getDirIdentity throws", async () => {
  await withTempDir((base) => {
    const ws = path.join(base, "ws");
    const assets = path.join(base, "assets");
    mkdirSync(ws, { recursive: true });
    writeSpaFixture(assets);

    const baseOps = createDefaultDirFdOps();
    const opened: Array<number | bigint> = [];
    const closed: Array<number | bigint> = [];
    const failingOps = {
      ...baseOps,
      openRootDir(absPath: string) {
        const h = baseOps.openRootDir(absPath);
        opened.push(h);
        return h;
      },
      closeHandle(handle: number | bigint) {
        closed.push(handle);
        baseOps.closeHandle(handle);
      },
      getDirIdentity() {
        throw new Error("simulated identity failure");
      },
    };

    expect(() =>
      createServeWorkspaceFs({
        workspaceRoot: ws,
        assetsDir: assets,
        initialFile: null,
        ops: failingOps,
      }),
    ).toThrow("simulated identity failure");
    expect(opened.length).toBe(2);
    expect(closed.sort()).toEqual([...opened].sort());
  });
});

test("addRecent and initialFile reject paths inside nestedAssetsRelPrefix", async () => {
  await withTempDir((base) => {
    const ws = path.join(base, "ws");
    const nestedAssets = path.join(ws, "dist");
    const trustDir = path.join(base, "trust");
    mkdirSync(ws, { recursive: true });
    writeSpaFixture(nestedAssets);

    expectFsError(
      () =>
        createServeWorkspaceFs({
          workspaceRoot: ws,
          assetsDir: nestedAssets,
          initialFile: "dist/index.html",
          trustDir,
        }),
      403,
    );

    const fs = createServeWorkspaceFs({
      workspaceRoot: ws,
      assetsDir: nestedAssets,
      initialFile: null,
      trustDir,
    });
    try {
      expectFsError(() => fs.addRecent("dist/index.html"), 403);
      expectFsError(() => fs.addRecent("dist/assets/app.js"), 403);
      expect(fs.listRecent()).toEqual([]);
    } finally {
      fs.close();
    }
  });
});
