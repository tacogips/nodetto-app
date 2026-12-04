import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

interface LaunchSpec {
  readonly name: "source" | "compiled";
  readonly command: string;
  readonly args: readonly string[];
}

const testBinary = process.env.NODETTO_CLI_TEST_BINARY;
if (testBinary !== undefined && !existsSync(testBinary)) {
  throw new Error(`NODETTO_CLI_TEST_BINARY does not exist: ${testBinary}`);
}

const launches: readonly LaunchSpec[] = [
  {
    name: "source",
    command: process.execPath,
    args: [join(import.meta.dir, "main.ts"), "serve"],
  },
  ...(testBinary
    ? [
        {
          name: "compiled" as const,
          command: testBinary,
          args: ["serve"],
        },
      ]
    : []),
];

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const DESKTOP_DIST_DIR = join(REPO_ROOT, "apps/desktop/dist");

const SAMPLE_DOC = [
  '{"kind":"document","schemaVersion":1,"id":"doc-1","title":"Serve E2E"}',
  '{"kind":"page","id":"page-1","name":"Page 1","pageKind":"freeform"}',
  "",
].join("\n");

const SAMPLE_DOC_V2 = [
  '{"kind":"document","schemaVersion":1,"id":"doc-1","title":"Serve E2E Updated"}',
  '{"kind":"page","id":"page-1","name":"Page 1","pageKind":"freeform"}',
  "",
].join("\n");

const SAMPLE_DOC_V3 = [
  '{"kind":"document","schemaVersion":1,"id":"doc-1","title":"Serve E2E Final"}',
  '{"kind":"page","id":"page-1","name":"Page 1","pageKind":"freeform"}',
  "",
].join("\n");

interface RunningServer {
  readonly proc: ReturnType<typeof Bun.spawn>;
  readonly url: string;
  readonly connectOrigin: string;
  readonly port: number;
  readonly banner: string;
  readonly browserUrl: string | null;
  stop(signal?: NodeJS.Signals): Promise<number>;
}

function buildChildEnv(
  overrides?: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      value === undefined ||
      key === "NODETTO_SERVE_ASSETS_DIR" ||
      key === "NODETTO_SERVE_TRUST_DIR"
    ) {
      continue;
    }
    if (overrides && Object.hasOwn(overrides, key)) {
      continue;
    }
    env[key] = value;
  }
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (value !== undefined) {
        env[key] = value;
      }
    }
  }
  return env;
}

async function readStreamText(
  stream: ReadableStream<Uint8Array> | number | null | undefined,
): Promise<string> {
  if (!stream || typeof stream === "number") return "";
  return await new Response(stream).text();
}

async function startServer(
  launch: LaunchSpec,
  serveArgs: readonly string[],
  options: {
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly expectBrowserUrl?: boolean;
  } = {},
): Promise<RunningServer> {
  const proc = Bun.spawn([launch.command, ...launch.args, ...serveArgs], {
    cwd: options.cwd,
    env: buildChildEnv(options.env),
    stdout: "pipe",
    stderr: "pipe",
  });

  const stderrPromise = readStreamText(proc.stderr);
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let banner = "";
  const deadline = Date.now() + 15_000;

  try {
    while (true) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(
          `Timed out waiting for ${launch.name} server banner. stdout=${JSON.stringify(banner)}`,
        );
      }
      const chunk = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolveTimeout) => {
          setTimeout(
            () => resolveTimeout({ done: true, value: undefined }),
            remaining,
          );
        }),
      ]);
      if (chunk.value) {
        banner += decoder.decode(chunk.value, { stream: true });
      }
      const hasListening =
        /Nodetto serve listening on (http:\/\/[^\s/]+)\//.test(banner);
      const hasWorkspace = /Workspace: .+/.test(banner);
      const hasBrowserUrl =
        !options.expectBrowserUrl ||
        /Browser URL: (http:\/\/[^\s]+)/.test(banner);
      if (hasListening && hasWorkspace && hasBrowserUrl) {
        break;
      }
      if (chunk.done) {
        const code = await proc.exited;
        const stderr = await stderrPromise;
        throw new Error(
          `${launch.name} server exited early with code ${code}. stdout=${JSON.stringify(banner)} stderr=${JSON.stringify(stderr)}`,
        );
      }
    }
  } catch (err) {
    try {
      proc.kill("SIGKILL");
    } catch {
      // ignore
    }
    reader.releaseLock();
    throw err;
  }

  // Drain remaining stdout in background so the pipe never blocks the child.
  void (async () => {
    try {
      while (true) {
        const { done } = await reader.read();
        if (done) break;
      }
    } catch {
      // ignore
    } finally {
      reader.releaseLock();
    }
  })();

  const listenMatch = /Nodetto serve listening on (http:\/\/([^\s/]+))\//.exec(
    banner,
  );
  if (!listenMatch?.[1] || !listenMatch[2]) {
    proc.kill("SIGKILL");
    throw new Error(`Could not parse listening URL from banner: ${banner}`);
  }
  const url = listenMatch[1];
  const parsedUrl = new URL(url);
  const port = Number(parsedUrl.port);
  const connectHost =
    parsedUrl.hostname === "0.0.0.0"
      ? "127.0.0.1"
      : parsedUrl.hostname === "::"
        ? "[::1]"
        : parsedUrl.hostname;
  const connectOrigin = `http://${connectHost}:${port}`;
  const browserMatch = /Browser URL: (http:\/\/[^\s]+)/.exec(banner);

  let stopped = false;
  return {
    proc,
    url,
    connectOrigin,
    port,
    banner,
    browserUrl: browserMatch?.[1] ?? null,
    async stop(signal: NodeJS.Signals = "SIGTERM"): Promise<number> {
      if (stopped) return await proc.exited;
      stopped = true;
      try {
        proc.kill(signal);
      } catch {
        // already exited
      }
      const code = await Promise.race([
        proc.exited,
        new Promise<number>((resolveTimeout) => {
          setTimeout(() => {
            try {
              proc.kill("SIGKILL");
            } catch {
              // ignore
            }
            resolveTimeout(-1);
          }, 5_000);
        }),
      ]);
      await stderrPromise.catch(() => "");
      return code;
    },
  };
}

async function runExpectFailure(
  launch: LaunchSpec,
  serveArgs: readonly string[],
  options: {
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
  } = {},
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn([launch.command, ...launch.args, ...serveArgs], {
    cwd: options.cwd,
    env: buildChildEnv(options.env),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    readStreamText(proc.stdout),
    readStreamText(proc.stderr),
  ]);
  return { exitCode, stdout, stderr };
}

interface RawHttpResponse {
  readonly status: number;
  readonly headers: ReadonlyMap<string, string>;
  readonly body: string;
}

function rawHttpRequest(options: {
  readonly host?: string;
  readonly port: number;
  readonly method: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}): Promise<RawHttpResponse> {
  return new Promise((resolvePromise, rejectPromise) => {
    const socket = net.createConnection({
      host: options.host ?? "127.0.0.1",
      port: options.port,
    });
    const chunks: Buffer[] = [];
    const headerLines: string[] = [];
    const provided = options.headers ?? {};
    const hasHost = Object.keys(provided).some(
      (k) => k.toLowerCase() === "host",
    );
    if (!hasHost) {
      headerLines.push(`Host: 127.0.0.1:${options.port}`);
    }
    for (const [k, v] of Object.entries(provided)) {
      headerLines.push(`${k}: ${v}`);
    }
    const bodyText = options.body ?? "";
    if (bodyText.length > 0) {
      headerLines.push(
        `Content-Length: ${Buffer.byteLength(bodyText, "utf8")}`,
      );
    }
    headerLines.push("Connection: close");
    const raw = `${options.method} ${options.path} HTTP/1.1\r\n${headerLines.join("\r\n")}\r\n\r\n${bodyText}`;

    socket.on("connect", () => {
      socket.write(raw);
    });
    socket.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    socket.on("error", (err) => {
      rejectPromise(err);
    });
    socket.on("end", () => {
      const full = Buffer.concat(chunks).toString("utf8");
      const sep = full.indexOf("\r\n\r\n");
      if (sep < 0) {
        rejectPromise(new Error(`Malformed HTTP response: ${full}`));
        return;
      }
      const head = full.slice(0, sep);
      const body = full.slice(sep + 4);
      const lines = head.split("\r\n");
      const statusLine = lines[0] ?? "";
      const statusMatch = /^HTTP\/\d+\.\d+\s+(\d+)/.exec(statusLine);
      if (!statusMatch?.[1]) {
        rejectPromise(new Error(`Invalid HTTP status line: ${statusLine}`));
        return;
      }
      const headers = new Map<string, string>();
      for (const line of lines.slice(1)) {
        const colon = line.indexOf(":");
        if (colon > 0) {
          headers.set(
            line.slice(0, colon).trim().toLowerCase(),
            line.slice(colon + 1).trim(),
          );
        }
      }
      resolvePromise({
        status: Number(statusMatch[1]),
        headers,
        body,
      });
    });
  });
}

interface SseEvent {
  readonly event: string;
  readonly data: string;
}

interface SseClient {
  waitForEvent(
    eventName: string,
    predicate?: (ev: SseEvent) => boolean,
    timeoutMs?: number,
  ): Promise<SseEvent>;
  expectNoEvent(
    eventName: string,
    durationMs: number,
    predicate?: (ev: SseEvent) => boolean,
  ): Promise<void>;
  close(): Promise<void>;
}

async function openSseClient(
  url: string,
  headers?: Readonly<Record<string, string>>,
): Promise<SseClient> {
  const controller = new AbortController();
  const res = await fetch(url, {
    headers: headers ? { ...headers } : undefined,
    signal: controller.signal,
  });
  if (res.status !== 200 || !res.body) {
    controller.abort();
    throw new Error(`SSE connection failed with status ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const events: SseEvent[] = [];
  const waiters: Array<() => void> = [];
  let buffer = "";

  const notify = () => {
    while (waiters.length > 0) {
      const fn = waiters.shift();
      fn?.();
    }
  };

  const pump = (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        buffer += decoder.decode(value, { stream: true });
        let sep = buffer.indexOf("\n\n");
        while (sep >= 0) {
          const frame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          let eventName = "message";
          const dataLines: string[] = [];
          for (const rawLine of frame.split(/\r?\n/)) {
            if (rawLine.startsWith(":")) continue;
            if (rawLine.startsWith("event:")) {
              eventName = rawLine.slice("event:".length).trim();
            } else if (rawLine.startsWith("data:")) {
              dataLines.push(rawLine.slice("data:".length).trim());
            }
          }
          if (dataLines.length > 0) {
            events.push({ event: eventName, data: dataLines.join("\n") });
            notify();
          }
          sep = buffer.indexOf("\n\n");
        }
      }
    } catch {
      // closed or aborted
    } finally {
      reader.releaseLock();
      notify();
    }
  })();

  let cursor = 0;

  return {
    async waitForEvent(
      eventName: string,
      predicate?: (ev: SseEvent) => boolean,
      timeoutMs = 5_000,
    ): Promise<SseEvent> {
      const deadline = Date.now() + timeoutMs;
      while (true) {
        for (let i = cursor; i < events.length; i++) {
          const ev = events[i];
          if (ev && ev.event === eventName && (!predicate || predicate(ev))) {
            cursor = i + 1;
            return ev;
          }
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          throw new Error(
            `Timed out waiting for SSE event "${eventName}". Received: ${JSON.stringify(events)}`,
          );
        }
        await new Promise<void>((resolveWait) => {
          const timer = setTimeout(resolveWait, Math.min(remaining, 100));
          waiters.push(() => {
            clearTimeout(timer);
            resolveWait();
          });
        });
      }
    },
    async expectNoEvent(
      eventName: string,
      durationMs: number,
      predicate?: (ev: SseEvent) => boolean,
    ): Promise<void> {
      const startCursor = cursor;
      await Bun.sleep(durationMs);
      for (let i = startCursor; i < events.length; i++) {
        const ev = events[i];
        if (ev && ev.event === eventName && (!predicate || predicate(ev))) {
          throw new Error(
            `Unexpected SSE event "${eventName}" received: ${JSON.stringify(ev)}`,
          );
        }
      }
    },
    async close(): Promise<void> {
      controller.abort();
      await pump;
    },
  };
}

function assertSecurityHeaders(
  headers: Headers,
  expectedCacheControl: "no-store" | "no-cache",
): void {
  expect(headers.get("x-content-type-options")).toBe("nosniff");
  expect(headers.get("referrer-policy")).toBe("no-referrer");
  expect(headers.get("cache-control")).toBe(expectedCacheControl);
  for (const [key] of headers.entries()) {
    expect(key.toLowerCase().startsWith("access-control-allow-")).toBe(false);
  }
}

function writeMinimalSpa(assetsDir: string): {
  readonly indexHtml: string;
  readonly appJs: string;
  readonly chunkJs: string;
  readonly appCss: string;
  readonly wasmBytes: Uint8Array;
} {
  const assetsSub = join(assetsDir, "assets");
  mkdirSync(assetsSub, { recursive: true });
  const indexHtml = [
    "<!doctype html>",
    '<html><head><link rel="stylesheet" href="./assets/app.css"></head>',
    '<body><script type="module" src="./assets/app.js"></script></body></html>',
    "",
  ].join("\n");
  const appJs = [
    'import { hello } from "./chunk.js";',
    'const wasmUrl = "/assets/manifold-test.wasm";',
    "console.log(hello, wasmUrl);",
    "",
  ].join("\n");
  const chunkJs = 'export const hello = "nodetto-serve-e2e";\n';
  const appCss = "body { margin: 0; }\n";
  const wasmBytes = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  ]);
  writeFileSync(join(assetsDir, "index.html"), indexHtml, "utf8");
  writeFileSync(join(assetsSub, "app.js"), appJs, "utf8");
  writeFileSync(join(assetsSub, "chunk.js"), chunkJs, "utf8");
  writeFileSync(join(assetsSub, "app.css"), appCss, "utf8");
  writeFileSync(join(assetsSub, "manifold-test.wasm"), wasmBytes);
  return { indexHtml, appJs, chunkJs, appCss, wasmBytes };
}

function snapshotDirEntries(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const bytes = readFileSync(full);
    out.set(name, createHash("sha256").update(bytes).digest("hex"));
  }
  return out;
}

function extractBootstrapToken(payload: unknown): string {
  if (
    !payload ||
    typeof payload !== "object" ||
    !("token" in payload) ||
    typeof payload.token !== "string"
  ) {
    throw new Error(
      `Expected string bootstrap token, got: ${JSON.stringify(payload)}`,
    );
  }
  return payload.token;
}

for (const launch of launches) {
  test(`serve E2E (${launch.name}): sibling assets-dir, overlap direction 1 fail-closed`, async () => {
    const tmpRoot = mkdtempSync(
      join(tmpdir(), `nodetto-serve-e2e-topo1-${launch.name}-`),
    );
    const assetsDir = join(tmpRoot, "assets-dist");
    const workspaceDir = join(tmpRoot, "workspace");
    mkdirSync(workspaceDir, { recursive: true });
    const spa = writeMinimalSpa(assetsDir);
    writeFileSync(join(workspaceDir, "doc.jsonl"), SAMPLE_DOC, "utf8");

    let server: RunningServer | null = null;
    try {
      // 1. Sibling --assets-dir outside workspace root
      server = await startServer(launch, [
        workspaceDir,
        "--port",
        "0",
        "--assets-dir",
        assetsDir,
      ]);

      const getRoot = await fetch(`${server.connectOrigin}/`);
      expect(getRoot.status).toBe(200);
      assertSecurityHeaders(getRoot.headers, "no-store");
      expect(await getRoot.text()).toBe(spa.indexHtml);

      const headRoot = await fetch(`${server.connectOrigin}/`, {
        method: "HEAD",
      });
      expect(headRoot.status).toBe(200);
      assertSecurityHeaders(headRoot.headers, "no-store");
      expect(await headRoot.text()).toBe("");

      const getJs = await fetch(`${server.connectOrigin}/assets/app.js`);
      expect(getJs.status).toBe(200);
      assertSecurityHeaders(getJs.headers, "no-cache");
      expect(await getJs.text()).toBe(spa.appJs);

      const bootstrapRes = await fetch(`${server.connectOrigin}/api/bootstrap`);
      expect(bootstrapRes.status).toBe(200);
      const token = extractBootstrapToken(await bootstrapRes.json());

      // Attempt to read --assets-dir via /api/file
      const escapeApi = await fetch(
        `${server.connectOrigin}/api/file?path=${encodeURIComponent("../assets-dist/index.html")}`,
        { headers: { "X-Nodetto-Token": token } },
      );
      expect([400, 403]).toContain(escapeApi.status);

      // Attempt to escape --assets-dir into workspace via GET (percent-encoded traversal and raw traversal)
      const escapeStaticEncoded = await rawHttpRequest({
        port: server.port,
        method: "GET",
        path: "/assets/..%2f..%2fworkspace/doc.jsonl",
      });
      expect([400, 403]).toContain(escapeStaticEncoded.status);

      const escapeStaticRaw = await rawHttpRequest({
        port: server.port,
        method: "GET",
        path: "/../workspace/doc.jsonl",
      });
      expect([400, 403, 404]).toContain(escapeStaticRaw.status);
      expect(escapeStaticRaw.body).not.toContain("Serve E2E");

      await server.stop();
      server = null;

      // 2. Overlap direction 1: equal roots
      writeFileSync(join(workspaceDir, "index.html"), spa.indexHtml, "utf8");
      const equalRes = await runExpectFailure(launch, [
        workspaceDir,
        "--port",
        "0",
        "--assets-dir",
        workspaceDir,
      ]);
      expect(equalRes.exitCode).toBe(2);

      // Overlap direction 1: asset root contains workspace
      writeFileSync(join(tmpRoot, "index.html"), spa.indexHtml, "utf8");
      const ancestorRes = await runExpectFailure(launch, [
        workspaceDir,
        "--port",
        "0",
        "--assets-dir",
        tmpRoot,
      ]);
      expect(ancestorRes.exitCode).toBe(2);

      // Overlap direction 1: symlink aliases to equal root and ancestor root
      if (process.platform !== "win32") {
        const equalLink = join(tmpRoot, "equal-assets-link");
        symlinkSync(workspaceDir, equalLink);
        const equalLinkRes = await runExpectFailure(launch, [
          workspaceDir,
          "--port",
          "0",
          "--assets-dir",
          equalLink,
        ]);
        expect(equalLinkRes.exitCode).toBe(2);

        const ancestorLink = join(tmpRoot, "ancestor-assets-link");
        symlinkSync(tmpRoot, ancestorLink);
        const ancestorLinkRes = await runExpectFailure(launch, [
          workspaceDir,
          "--port",
          "0",
          "--assets-dir",
          ancestorLink,
        ]);
        expect(ancestorLinkRes.exitCode).toBe(2);
      }
    } finally {
      if (server) await server.stop();
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 30_000);

  test(`serve E2E (${launch.name}): nested assets-dir restart integrity, replacement fail-closed, readonly zero-write`, async () => {
    const tmpRoot = mkdtempSync(
      join(tmpdir(), `nodetto-serve-e2e-nested-${launch.name}-`),
    );
    const workspaceDir = join(tmpRoot, "repo");
    const nestedAssets = join(workspaceDir, "apps/desktop/dist");
    const trustDir = join(tmpRoot, "trust-store");
    mkdirSync(workspaceDir, { recursive: true });
    const spa = writeMinimalSpa(nestedAssets);
    writeFileSync(join(workspaceDir, "doc.jsonl"), SAMPLE_DOC, "utf8");

    let server: RunningServer | null = null;
    const readonlyDir = join(tmpRoot, "ro-trust-0500");
    try {
      // Run 1: clean nested startup with isolated NODETTO_SERVE_TRUST_DIR
      server = await startServer(
        launch,
        [workspaceDir, "--port", "0", "--assets-dir", nestedAssets],
        { env: { NODETTO_SERVE_TRUST_DIR: trustDir } },
      );

      expect((await fetch(`${server.connectOrigin}/`)).status).toBe(200);
      expect(
        await (await fetch(`${server.connectOrigin}/assets/app.js`)).text(),
      ).toBe(spa.appJs);
      expect(
        await (await fetch(`${server.connectOrigin}/assets/chunk.js`)).text(),
      ).toBe(spa.chunkJs);
      const wasmRes = await fetch(
        `${server.connectOrigin}/assets/manifold-test.wasm`,
      );
      expect(wasmRes.status).toBe(200);
      expect(new Uint8Array(await wasmRes.arrayBuffer())).toEqual(
        spa.wasmBytes,
      );
      expect(
        await (await fetch(`${server.connectOrigin}/assets/app.css`)).text(),
      ).toBe(spa.appCss);

      // Workspace files outside assetsDir are never exposed over static routes
      expect((await fetch(`${server.connectOrigin}/doc.jsonl`)).status).toBe(
        404,
      );

      const bootstrapRes = await fetch(`${server.connectOrigin}/api/bootstrap`);
      const token = extractBootstrapToken(await bootstrapRes.json());
      const authHeaders = { "X-Nodetto-Token": token };

      // Parent listing omits nested assetsDir
      const listDesktopRes = await fetch(
        `${server.connectOrigin}/api/files?dir=${encodeURIComponent("apps/desktop")}`,
        { headers: authHeaders },
      );
      expect(listDesktopRes.status).toBe(200);
      const listDesktop = (await listDesktopRes.json()) as {
        entries: Array<{ name: string }>;
      };
      expect(listDesktop.entries.some((e) => e.name === "dist")).toBe(false);

      // Workspace API operations targeting nested assetsDir fail with 403
      expect(
        (
          await fetch(
            `${server.connectOrigin}/api/file?path=${encodeURIComponent("apps/desktop/dist/index.html")}`,
            { headers: authHeaders },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(
            `${server.connectOrigin}/api/file?path=${encodeURIComponent("apps/desktop/dist/assets/app.js")}`,
            {
              method: "PUT",
              headers: authHeaders,
              body: "tampered",
            },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(
            `${server.connectOrigin}/api/attachments?documentPath=${encodeURIComponent("apps/desktop/dist/doc.jsonl")}&extension=png`,
            {
              method: "POST",
              headers: authHeaders,
              body: new Uint8Array([1, 2, 3, 4]),
            },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(`${server.connectOrigin}/api/watch`, {
            method: "POST",
            headers: { ...authHeaders, "Content-Type": "application/json" },
            body: JSON.stringify({ path: "apps/desktop/dist/index.html" }),
          })
        ).status,
      ).toBe(403);
      expect(readFileSync(join(nestedAssets, "assets/app.js"), "utf8")).toBe(
        spa.appJs,
      );

      // (a) Place unreferenced assets/private.svg + nested/leaked.jsonl + nested/leaked.js
      writeFileSync(
        join(nestedAssets, "assets/private.svg"),
        "<svg>secret</svg>\n",
        "utf8",
      );
      mkdirSync(join(nestedAssets, "nested"), { recursive: true });
      writeFileSync(
        join(nestedAssets, "nested/leaked.jsonl"),
        SAMPLE_DOC,
        "utf8",
      );
      writeFileSync(
        join(nestedAssets, "nested/leaked.js"),
        "export const leaked = true;\n",
        "utf8",
      );
      expect(
        (await fetch(`${server.connectOrigin}/assets/private.svg`)).status,
      ).toBe(404);
      expect(
        (await fetch(`${server.connectOrigin}/nested/leaked.jsonl`)).status,
      ).toBe(404);
      expect(
        (await fetch(`${server.connectOrigin}/nested/leaked.js`)).status,
      ).toBe(404);

      await server.stop();
      server = null;

      // Run 2: restart on the exact same fixture + trustDir without rebuilding
      server = await startServer(
        launch,
        [workspaceDir, "--port", "0", "--assets-dir", nestedAssets],
        { env: { NODETTO_SERVE_TRUST_DIR: trustDir } },
      );
      expect(
        (await fetch(`${server.connectOrigin}/assets/private.svg`)).status,
      ).toBe(404);
      expect(
        (await fetch(`${server.connectOrigin}/nested/leaked.jsonl`)).status,
      ).toBe(404);
      expect(
        (await fetch(`${server.connectOrigin}/nested/leaked.js`)).status,
      ).toBe(404);
      expect(await (await fetch(`${server.connectOrigin}/`)).text()).toBe(
        spa.indexHtml,
      );
      expect(
        await (await fetch(`${server.connectOrigin}/assets/app.js`)).text(),
      ).toBe(spa.appJs);
      expect(
        await (await fetch(`${server.connectOrigin}/assets/chunk.js`)).text(),
      ).toBe(spa.chunkJs);
      expect(
        await (await fetch(`${server.connectOrigin}/assets/app.css`)).text(),
      ).toBe(spa.appCss);

      // (b) Overwrite referenced assets/app.js on disk while Run 2 is running
      writeFileSync(
        join(nestedAssets, "assets/app.js"),
        'console.log("replaced-inert-bytes");\n',
        "utf8",
      );
      // Run 2 STILL serves original verified bytes from staticSnapshot
      expect(
        await (await fetch(`${server.connectOrigin}/assets/app.js`)).text(),
      ).toBe(spa.appJs);

      await server.stop();
      server = null;

      // Run 3: restart on tampered fixture in BOTH writable and --readonly modes -> exit 2, zero trustDir writes
      const trustBeforeRun3 = snapshotDirEntries(trustDir);
      expect(trustBeforeRun3.size).toBeGreaterThan(0);

      const tamperedWritable = await runExpectFailure(
        launch,
        [workspaceDir, "--port", "0", "--assets-dir", nestedAssets],
        { env: { NODETTO_SERVE_TRUST_DIR: trustDir } },
      );
      expect(tamperedWritable.exitCode).toBe(2);

      const tamperedReadonly = await runExpectFailure(
        launch,
        [
          workspaceDir,
          "--port",
          "0",
          "--readonly",
          "--assets-dir",
          nestedAssets,
        ],
        { env: { NODETTO_SERVE_TRUST_DIR: trustDir } },
      );
      expect(tamperedReadonly.exitCode).toBe(2);
      expect(snapshotDirEntries(trustDir)).toEqual(trustBeforeRun3);

      // (c) First-start --readonly zero-write nested-SPA parity check
      const freshRepo = join(tmpRoot, "fresh-repo");
      const freshAssets = join(freshRepo, "apps/desktop/dist");
      mkdirSync(freshRepo, { recursive: true });
      const freshSpa = writeMinimalSpa(freshAssets);
      writeFileSync(
        join(freshAssets, "assets/private.svg"),
        "<svg>unreferenced</svg>\n",
        "utf8",
      );
      writeFileSync(join(freshRepo, "doc.jsonl"), SAMPLE_DOC, "utf8");

      const absentTrustDir = join(tmpRoot, "absent-trust");
      const emptyTrustDir = join(tmpRoot, "empty-trust");
      mkdirSync(emptyTrustDir, { recursive: true });

      const trustCases: Array<{
        readonly label: string;
        readonly dir: string;
        readonly existedBefore: boolean;
      }> = [
        { label: "non-existent", dir: absentTrustDir, existedBefore: false },
        { label: "empty", dir: emptyTrustDir, existedBefore: true },
      ];
      if (process.platform !== "win32") {
        mkdirSync(readonlyDir, { recursive: true });
        chmodSync(readonlyDir, 0o500);
        trustCases.push({
          label: "readonly-0500",
          dir: readonlyDir,
          existedBefore: true,
        });
      }

      for (const tc of trustCases) {
        server = await startServer(
          launch,
          [freshRepo, "--port", "0", "--readonly", "--assets-dir", freshAssets],
          { env: { NODETTO_SERVE_TRUST_DIR: tc.dir } },
        );
        expect(await (await fetch(`${server.connectOrigin}/`)).text()).toBe(
          freshSpa.indexHtml,
        );
        expect(
          await (await fetch(`${server.connectOrigin}/assets/app.js`)).text(),
        ).toBe(freshSpa.appJs);
        expect(
          (await fetch(`${server.connectOrigin}/assets/private.svg`)).status,
        ).toBe(404);

        const roBoot = await fetch(`${server.connectOrigin}/api/bootstrap`);
        const roToken = extractBootstrapToken(await roBoot.json());
        const roHeaders = { "X-Nodetto-Token": roToken };

        expect(
          (
            await fetch(`${server.connectOrigin}/api/file?path=doc.jsonl`, {
              method: "PUT",
              headers: roHeaders,
              body: SAMPLE_DOC_V2,
            })
          ).status,
        ).toBe(403);
        expect(
          (
            await fetch(
              `${server.connectOrigin}/api/attachments?documentPath=doc.jsonl&extension=png`,
              {
                method: "POST",
                headers: roHeaders,
                body: new Uint8Array([9, 8, 7]),
              },
            )
          ).status,
        ).toBe(403);
        expect(
          (
            await fetch(`${server.connectOrigin}/api/autosave-path`, {
              method: "POST",
              headers: { ...roHeaders, "Content-Type": "application/json" },
              body: JSON.stringify({ name: "draft" }),
            })
          ).status,
        ).toBe(403);

        await server.stop();
        server = null;

        if (!tc.existedBefore) {
          expect(existsSync(tc.dir)).toBe(false);
        } else {
          expect(readdirSync(tc.dir)).toEqual([]);
        }
      }

      // --readonly with NODETTO_SERVE_TRUST_DIR inside workspaceRoot still fails closed exit 2 with zero writes
      const insideTrustDir = join(freshRepo, "inside-trust");
      const insideTrustRes = await runExpectFailure(
        launch,
        [freshRepo, "--port", "0", "--readonly", "--assets-dir", freshAssets],
        { env: { NODETTO_SERVE_TRUST_DIR: insideTrustDir } },
      );
      expect(insideTrustRes.exitCode).toBe(2);
      expect(existsSync(insideTrustDir)).toBe(false);

      // (d) Conditional real built SPA check when apps/desktop/dist/index.html exists
      const realIndexPath = join(DESKTOP_DIST_DIR, "index.html");
      if (existsSync(realIndexPath)) {
        const realRepo = join(tmpRoot, "real-spa-repo");
        const realNested = join(realRepo, "apps/desktop/dist");
        const realTrust = join(tmpRoot, "real-spa-trust");
        mkdirSync(join(realRepo, "apps/desktop"), { recursive: true });
        cpSync(DESKTOP_DIST_DIR, realNested, { recursive: true });
        mkdirSync(join(realNested, "assets"), { recursive: true });
        writeFileSync(
          join(realNested, "assets/private.svg"),
          "<svg>private</svg>\n",
          "utf8",
        );

        const realIndexHtml = readFileSync(
          join(realNested, "index.html"),
          "utf8",
        );
        const assetUrls = [
          ...realIndexHtml.matchAll(/(?:src|href)="(\.?\/?assets\/[^"]+)"/g),
        ]
          .map((m) => m[1])
          .filter((v): v is string => typeof v === "string")
          .map((v) => `/${v.replace(/^\.?\//, "")}`);
        expect(assetUrls.length).toBeGreaterThan(0);

        for (let run = 0; run < 2; run++) {
          server = await startServer(
            launch,
            [realRepo, "--port", "0", "--assets-dir", realNested],
            { env: { NODETTO_SERVE_TRUST_DIR: realTrust } },
          );
          expect((await fetch(`${server.connectOrigin}/`)).status).toBe(200);
          for (const assetUrl of assetUrls) {
            expect(
              (await fetch(`${server.connectOrigin}${assetUrl}`)).status,
            ).toBe(200);
          }
          expect(
            (await fetch(`${server.connectOrigin}/assets/private.svg`)).status,
          ).toBe(404);
          await server.stop();
          server = null;
        }
      }
    } finally {
      if (server) await server.stop();
      if (process.platform !== "win32" && existsSync(readonlyDir)) {
        try {
          chmodSync(readonlyDir, 0o700);
        } catch {
          // ignore
        }
      }
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 45_000);

  test(`serve E2E (${launch.name}): files, binary, recent, attachments, security, token, readonly, autosave`, async () => {
    const tmpRoot = mkdtempSync(
      join(tmpdir(), `nodetto-serve-e2e-api-${launch.name}-`),
    );
    const assetsDir = join(tmpRoot, "assets");
    const workspaceDir = join(tmpRoot, "workspace");
    const outsideDir = join(tmpRoot, "outside");
    mkdirSync(join(workspaceDir, "docsA"), { recursive: true });
    mkdirSync(join(workspaceDir, "docsB"), { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    writeMinimalSpa(assetsDir);

    const binaryBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0xfe, 0xff,
    ]);
    writeFileSync(join(workspaceDir, "alpha.jsonl"), SAMPLE_DOC, "utf8");
    writeFileSync(join(workspaceDir, "blob.bin"), binaryBytes);
    writeFileSync(
      join(workspaceDir, "docsA/diagram.jsonl"),
      SAMPLE_DOC,
      "utf8",
    );
    writeFileSync(
      join(workspaceDir, "docsB/secret.png"),
      new Uint8Array([7, 7, 7, 7]),
    );
    writeFileSync(join(outsideDir, "secret.jsonl"), "outside-secret", "utf8");

    if (process.platform !== "win32") {
      symlinkSync(
        join(outsideDir, "secret.jsonl"),
        join(workspaceDir, "escape-link.jsonl"),
      );
      symlinkSync(
        join(outsideDir, "does-not-exist.jsonl"),
        join(workspaceDir, "dangling-link.jsonl"),
      );
      mkdirSync(join(workspaceDir, "docsA/artifacts"), { recursive: true });
      symlinkSync(
        join(workspaceDir, "docsB/secret.png"),
        join(workspaceDir, "docsA/artifacts/sibling-escape.png"),
      );
    }

    let server: RunningServer | null = null;
    try {
      server = await startServer(launch, [
        join(workspaceDir, "alpha.jsonl"),
        "--port",
        "0",
        "--assets-dir",
        assetsDir,
      ]);

      const bootRes = await fetch(`${server.connectOrigin}/api/bootstrap`);
      expect(bootRes.status).toBe(200);
      assertSecurityHeaders(bootRes.headers, "no-store");
      const bootJson = (await bootRes.json()) as {
        mode: string;
        protocolVersion: number;
        readonly: boolean;
        initialFile: string | null;
        token: string | null;
      };
      expect(bootJson.mode).toBe("serve");
      expect(bootJson.protocolVersion).toBe(1);
      expect(bootJson.readonly).toBe(false);
      expect(bootJson.initialFile).toBe("alpha.jsonl");
      const token = extractBootstrapToken(bootJson);
      const auth = { "X-Nodetto-Token": token };

      // Read / write / consecutive and overlapping root listings
      const readRes = await fetch(
        `${server.connectOrigin}/api/file?path=alpha.jsonl`,
        { headers: auth },
      );
      expect(readRes.status).toBe(200);
      expect(await readRes.text()).toBe(SAMPLE_DOC);

      const writeRes = await fetch(
        `${server.connectOrigin}/api/file?path=${encodeURIComponent("sub/created.jsonl")}`,
        { method: "PUT", headers: auth, body: SAMPLE_DOC_V2 },
      );
      expect(writeRes.status).toBe(200);
      expect(
        await (
          await fetch(
            `${server.connectOrigin}/api/file?path=${encodeURIComponent("sub/created.jsonl")}`,
            { headers: auth },
          )
        ).text(),
      ).toBe(SAMPLE_DOC_V2);

      const list1 = (await (
        await fetch(`${server.connectOrigin}/api/files?dir=`, { headers: auth })
      ).json()) as { entries: Array<{ name: string; kind: string }> };
      const list2 = (await (
        await fetch(`${server.connectOrigin}/api/files?dir=`, { headers: auth })
      ).json()) as { entries: Array<{ name: string; kind: string }> };
      const connectOrigin = server.connectOrigin;
      const overlapping = await Promise.all(
        Array.from(
          { length: 6 },
          async () =>
            (await (
              await fetch(`${connectOrigin}/api/files?dir=`, {
                headers: auth,
              })
            ).json()) as { entries: Array<{ name: string; kind: string }> },
        ),
      );
      expect(list2.entries).toEqual(list1.entries);
      for (const item of overlapping) {
        expect(item.entries).toEqual(list1.entries);
      }
      expect(list1.entries.some((e) => e.name === "alpha.jsonl")).toBe(true);
      expect(
        list1.entries.some((e) => e.name === "sub" && e.kind === "dir"),
      ).toBe(true);

      // Binary read
      const binRes = await fetch(
        `${server.connectOrigin}/api/file-bytes?path=blob.bin`,
        { headers: auth },
      );
      expect(binRes.status).toBe(200);
      expect(new Uint8Array(await binRes.arrayBuffer())).toEqual(binaryBytes);

      // Recent list GET / POST / DELETE
      const recentInit = (await (
        await fetch(`${server.connectOrigin}/api/recent`, { headers: auth })
      ).json()) as { entries: Array<{ path: string }> };
      expect(recentInit.entries.map((e) => e.path)).toEqual(["alpha.jsonl"]);

      const recentPost = (await (
        await fetch(`${server.connectOrigin}/api/recent`, {
          method: "POST",
          headers: { ...auth, "Content-Type": "application/json" },
          body: JSON.stringify({ path: "sub/created.jsonl" }),
        })
      ).json()) as { entries: Array<{ path: string }> };
      expect(recentPost.entries.map((e) => e.path)).toEqual([
        "sub/created.jsonl",
        "alpha.jsonl",
      ]);

      const recentDel = (await (
        await fetch(
          `${server.connectOrigin}/api/recent?path=${encodeURIComponent("sub/created.jsonl")}`,
          { method: "DELETE", headers: auth },
        )
      ).json()) as { entries: Array<{ path: string }> };
      expect(recentDel.entries.map((e) => e.path)).toEqual(["alpha.jsonl"]);

      // Attachments: store, read, identical collision (200), differing collision (409), sibling-doc-dir symlink escape (403)
      const attPayload = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);
      const attPost1 = await fetch(
        `${server.connectOrigin}/api/attachments?documentPath=${encodeURIComponent("docsA/diagram.jsonl")}&extension=png`,
        { method: "POST", headers: auth, body: attPayload },
      );
      expect(attPost1.status).toBe(200);
      const attJson = (await attPost1.json()) as { path: string };
      expect(attJson.path.startsWith("artifacts/")).toBe(true);

      const attGet = await fetch(
        `${server.connectOrigin}/api/attachments?documentPath=${encodeURIComponent("docsA/diagram.jsonl")}&relative=${encodeURIComponent(attJson.path)}`,
        { headers: auth },
      );
      expect(attGet.status).toBe(200);
      expect(new Uint8Array(await attGet.arrayBuffer())).toEqual(attPayload);

      // Identical-content collision -> 200
      const attSame = await fetch(
        `${server.connectOrigin}/api/attachments?documentPath=${encodeURIComponent("docsA/diagram.jsonl")}&extension=png`,
        { method: "POST", headers: auth, body: attPayload },
      );
      expect(attSame.status).toBe(200);

      // Differing-content collision -> 409
      const collidingPayload = new Uint8Array([10, 20, 30, 40, 50]);
      const collidingHash = createHash("sha256")
        .update(collidingPayload)
        .digest("hex");
      writeFileSync(
        join(workspaceDir, `docsA/artifacts/${collidingHash}.png`),
        new Uint8Array([99, 98, 97]),
      );
      const attConflict = await fetch(
        `${server.connectOrigin}/api/attachments?documentPath=${encodeURIComponent("docsA/diagram.jsonl")}&extension=png`,
        { method: "POST", headers: auth, body: collidingPayload },
      );
      expect(attConflict.status).toBe(409);

      if (process.platform !== "win32") {
        // Sibling document directory symlink escape -> 403
        const attEscape = await fetch(
          `${server.connectOrigin}/api/attachments?documentPath=${encodeURIComponent("docsA/diagram.jsonl")}&relative=${encodeURIComponent("artifacts/sibling-escape.png")}`,
          { headers: auth },
        );
        expect(attEscape.status).toBe(403);

        // Symlink escape and dangling leaf symlink -> 403
        expect(
          (
            await fetch(
              `${server.connectOrigin}/api/file?path=escape-link.jsonl`,
              { headers: auth },
            )
          ).status,
        ).toBe(403);
        expect(
          (
            await fetch(
              `${server.connectOrigin}/api/file?path=dangling-link.jsonl`,
              { headers: auth },
            )
          ).status,
        ).toBe(403);
        expect(
          (
            await fetch(
              `${server.connectOrigin}/api/file?path=dangling-link.jsonl`,
              { method: "PUT", headers: auth, body: SAMPLE_DOC },
            )
          ).status,
        ).toBe(403);
      }

      // Path traversal -> 400
      expect(
        (
          await fetch(
            `${server.connectOrigin}/api/file?path=${encodeURIComponent("../outside/secret.jsonl")}`,
            { headers: auth },
          )
        ).status,
      ).toBe(400);

      // Bad Host -> 403
      const badHostRes = await rawHttpRequest({
        port: server.port,
        method: "GET",
        path: "/api/bootstrap",
        headers: { Host: `evil.example:${server.port}` },
      });
      expect(badHostRes.status).toBe(403);

      // Cross-origin Origin -> 403
      const badOriginRes = await rawHttpRequest({
        port: server.port,
        method: "GET",
        path: "/api/bootstrap",
        headers: {
          Host: `127.0.0.1:${server.port}`,
          Origin: `http://evil.example:${server.port}`,
        },
      });
      expect(badOriginRes.status).toBe(403);

      // Missing / wrong token -> 403
      expect(
        (await fetch(`${server.connectOrigin}/api/files?dir=`)).status,
      ).toBe(403);
      expect(
        (
          await fetch(`${server.connectOrigin}/api/files?dir=`, {
            headers: { "X-Nodetto-Token": "wrong-token" },
          })
        ).status,
      ).toBe(403);

      // Autosave If-None-Match: * create-only collision (409), free-path create-only (200), replacement (200)
      writeFileSync(join(workspaceDir, "taken.jsonl"), SAMPLE_DOC, "utf8");
      const collisionRes = await fetch(
        `${server.connectOrigin}/api/file?path=taken.jsonl`,
        {
          method: "PUT",
          headers: { ...auth, "If-None-Match": "*" },
          body: SAMPLE_DOC_V2,
        },
      );
      expect(collisionRes.status).toBe(409);
      expect(readFileSync(join(workspaceDir, "taken.jsonl"), "utf8")).toBe(
        SAMPLE_DOC,
      );

      const createOnlyRes = await fetch(
        `${server.connectOrigin}/api/file?path=fresh-autosave.jsonl`,
        {
          method: "PUT",
          headers: { ...auth, "If-None-Match": "*" },
          body: SAMPLE_DOC,
        },
      );
      expect(createOnlyRes.status).toBe(200);
      expect(
        readFileSync(join(workspaceDir, "fresh-autosave.jsonl"), "utf8"),
      ).toBe(SAMPLE_DOC);

      const replaceRes = await fetch(
        `${server.connectOrigin}/api/file?path=fresh-autosave.jsonl`,
        {
          method: "PUT",
          headers: auth,
          body: SAMPLE_DOC_V2,
        },
      );
      expect(replaceRes.status).toBe(200);
      expect(
        readFileSync(join(workspaceDir, "fresh-autosave.jsonl"), "utf8"),
      ).toBe(SAMPLE_DOC_V2);

      await server.stop();
      server = null;

      // Punctuation-bearing --token local+demo%20 on non-loopback bind (#token=, X-Nodetto-Token, SSE ?token=)
      const specialToken = "local+demo%20";
      server = await startServer(
        launch,
        [
          workspaceDir,
          "--host",
          "0.0.0.0",
          "--port",
          "0",
          "--token",
          specialToken,
          "--assets-dir",
          assetsDir,
        ],
        { expectBrowserUrl: true },
      );
      expect(server.browserUrl).not.toBeNull();
      const hashPart = server.browserUrl?.split("#token=")[1];
      expect(hashPart).toBe(encodeURIComponent(specialToken));
      expect(decodeURIComponent(hashPart ?? "")).toBe(specialToken);

      const nonLoopBoot = (await (
        await fetch(`${server.connectOrigin}/api/bootstrap`)
      ).json()) as { token: string | null; tokenRequired: boolean };
      expect(nonLoopBoot.token).toBeNull();
      expect(nonLoopBoot.tokenRequired).toBe(true);

      expect(
        (
          await fetch(`${server.connectOrigin}/api/files?dir=`, {
            headers: { "X-Nodetto-Token": specialToken },
          })
        ).status,
      ).toBe(200);

      // SSE with properly percent-encoded ?token= succeeds; unencoded fails 403
      expect(
        (
          await fetch(
            `${server.connectOrigin}/api/events?token=${specialToken}`,
          )
        ).status,
      ).toBe(403);
      const sse = await openSseClient(
        `${server.connectOrigin}/api/events?token=${encodeURIComponent(specialToken)}`,
      );
      try {
        await sse.waitForEvent("ready");
      } finally {
        await sse.close();
      }

      await server.stop();
      server = null;

      // --readonly enforcement: mutations 403 while GET + /api/events + /api/watch + /api/recent succeed
      server = await startServer(launch, [
        workspaceDir,
        "--port",
        "0",
        "--readonly",
        "--assets-dir",
        assetsDir,
      ]);
      const roToken = extractBootstrapToken(
        await (await fetch(`${server.connectOrigin}/api/bootstrap`)).json(),
      );
      const roAuth = { "X-Nodetto-Token": roToken };

      expect(
        (
          await fetch(`${server.connectOrigin}/api/file?path=alpha.jsonl`, {
            method: "PUT",
            headers: roAuth,
            body: SAMPLE_DOC_V2,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(
            `${server.connectOrigin}/api/attachments?documentPath=alpha.jsonl&extension=png`,
            {
              method: "POST",
              headers: roAuth,
              body: new Uint8Array([1, 2, 3]),
            },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(`${server.connectOrigin}/api/autosave-path`, {
            method: "POST",
            headers: { ...roAuth, "Content-Type": "application/json" },
            body: JSON.stringify({ name: "ro-test" }),
          })
        ).status,
      ).toBe(403);

      expect(
        (
          await fetch(`${server.connectOrigin}/api/file?path=alpha.jsonl`, {
            headers: roAuth,
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await fetch(`${server.connectOrigin}/api/watch`, {
            method: "POST",
            headers: { ...roAuth, "Content-Type": "application/json" },
            body: JSON.stringify({ path: "alpha.jsonl" }),
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await fetch(`${server.connectOrigin}/api/recent`, {
            method: "POST",
            headers: { ...roAuth, "Content-Type": "application/json" },
            body: JSON.stringify({ path: "alpha.jsonl" }),
          })
        ).status,
      ).toBe(200);
      const roSse = await openSseClient(
        `${server.connectOrigin}/api/events?token=${encodeURIComponent(roToken)}`,
      );
      try {
        await roSse.waitForEvent("ready");
      } finally {
        await roSse.close();
      }
    } finally {
      if (server) await server.stop();
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 45_000);

  test(`serve E2E (${launch.name}): confined watch, two-tab isolation, self-write suppression, SSE reconnect, signal shutdown`, async () => {
    const tmpRoot = mkdtempSync(
      join(tmpdir(), `nodetto-serve-e2e-watch-${launch.name}-`),
    );
    const assetsDir = join(tmpRoot, "assets");
    const workspaceDir = join(tmpRoot, "workspace");
    const outsideDir = join(tmpRoot, "outside");
    mkdirSync(workspaceDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    writeMinimalSpa(assetsDir);

    writeFileSync(join(workspaceDir, "a.jsonl"), SAMPLE_DOC, "utf8");
    writeFileSync(join(workspaceDir, "b.jsonl"), SAMPLE_DOC, "utf8");
    writeFileSync(join(workspaceDir, "deleteme.jsonl"), SAMPLE_DOC, "utf8");
    writeFileSync(join(outsideDir, "ext.jsonl"), SAMPLE_DOC, "utf8");
    if (process.platform !== "win32") {
      symlinkSync(outsideDir, join(workspaceDir, "symparent"));
    }

    let server: RunningServer | null = null;
    let tabA: SseClient | null = null;
    let tabB: SseClient | null = null;
    let tabAReconnected: SseClient | null = null;
    try {
      server = await startServer(launch, [
        workspaceDir,
        "--port",
        "0",
        "--assets-dir",
        assetsDir,
      ]);
      const token = extractBootstrapToken(
        await (await fetch(`${server.connectOrigin}/api/bootstrap`)).json(),
      );
      const auth = { "X-Nodetto-Token": token };

      tabA = await openSseClient(
        `${server.connectOrigin}/api/events?token=${encodeURIComponent(token)}&client=tabA`,
      );
      await tabA.waitForEvent("ready");

      tabB = await openSseClient(
        `${server.connectOrigin}/api/events?token=${encodeURIComponent(token)}&client=tabB`,
      );
      await tabB.waitForEvent("ready");

      // Confined watch: POST /api/watch on symlink/escaped parent returns 403 with zero SSE notifications
      if (process.platform !== "win32") {
        const symWatchRes = await fetch(`${server.connectOrigin}/api/watch`, {
          method: "POST",
          headers: {
            ...auth,
            "X-Nodetto-Client": "tabA",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ path: "symparent/ext.jsonl" }),
        });
        expect(symWatchRes.status).toBe(403);
        writeFileSync(join(outsideDir, "ext.jsonl"), SAMPLE_DOC_V2, "utf8");
        await tabA.expectNoEvent("file-changed", 300);
      }

      // Genuine in-workspace file deletion emits file-changed
      expect(
        (
          await fetch(`${server.connectOrigin}/api/watch`, {
            method: "POST",
            headers: {
              ...auth,
              "X-Nodetto-Client": "tabA",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ path: "deleteme.jsonl" }),
          })
        ).status,
      ).toBe(200);
      rmSync(join(workspaceDir, "deleteme.jsonl"));
      const delEv = await tabA.waitForEvent("file-changed");
      expect(JSON.parse(delEv.data)).toEqual({ path: "deleteme.jsonl" });

      // Two-tab independent watches: A on a.jsonl, B on b.jsonl
      expect(
        (
          await fetch(`${server.connectOrigin}/api/watch`, {
            method: "POST",
            headers: {
              ...auth,
              "X-Nodetto-Client": "tabA",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ path: "a.jsonl" }),
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await fetch(`${server.connectOrigin}/api/watch`, {
            method: "POST",
            headers: {
              ...auth,
              "X-Nodetto-Client": "tabB",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ path: "b.jsonl" }),
          })
        ).status,
      ).toBe(200);

      // Closing Tab B does not break Tab A
      await tabB.close();
      tabB = null;
      await Bun.sleep(150);

      writeFileSync(join(workspaceDir, "a.jsonl"), SAMPLE_DOC_V2, "utf8");
      const aAfterBClosed = await tabA.waitForEvent("file-changed");
      expect(JSON.parse(aAfterBClosed.data)).toEqual({ path: "a.jsonl" });

      // Two tabs on a.jsonl: Tab B PUT suppresses B's echo while notifying A; external edit notifies both
      tabB = await openSseClient(
        `${server.connectOrigin}/api/events?token=${encodeURIComponent(token)}&client=tabB`,
      );
      await tabB.waitForEvent("ready");
      expect(
        (
          await fetch(`${server.connectOrigin}/api/watch`, {
            method: "POST",
            headers: {
              ...auth,
              "X-Nodetto-Client": "tabB",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ path: "a.jsonl" }),
          })
        ).status,
      ).toBe(200);

      const putByB = await fetch(
        `${server.connectOrigin}/api/file?path=a.jsonl`,
        {
          method: "PUT",
          headers: { ...auth, "X-Nodetto-Client": "tabB" },
          body: SAMPLE_DOC_V3,
        },
      );
      expect(putByB.status).toBe(200);

      const aNotifiedByB = await tabA.waitForEvent("file-changed");
      expect(JSON.parse(aNotifiedByB.data)).toEqual({ path: "a.jsonl" });
      await tabB.expectNoEvent("file-changed", 300);

      // Different-digest external edit notifies BOTH Tab A and Tab B
      const extEditText = `${SAMPLE_DOC_V3}{"kind":"element","id":"e-ext","page":"page-1","index":"a0","type":"node.generic","semantic":{"label":"Ext"},"visual":{"x":0,"y":0,"width":80,"height":40}}\n`;
      writeFileSync(join(workspaceDir, "a.jsonl"), extEditText, "utf8");
      const [evAExt, evBExt] = await Promise.all([
        tabA.waitForEvent("file-changed"),
        tabB.waitForEvent("file-changed"),
      ]);
      expect(JSON.parse(evAExt.data)).toEqual({ path: "a.jsonl" });
      expect(JSON.parse(evBExt.data)).toEqual({ path: "a.jsonl" });

      // Live SSE reconnect test:
      // Switch Tab B to watch b.jsonl so we can verify Tab B is unaffected by Tab A's disconnect/reconnect
      expect(
        (
          await fetch(`${server.connectOrigin}/api/watch`, {
            method: "POST",
            headers: {
              ...auth,
              "X-Nodetto-Client": "tabB",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ path: "b.jsonl" }),
          })
        ).status,
      ).toBe(200);

      // Disconnect ONLY Tab A's SSE stream
      await tabA.close();
      tabA = null;
      await Bun.sleep(150);

      // Edit a.jsonl during disconnect gap
      const gapEditText = `${SAMPLE_DOC}{"kind":"element","id":"e-gap","page":"page-1","index":"a0","type":"node.generic","semantic":{"label":"Gap"},"visual":{"x":10,"y":10,"width":80,"height":40}}\n`;
      writeFileSync(join(workspaceDir, "a.jsonl"), gapEditText, "utf8");

      // Reconnect Tab A + POST /api/watch + verify gap reconciliation reads updated content
      tabAReconnected = await openSseClient(
        `${server.connectOrigin}/api/events?token=${encodeURIComponent(token)}&client=tabA`,
      );
      await tabAReconnected.waitForEvent("ready");
      expect(
        (
          await fetch(`${server.connectOrigin}/api/watch`, {
            method: "POST",
            headers: {
              ...auth,
              "X-Nodetto-Client": "tabA",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ path: "a.jsonl" }),
          })
        ).status,
      ).toBe(200);
      const gapRead = await fetch(
        `${server.connectOrigin}/api/file?path=a.jsonl`,
        { headers: auth },
      );
      expect(gapRead.status).toBe(200);
      expect(await gapRead.text()).toBe(gapEditText);

      // Edit a.jsonl AFTER reconnect -> Tab A receives file-changed, Tab B unaffected
      const postReconnectText = `${gapEditText}{"kind":"element","id":"e-post","page":"page-1","index":"a1","type":"node.generic","semantic":{"label":"Post"},"visual":{"x":120,"y":10,"width":80,"height":40}}\n`;
      writeFileSync(join(workspaceDir, "a.jsonl"), postReconnectText, "utf8");
      const postEv = await tabAReconnected.waitForEvent("file-changed");
      expect(JSON.parse(postEv.data)).toEqual({ path: "a.jsonl" });

      // Confirm Tab B still receives its own live updates on b.jsonl
      writeFileSync(join(workspaceDir, "b.jsonl"), SAMPLE_DOC_V2, "utf8");
      const bEv = await tabB.waitForEvent("file-changed");
      expect(JSON.parse(bEv.data)).toEqual({ path: "b.jsonl" });

      await tabAReconnected.close();
      tabAReconnected = null;
      await tabB.close();
      tabB = null;

      // Clean SIGTERM shutdown on Unix -> exit code 0
      if (process.platform !== "win32") {
        const termCode = await server.stop("SIGTERM");
        expect(termCode).toBe(0);
        server = null;

        // Clean SIGINT shutdown on Unix -> exit code 0
        server = await startServer(launch, [
          workspaceDir,
          "--port",
          "0",
          "--assets-dir",
          assetsDir,
        ]);
        expect(
          (await fetch(`${server.connectOrigin}/api/bootstrap`)).status,
        ).toBe(200);
        const intCode = await server.stop("SIGINT");
        expect(intCode).toBe(0);
        server = null;
      }
    } finally {
      if (tabAReconnected) await tabAReconnected.close();
      if (tabA) await tabA.close();
      if (tabB) await tabB.close();
      if (server) await server.stop();
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 45_000);
}
