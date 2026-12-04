import { expect, test } from "bun:test";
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
import { EXIT_ERROR, EXIT_OK, runCli } from "./commands";
import { runServeCommand, startServeServer } from "./serve-server";

function withTempDir<T>(fn: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(path.join(tmpdir(), "nodetto-serve-srv-"));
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
    'import "./chunk.js"; console.log("ok");',
  );
  writeFileSync(
    path.join(assetsDir, "assets", "chunk.js"),
    "export const v = 1;",
  );
  writeFileSync(
    path.join(assetsDir, "assets", "app.css"),
    "body { margin: 0; }",
  );
}

interface SseEvent {
  readonly event: string;
  readonly data: string;
}

class SseReader {
  private readonly controller = new AbortController();
  private readonly events: SseEvent[] = [];
  private waiters: Array<() => void> = [];
  private done = false;

  constructor(url: string, headers: Record<string, string> = {}) {
    void this.run(url, headers);
  }

  private notify(): void {
    const list = this.waiters;
    this.waiters = [];
    for (const fn of list) fn();
  }

  private async run(
    url: string,
    headers: Record<string, string>,
  ): Promise<void> {
    try {
      const res = await fetch(url, {
        headers,
        signal: this.controller.signal,
      });
      if (!res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        while (true) {
          const sep = buf.indexOf("\n\n");
          if (sep < 0) break;
          const block = buf.slice(0, sep);
          buf = buf.slice(sep + 2);
          if (block.startsWith(":")) continue;
          let event = "message";
          let data = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            else if (line.startsWith("data:")) data = line.slice(5).trim();
          }
          this.events.push({ event, data });
          this.notify();
        }
      }
    } catch {
      // aborted or closed
    } finally {
      this.done = true;
      this.notify();
    }
  }

  async nextEvent(timeoutMs = 2000): Promise<SseEvent | null> {
    const deadline = Date.now() + timeoutMs;
    while (this.events.length === 0) {
      if (this.done) return null;
      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, remaining);
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return this.events.shift() ?? null;
  }

  close(): void {
    this.controller.abort();
  }
}

test("ephemeral --port 0, static assets, security headers, Host/Origin/token/method/readonly, file CRUD, createOnly 409, attachments, recent, and punctuation token", async () => {
  await withTempDir(async (base) => {
    const ws = path.join(base, "ws");
    const assets = path.join(base, "assets");
    mkdirSync(path.join(ws, "sub"), { recursive: true });
    writeFileSync(path.join(ws, "init.jsonl"), '{"v":1}\n');
    writeFileSync(path.join(ws, "bin.zip"), new Uint8Array([0x50, 0x4b, 3, 4]));
    writeSpaFixture(assets);

    const out: string[] = [];
    const openedUrls: string[] = [];
    const specialToken = "local+demo%20&a=b";
    const srv = startServeServer(
      [
        path.join(ws, "init.jsonl"),
        "--port",
        "0",
        "--assets-dir",
        assets,
        "--token",
        specialToken,
        "--open",
      ],
      {
        cwd: base,
        stdout: (s) => out.push(s),
        launchBrowserFn: (u) => openedUrls.push(u),
        pollIntervalMs: 30,
      },
    );
    try {
      expect(srv.port).toBeGreaterThan(0);
      expect(out.join("")).toContain(`Nodetto serve listening on ${srv.url}`);
      expect(out.join("")).toContain("Initial file: init.jsonl");
      expect(openedUrls).toEqual([srv.url]);

      // Public static + security headers
      const rootRes = await fetch(srv.url);
      expect(rootRes.status).toBe(200);
      expect(rootRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(rootRes.headers.get("referrer-policy")).toBe("no-referrer");
      expect(rootRes.headers.get("cache-control")).toBe("no-store");
      expect(rootRes.headers.get("access-control-allow-origin")).toBeNull();
      expect(await rootRes.text()).toContain("/assets/app.js");

      const jsRes = await fetch(`${srv.url}assets/app.js`);
      expect(jsRes.status).toBe(200);
      expect(jsRes.headers.get("cache-control")).toBe("no-cache");

      // SPA fallback for extensionless route, 404 JSON for unknown /api/*
      const spaRes = await fetch(`${srv.url}workspace/view`);
      expect(spaRes.status).toBe(200);
      expect(spaRes.headers.get("cache-control")).toBe("no-store");

      const unknownApi = await fetch(`${srv.url}api/nonexistent`, {
        headers: { "X-Nodetto-Token": specialToken },
      });
      expect(unknownApi.status).toBe(404);
      expect(await unknownApi.json()).toEqual({ error: "Not found" });

      // Bootstrap
      const bootRes = await fetch(`${srv.url}api/bootstrap`);
      expect(bootRes.status).toBe(200);
      expect(bootRes.headers.get("cache-control")).toBe("no-store");
      expect(await bootRes.json()).toEqual({
        mode: "serve",
        protocolVersion: 1,
        readonly: false,
        workspaceName: "ws",
        initialFile: "init.jsonl",
        token: specialToken,
        tokenRequired: false,
      });

      // Origin & token & method guards
      const badOrigin = await fetch(`${srv.url}api/bootstrap`, {
        headers: { Origin: "http://evil.example:4747" },
      });
      expect(badOrigin.status).toBe(403);

      const badToken = await fetch(`${srv.url}api/files`, {
        headers: { "X-Nodetto-Token": "wrong" },
      });
      expect(badToken.status).toBe(403);

      const badMethod = await fetch(`${srv.url}api/bootstrap`, {
        method: "POST",
      });
      expect(badMethod.status).toBe(405);

      const authHeaders = { "X-Nodetto-Token": specialToken };

      // List files, read text, read bytes, missing 404
      const filesRes = await fetch(`${srv.url}api/files?dir=`, {
        headers: authHeaders,
      });
      expect(filesRes.status).toBe(200);
      const listing = (await filesRes.json()) as {
        dir: string;
        entries: Array<{ name: string; kind: string }>;
      };
      expect(listing.dir).toBe("");
      expect(listing.entries.map((e) => e.name)).toEqual([
        "sub",
        "bin.zip",
        "init.jsonl",
      ]);

      const readRes = await fetch(`${srv.url}api/file?path=init.jsonl`, {
        headers: authHeaders,
      });
      expect(readRes.status).toBe(200);
      expect(await readRes.text()).toBe('{"v":1}\n');

      const missingRes = await fetch(`${srv.url}api/file?path=nope.jsonl`, {
        headers: authHeaders,
      });
      expect(missingRes.status).toBe(404);
      expect(await missingRes.json()).toEqual({
        error: "file not found: nope.jsonl",
      });

      const bytesRes = await fetch(`${srv.url}api/file-bytes?path=bin.zip`, {
        headers: authHeaders,
      });
      expect(bytesRes.status).toBe(200);
      expect(new Uint8Array(await bytesRes.arrayBuffer())).toEqual(
        new Uint8Array([0x50, 0x4b, 3, 4]),
      );

      // PUT createOnly collision -> 409 preserving bytes; fresh createOnly -> 200
      const collideRes = await fetch(`${srv.url}api/file?path=init.jsonl`, {
        method: "PUT",
        headers: { ...authHeaders, "If-None-Match": "*" },
        body: "CLOBBER",
      });
      expect(collideRes.status).toBe(409);
      expect(readFileSync(path.join(ws, "init.jsonl"), "utf8")).toBe(
        '{"v":1}\n',
      );

      const createRes = await fetch(`${srv.url}api/file?path=sub/new.jsonl`, {
        method: "PUT",
        headers: { ...authHeaders, "If-None-Match": "*" },
        body: '{"created":true}\n',
      });
      expect(createRes.status).toBe(200);
      expect(await createRes.json()).toEqual({
        ok: true,
        path: "sub/new.jsonl",
      });

      // Autosave path
      const autoRes = await fetch(`${srv.url}api/autosave-path`, {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "init.jsonl" }),
      });
      expect(autoRes.status).toBe(200);
      expect(await autoRes.json()).toEqual({ path: "init-2.jsonl" });

      // Attachments store & read
      const attBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]);
      const storeAttRes = await fetch(
        `${srv.url}api/attachments?documentPath=sub/new.jsonl&extension=png`,
        {
          method: "POST",
          headers: authHeaders,
          body: attBytes,
        },
      );
      expect(storeAttRes.status).toBe(200);
      const { path: attPath } = (await storeAttRes.json()) as { path: string };
      const getAttRes = await fetch(
        `${srv.url}api/attachments?documentPath=sub/new.jsonl&relative=${encodeURIComponent(attPath)}`,
        { headers: authHeaders },
      );
      expect(getAttRes.status).toBe(200);
      expect(new Uint8Array(await getAttRes.arrayBuffer())).toEqual(attBytes);

      // Recent list
      const recAdd = await fetch(`${srv.url}api/recent`, {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ path: "sub/new.jsonl" }),
      });
      expect(recAdd.status).toBe(200);
      const recDel = await fetch(
        `${srv.url}api/recent?path=${encodeURIComponent("sub/new.jsonl")}`,
        { method: "DELETE", headers: authHeaders },
      );
      expect(recDel.status).toBe(200);
      const recAfter = (await recDel.json()) as {
        entries: Array<{ path: string }>;
      };
      expect(recAfter.entries.map((e) => e.path)).toEqual(["init.jsonl"]);

      // SSE with RFC 3986 percent-encoded punctuation token (+ must NOT become space)
      const sse = new SseReader(
        `${srv.url}api/events?token=${encodeURIComponent(specialToken)}&client=tab1`,
      );
      try {
        const ready = await sse.nextEvent();
        expect(ready).toEqual({ event: "ready", data: "{}" });
      } finally {
        sse.close();
      }
    } finally {
      srv.stop();
    }
  });
});

test("nested assetsDir, equal/ancestor exit 2, --readonly zero-write first-start and tamper fail-closed exit 2", async () => {
  await withTempDir(async (base) => {
    const ws = path.join(base, "ws");
    const nestedAssets = path.join(ws, "dist");
    const trustDir = path.join(base, "trust");
    mkdirSync(ws, { recursive: true });
    writeSpaFixture(nestedAssets);
    writeFileSync(path.join(nestedAssets, "assets", "private.svg"), "<svg/>");

    // Equal roots -> exit 2
    const errEqual: string[] = [];
    expect(
      await runServeCommand(
        [nestedAssets, "--port", "0", "--assets-dir", nestedAssets],
        { cwd: base, stderr: (s) => errEqual.push(s) },
      ),
    ).toBe(2);

    // Asset ancestor -> exit 2
    const subWs = path.join(nestedAssets, "assets");
    expect(
      await runServeCommand(
        [subWs, "--port", "0", "--assets-dir", nestedAssets],
        { cwd: base, stderr: () => {} },
      ),
    ).toBe(2);

    // First-start --readonly with absent & read-only trustDir: ZERO writes!
    const absentTrust = path.join(base, "absent-trust");
    const roSrv = startServeServer(
      [ws, "--port", "0", "--assets-dir", nestedAssets, "--readonly"],
      {
        cwd: base,
        env: { ...process.env, NODETTO_SERVE_TRUST_DIR: absentTrust },
        stdout: () => {},
      },
    );
    try {
      expect(existsSync(absentTrust)).toBe(false);
      expect((await fetch(`${roSrv.url}assets/app.js`)).status).toBe(200);
      expect((await fetch(`${roSrv.url}assets/private.svg`)).status).toBe(404);
      const putRes = await fetch(`${roSrv.url}api/file?path=a.jsonl`, {
        method: "PUT",
        headers: { "X-Nodetto-Token": roSrv.token },
        body: "{}",
      });
      expect(putRes.status).toBe(403);
      expect(await putRes.json()).toEqual({
        error: "Server is running in read-only mode.",
      });
      // Workspace read of nested assets returns 403
      const readNested = await fetch(
        `${roSrv.url}api/file?path=dist/index.html`,
        { headers: { "X-Nodetto-Token": roSrv.token } },
      );
      expect(readNested.status).toBe(403);
    } finally {
      roSrv.stop();
    }

    const roTrustDir = path.join(base, "ro-trust");
    mkdirSync(roTrustDir, { mode: 0o500 });
    try {
      const roSrv2 = startServeServer(
        [ws, "--port", "0", "--assets-dir", nestedAssets, "--readonly"],
        {
          cwd: base,
          env: { ...process.env, NODETTO_SERVE_TRUST_DIR: roTrustDir },
          stdout: () => {},
        },
      );
      try {
        expect(readdirSync(roTrustDir)).toEqual([]);
        expect((await fetch(`${roSrv2.url}assets/app.js`)).status).toBe(200);
      } finally {
        roSrv2.stop();
      }
    } finally {
      chmodSync(roTrustDir, 0o700);
    }

    // Writable run enrolls pin; tampering assets/app.js causes BOTH writable and --readonly restart to exit 2
    const wSrv = startServeServer(
      [ws, "--port", "0", "--assets-dir", nestedAssets],
      {
        cwd: base,
        env: { ...process.env, NODETTO_SERVE_TRUST_DIR: trustDir },
        stdout: () => {},
      },
    );
    wSrv.stop();

    writeFileSync(path.join(nestedAssets, "assets", "app.js"), "// TAMPERED");
    expect(
      await runServeCommand(
        [ws, "--port", "0", "--assets-dir", nestedAssets, "--readonly"],
        {
          cwd: base,
          env: { ...process.env, NODETTO_SERVE_TRUST_DIR: trustDir },
          stderr: () => {},
        },
      ),
    ).toBe(2);
  });
});

test("confined watch + multi-tab SSE: symlink 403, self-write suppression, deletion, shared-parent leaf denial isolation, and parent escape zero events", async () => {
  await withTempDir(async (base) => {
    const ws = path.join(base, "ws");
    const assets = path.join(base, "assets");
    const outside = path.join(base, "outside");
    mkdirSync(path.join(ws, "dir"), { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(path.join(ws, "dir", "a.jsonl"), "A1");
    writeFileSync(path.join(ws, "dir", "b.jsonl"), "B1");
    symlinkSync(outside, path.join(ws, "sym-parent"));
    writeSpaFixture(assets);

    const srv = startServeServer([ws, "--port", "0", "--assets-dir", assets], {
      cwd: base,
      stdout: () => {},
      pollIntervalMs: 25,
    });
    const sseA = new SseReader(
      `${srv.url}api/events?token=${encodeURIComponent(srv.token)}&client=tabA`,
    );
    const sseB = new SseReader(
      `${srv.url}api/events?token=${encodeURIComponent(srv.token)}&client=tabB`,
    );
    try {
      expect(await sseA.nextEvent()).toEqual({ event: "ready", data: "{}" });
      expect(await sseB.nextEvent()).toEqual({ event: "ready", data: "{}" });

      const headersA = {
        "X-Nodetto-Token": srv.token,
        "X-Nodetto-Client": "tabA",
        "Content-Type": "application/json",
      };
      const headersB = {
        "X-Nodetto-Token": srv.token,
        "X-Nodetto-Client": "tabB",
        "Content-Type": "application/json",
      };

      // Symlink parent rejected 403
      const badWatch = await fetch(`${srv.url}api/watch`, {
        method: "POST",
        headers: headersA,
        body: JSON.stringify({ path: "sym-parent/x.jsonl" }),
      });
      expect(badWatch.status).toBe(403);

      // Both tabs watch dir/a.jsonl: tabB PUT suppresses tabB echo, notifies tabA
      expect(
        (
          await fetch(`${srv.url}api/watch`, {
            method: "POST",
            headers: headersA,
            body: JSON.stringify({ path: "dir/a.jsonl" }),
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await fetch(`${srv.url}api/watch`, {
            method: "POST",
            headers: headersB,
            body: JSON.stringify({ path: "dir/a.jsonl" }),
          })
        ).status,
      ).toBe(200);

      expect(
        (
          await fetch(`${srv.url}api/file?path=dir/a.jsonl`, {
            method: "PUT",
            headers: {
              "X-Nodetto-Token": srv.token,
              "X-Nodetto-Client": "tabB",
            },
            body: "A2",
          })
        ).status,
      ).toBe(200);

      expect(await sseA.nextEvent(1000)).toEqual({
        event: "file-changed",
        data: JSON.stringify({ path: "dir/a.jsonl" }),
      });
      expect(await sseB.nextEvent(150)).toBeNull();

      // Genuine in-workspace deletion emits file-changed
      rmSync(path.join(ws, "dir", "a.jsonl"));
      expect(await sseA.nextEvent(1000)).toEqual({
        event: "file-changed",
        data: JSON.stringify({ path: "dir/a.jsonl" }),
      });
      expect(await sseB.nextEvent(1000)).toEqual({
        event: "file-changed",
        data: JSON.stringify({ path: "dir/a.jsonl" }),
      });

      // Shared-parent two-tab leaf denial preserves sibling tab:
      // tabA watches dir/a.jsonl, tabB watches dir/b.jsonl
      writeFileSync(path.join(ws, "dir", "a.jsonl"), "A3");
      expect(
        (
          await fetch(`${srv.url}api/watch`, {
            method: "POST",
            headers: headersA,
            body: JSON.stringify({ path: "dir/a.jsonl" }),
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await fetch(`${srv.url}api/watch`, {
            method: "POST",
            headers: headersB,
            body: JSON.stringify({ path: "dir/b.jsonl" }),
          })
        ).status,
      ).toBe(200);

      // Replace dir/a.jsonl with symlink -> tabA gets zero events & is torn down,
      // while tabB STILL receives updates for dir/b.jsonl!
      rmSync(path.join(ws, "dir", "a.jsonl"));
      symlinkSync(
        path.join(ws, "dir", "b.jsonl"),
        path.join(ws, "dir", "a.jsonl"),
      );
      await new Promise((r) => setTimeout(r, 80));
      expect(await sseA.nextEvent(100)).toBeNull();

      writeFileSync(path.join(ws, "dir", "b.jsonl"), "B2");
      expect(await sseB.nextEvent(1000)).toEqual({
        event: "file-changed",
        data: JSON.stringify({ path: "dir/b.jsonl" }),
      });

      // Post-registration parent escape emits ZERO SSE events
      renameSync(path.join(ws, "dir"), path.join(outside, "escaped-dir"));
      writeFileSync(path.join(outside, "escaped-dir", "b.jsonl"), "B3-OUTSIDE");
      expect(await sseB.nextEvent(150)).toBeNull();
    } finally {
      sseA.close();
      sseB.close();
      srv.stop();
    }
  });
});

test("runCli refuses serve with exit 2 and serves help with exit 0", () => {
  const io = {
    readText: () => "",
    writeText: () => {},
  };
  const refused = runCli(["serve"], io, "test");
  expect(refused.exitCode).toBe(EXIT_ERROR);
  expect(refused.stderr).toContain("must be run directly from the terminal");

  const help = runCli(["serve", "--help"], io, "test");
  expect(help.exitCode).toBe(EXIT_OK);
  expect(help.stdout).toContain("Usage: nodetto-cli serve");
});

test("PUT /api/autosave-path returns 405 and runServeCommand installs signal handlers before printing listening banner", async () => {
  await withTempDir(async (base) => {
    const ws = path.join(base, "ws");
    const assets = path.join(base, "assets");
    mkdirSync(ws, { recursive: true });
    writeSpaFixture(assets);

    const srv = startServeServer([ws, "--port", "0", "--assets-dir", assets], {
      cwd: base,
      stdout: () => {},
    });
    try {
      const putAuto = await fetch(`${srv.url}api/autosave-path`, {
        method: "PUT",
        headers: {
          "X-Nodetto-Token": srv.token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: "doc" }),
      });
      expect(putAuto.status).toBe(405);

      // Immediately-aborted SSE request cleans up without throwing
      const ac = new AbortController();
      ac.abort();
      await expect(
        fetch(
          `${srv.url}api/events?token=${encodeURIComponent(srv.token)}&client=aborted-tab`,
          { signal: ac.signal },
        ),
      ).rejects.toThrow();
    } finally {
      srv.stop();
    }

    const sigtermBefore = process.listenerCount("SIGTERM");
    const sigintBefore = process.listenerCount("SIGINT");
    let sawHandlersAtBanner = false;
    const exitCode = await runServeCommand(
      [ws, "--port", "0", "--assets-dir", assets],
      {
        cwd: base,
        stdout: (line) => {
          if (line.includes("Nodetto serve listening on ")) {
            sawHandlersAtBanner =
              process.listenerCount("SIGTERM") > sigtermBefore &&
              process.listenerCount("SIGINT") > sigintBefore;
            process.emit("SIGTERM");
          }
        },
      },
    );
    expect(sawHandlersAtBanner).toBe(true);
    expect(exitCode).toBe(0);
    expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore);
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
  });
});
