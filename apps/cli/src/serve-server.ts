import { randomBytes, timingSafeEqual } from "node:crypto";
import path from "node:path";
import {
  buildBrowserUrl,
  launchBrowser,
  parseServeArgs,
  ServeArgsError,
} from "./serve-args";
import {
  createServeWorkspaceFs,
  MAX_CONTROL_BODY_BYTES,
  MAX_DOCUMENT_BYTES,
  ServeFsError,
} from "./serve-fs";
import {
  authorizeRequest,
  type HttpMethod,
  normalizeRelPath,
  type RouteClass,
  type ServePolicy,
} from "./serve-policy";
import {
  createServeWatchManager,
  DEFAULT_CLIENT_ID,
  isValidClientId,
  type SseSink,
} from "./serve-watch";

export interface StartServeServerOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
  readonly stdout?: (s: string) => void;
  readonly stderr?: (s: string) => void;
  readonly launchBrowserFn?: (url: string) => void;
  readonly pollIntervalMs?: number;
  readonly keepaliveMs?: number;
}

export interface StartedServeServer {
  readonly server: ReturnType<typeof Bun.serve>;
  readonly url: string;
  readonly browserUrl: string;
  readonly host: string;
  readonly port: number;
  readonly token: string;
  readonly policy: ServePolicy;
  readonly workspaceRoot: string;
  readonly initialFile: string | null;
  stop(): void;
}

function parseMethod(raw: string): HttpMethod {
  switch (raw.toUpperCase()) {
    case "GET":
      return "get";
    case "HEAD":
      return "head";
    case "POST":
      return "post";
    case "PUT":
      return "put";
    case "DELETE":
      return "delete";
    case "OPTIONS":
      return "options";
    default:
      return "other";
  }
}

function classifyRoute(pathname: string, method: HttpMethod): RouteClass {
  if (pathname === "/api/bootstrap") return "bootstrap";
  if (pathname === "/api/files" || pathname === "/api/file-bytes") {
    return "apiRead";
  }
  if (pathname === "/api/file") {
    return method === "put" ? "apiMutate" : "apiRead";
  }
  if (pathname === "/api/autosave-path") return "apiMutate";
  if (pathname === "/api/attachments") {
    return method === "post" ? "apiMutate" : "apiRead";
  }
  if (pathname === "/api/recent") {
    return method === "post" || method === "delete" ? "apiSession" : "apiRead";
  }
  if (pathname === "/api/watch") return "apiSession";
  if (pathname === "/api/events") return "apiEvents";
  if (pathname.startsWith("/api/")) return "apiRead";
  return "publicStatic";
}

/**
 * Parse query parameters using strict RFC 3986 percent-decoding ONCE,
 * never converting `+` into space.
 */
function parseRawQuery(rawSearch: string): Map<string, string> | null {
  const params = new Map<string, string>();
  const trimmed = rawSearch.startsWith("?") ? rawSearch.slice(1) : rawSearch;
  if (!trimmed) return params;
  for (const part of trimmed.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const rawKey = eq < 0 ? part : part.slice(0, eq);
    const rawVal = eq < 0 ? "" : part.slice(eq + 1);
    try {
      const key = decodeURIComponent(rawKey);
      const val = decodeURIComponent(rawVal);
      if (!params.has(key)) params.set(key, val);
    } catch {
      return null;
    }
  }
  return params;
}

function constantTimeTokenEqual(
  actual: string | null,
  expected: string,
): boolean {
  if (actual === null) return false;
  const a = Buffer.from(actual, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function securityHeaders(
  contentType: string,
  cacheControl: "no-store" | "no-cache",
  extra?: Record<string, string>,
): Headers {
  const headers = new Headers({
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": cacheControl,
    ...extra,
  });
  return headers;
}

function jsonResponse(
  status: number,
  payload: unknown,
  cacheControl: "no-store" | "no-cache" = "no-store",
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: securityHeaders("application/json; charset=utf-8", cacheControl),
  });
}

function errorResponse(status: number, message: string): Response {
  return jsonResponse(status, { error: message }, "no-store");
}

async function readBodyWithLimit(
  req: Request,
  maxBytes: number,
): Promise<Uint8Array> {
  const contentLength = req.headers.get("content-length");
  if (contentLength !== null) {
    const parsed = Number(contentLength);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      throw new ServeFsError(413, "Payload too large");
    }
  }
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new ServeFsError(413, "Payload too large");
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

async function readJsonControlBody(
  req: Request,
): Promise<Record<string, unknown>> {
  const bytes = await readBodyWithLimit(req, MAX_CONTROL_BODY_BYTES);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ServeFsError(400, "Request body is not valid UTF-8");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ServeFsError(400, "Invalid JSON body");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ServeFsError(400, "JSON body must be an object");
  }
  return parsed as Record<string, unknown>;
}

function resolveClientId(
  headerVal: string | null,
  queryVal: string | null = null,
): string {
  const raw = headerVal ?? queryVal ?? DEFAULT_CLIENT_ID;
  if (!isValidClientId(raw)) {
    throw new ServeFsError(400, "Invalid client identifier");
  }
  return raw;
}

function formatHostForUrl(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

export function startServeServer(
  args: readonly string[],
  options: StartServeServerOptions = {},
): StartedServeServer {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const stdout = options.stdout ?? ((s: string) => process.stdout.write(s));
  const stderr = options.stderr ?? ((s: string) => process.stderr.write(s));

  const parsed = parseServeArgs(args, env, cwd);
  const token = parsed.token ?? randomBytes(32).toString("hex");
  const policy: ServePolicy = { ...parsed.policy };

  const fs = createServeWorkspaceFs({
    workspaceRoot: parsed.workspaceRoot,
    assetsDir: parsed.assetsDir,
    initialFile: parsed.initialFile,
    readonly: policy.readonly,
    trustDir: env.NODETTO_SERVE_TRUST_DIR,
  });

  const watchManager = createServeWatchManager({
    resolveWatchTarget: (relPath) => fs.resolveWatchTarget(relPath),
    probeWatchedFile: (relPath, expectedParentDirId) =>
      fs.probeWatchedFile(relPath, expectedParentDirId),
    ...(options.pollIntervalMs !== undefined
      ? { pollIntervalMs: options.pollIntervalMs }
      : {}),
    ...(options.keepaliveMs !== undefined
      ? { keepaliveMs: options.keepaliveMs }
      : {}),
  });

  let server: ReturnType<typeof Bun.serve>;
  try {
    server = Bun.serve({
      hostname: policy.bindHost,
      port: policy.boundPort,
      idleTimeout: 0,
      async fetch(req: Request): Promise<Response> {
        const url = new URL(req.url);
        const query = parseRawQuery(url.search);
        if (query === null) {
          return errorResponse(400, "Malformed query encoding");
        }
        const method = parseMethod(req.method);
        const route = classifyRoute(url.pathname, method);
        const decision = authorizeRequest(policy, token, {
          method,
          route,
          hostHeader: req.headers.get("host"),
          originHeader: req.headers.get("origin"),
          headerToken: req.headers.get("x-nodetto-token"),
          queryToken: query.get("token") ?? null,
        });
        if (decision !== "allow") {
          switch (decision) {
            case "denyHost":
              return errorResponse(403, "Forbidden Host header");
            case "denyOrigin":
              return errorResponse(403, "Forbidden Origin header");
            case "denyMethod":
              return errorResponse(405, "Method not allowed");
            case "denyReadonly":
              return errorResponse(403, "Server is running in read-only mode.");
            case "denyToken":
              return errorResponse(403, "Invalid or missing token");
          }
        }

        try {
          if (route === "publicStatic") {
            let decodedPath: string;
            try {
              decodedPath = decodeURIComponent(url.pathname);
            } catch {
              return errorResponse(400, "Malformed URL path");
            }
            const serveStatic = (
              assetRel: string,
              cacheControl: "no-store" | "no-cache",
            ): Response => {
              const asset = fs.readStaticAsset(assetRel);
              const headers = securityHeaders(asset.contentType, cacheControl, {
                "Content-Length": String(asset.bytes.byteLength),
              });
              return new Response(
                method === "head" ? null : new Uint8Array(asset.bytes),
                { status: 200, headers },
              );
            };
            if (decodedPath === "/" || decodedPath === "/index.html") {
              return serveStatic("index.html", "no-store");
            }
            const assetRel = decodedPath.startsWith("/")
              ? decodedPath.slice(1)
              : decodedPath;
            try {
              return serveStatic(
                assetRel,
                assetRel === "index.html" ? "no-store" : "no-cache",
              );
            } catch (err) {
              if (err instanceof ServeFsError && err.status === 404) {
                const baseName = path.posix.basename(decodedPath);
                if (
                  !decodedPath.startsWith("/api/") &&
                  !decodedPath.startsWith("/assets/") &&
                  !baseName.includes(".")
                ) {
                  return serveStatic("index.html", "no-store");
                }
              }
              throw err;
            }
          }

          if (url.pathname === "/api/bootstrap") {
            const hasValidHeader = constantTimeTokenEqual(
              req.headers.get("x-nodetto-token"),
              token,
            );
            const disclose = policy.discloseTokenInBootstrap || hasValidHeader;
            return jsonResponse(200, {
              mode: "serve",
              protocolVersion: 1,
              readonly: policy.readonly,
              workspaceName: path.basename(fs.workspaceRoot),
              initialFile: fs.initialFile,
              token: disclose ? token : null,
              tokenRequired: !disclose,
            });
          }

          if (url.pathname === "/api/files") {
            const dir = query.get("dir") ?? "";
            const entries = fs.listDirectory(dir);
            const normSegs = normalizeRelPath(dir, true);
            const normDir = normSegs ? normSegs.join("/") : "";
            return jsonResponse(200, { dir: normDir, entries });
          }

          if (url.pathname === "/api/file" && method === "get") {
            const relPath = query.get("path");
            if (relPath === undefined) {
              return errorResponse(400, "Missing required query param: path");
            }
            const text = fs.readDocumentText(relPath);
            return new Response(text, {
              status: 200,
              headers: securityHeaders("text/plain; charset=utf-8", "no-store"),
            });
          }

          if (url.pathname === "/api/file-bytes") {
            const relPath = query.get("path");
            if (relPath === undefined) {
              return errorResponse(400, "Missing required query param: path");
            }
            const bytes = fs.readDocumentBytes(relPath);
            return new Response(new Uint8Array(bytes), {
              status: 200,
              headers: securityHeaders("application/octet-stream", "no-store"),
            });
          }

          if (url.pathname === "/api/file" && method === "put") {
            const relPath = query.get("path");
            if (relPath === undefined) {
              return errorResponse(400, "Missing required query param: path");
            }
            const clientId = resolveClientId(
              req.headers.get("x-nodetto-client"),
            );
            const createOnly = req.headers.get("if-none-match")?.trim() === "*";
            const bodyBytes = await readBodyWithLimit(req, MAX_DOCUMENT_BYTES);
            let text: string;
            try {
              text = new TextDecoder("utf-8", { fatal: true }).decode(
                bodyBytes,
              );
            } catch {
              return errorResponse(400, "Request body is not valid UTF-8");
            }
            await fs.writeDocument(relPath, text, { createOnly });
            const normSegs = normalizeRelPath(relPath, false);
            const normalized = normSegs ? normSegs.join("/") : relPath;
            watchManager.recordSelfWriteBytes(clientId, normalized, bodyBytes);
            return jsonResponse(200, { ok: true, path: normalized });
          }

          if (url.pathname === "/api/autosave-path") {
            if (method !== "post") {
              return errorResponse(405, "Method not allowed");
            }
            const body = await readJsonControlBody(req);
            const name = body.name;
            if (
              name !== undefined &&
              name !== null &&
              typeof name !== "string"
            ) {
              return errorResponse(400, "name must be a string or null");
            }
            const allocated = fs.allocateAutosavePath(name ?? null);
            return jsonResponse(200, { path: allocated });
          }

          if (url.pathname === "/api/attachments" && method === "get") {
            const documentPath = query.get("documentPath");
            const relative = query.get("relative");
            if (documentPath === undefined || relative === undefined) {
              return errorResponse(
                400,
                "Missing required query params: documentPath and relative",
              );
            }
            const bytes = fs.readAttachment(documentPath, relative);
            return new Response(new Uint8Array(bytes), {
              status: 200,
              headers: securityHeaders("application/octet-stream", "no-store"),
            });
          }

          if (url.pathname === "/api/attachments" && method === "post") {
            const documentPath = query.get("documentPath");
            const extension = query.get("extension");
            if (documentPath === undefined || extension === undefined) {
              return errorResponse(
                400,
                "Missing required query params: documentPath and extension",
              );
            }
            const bytes = await readBodyWithLimit(req, MAX_DOCUMENT_BYTES);
            const storedPath = await fs.storeAttachment(
              documentPath,
              extension,
              bytes,
            );
            return jsonResponse(200, { path: storedPath });
          }

          if (url.pathname === "/api/recent") {
            if (method === "get") {
              return jsonResponse(200, { entries: fs.listRecent() });
            }
            if (method === "post") {
              const body = await readJsonControlBody(req);
              if (typeof body.path !== "string") {
                return errorResponse(400, "Missing string field: path");
              }
              return jsonResponse(200, { entries: fs.addRecent(body.path) });
            }
            if (method === "delete") {
              const relPath = query.get("path");
              if (relPath === undefined) {
                return errorResponse(400, "Missing required query param: path");
              }
              return jsonResponse(200, { entries: fs.removeRecent(relPath) });
            }
          }

          if (url.pathname === "/api/watch") {
            const clientId = resolveClientId(
              req.headers.get("x-nodetto-client"),
            );
            if (method === "post") {
              const body = await readJsonControlBody(req);
              if (typeof body.path !== "string") {
                return errorResponse(400, "Missing string field: path");
              }
              const watchedPath = watchManager.setWatch(clientId, body.path);
              return jsonResponse(200, { ok: true, path: watchedPath });
            }
            if (method === "delete") {
              watchManager.clearWatch(clientId);
              return jsonResponse(200, { ok: true });
            }
          }

          if (url.pathname === "/api/events") {
            const clientId = resolveClientId(
              req.headers.get("x-nodetto-client"),
              query.get("client") ?? null,
            );
            const encoder = new TextEncoder();
            let detach: (() => void) | null = null;
            let closed = false;
            const cleanup = (
              controller?: ReadableStreamDefaultController<Uint8Array>,
            ) => {
              if (closed) return;
              closed = true;
              const fn = detach;
              detach = null;
              fn?.();
              if (controller) {
                try {
                  controller.close();
                } catch {
                  // already closed
                }
              }
            };
            const stream = new ReadableStream<Uint8Array>({
              start(controller) {
                if (req.signal.aborted) {
                  cleanup(controller);
                  return;
                }
                let syncSendFailed = false;
                const sink: SseSink = {
                  send(chunk: string) {
                    if (closed) return;
                    try {
                      controller.enqueue(encoder.encode(chunk));
                    } catch {
                      if (detach === null) {
                        closed = true;
                        syncSendFailed = true;
                        try {
                          controller.close();
                        } catch {
                          // already closed
                        }
                      } else {
                        cleanup(controller);
                      }
                    }
                  },
                  close() {
                    cleanup(controller);
                  },
                };
                detach = watchManager.attachStream(clientId, sink);
                if (syncSendFailed || req.signal.aborted) {
                  const fn = detach;
                  detach = null;
                  closed = true;
                  fn?.();
                  try {
                    controller.close();
                  } catch {
                    // already closed
                  }
                  return;
                }
                req.signal.addEventListener(
                  "abort",
                  () => {
                    cleanup(controller);
                  },
                  { once: true },
                );
              },
              cancel() {
                cleanup();
              },
            });
            return new Response(stream, {
              status: 200,
              headers: securityHeaders(
                "text/event-stream; charset=utf-8",
                "no-store",
                { Connection: "keep-alive" },
              ),
            });
          }

          return errorResponse(404, "Not found");
        } catch (err) {
          if (err instanceof ServeFsError) {
            return errorResponse(err.status, err.message);
          }
          return errorResponse(
            500,
            err instanceof Error ? err.message : "Internal server error",
          );
        }
      },
    });
  } catch (err) {
    watchManager.close();
    fs.close();
    throw err;
  }

  // Update boundPort immediately after bind (handles --port 0) before printing or accepting traffic.
  const actualPort = server.port ?? policy.boundPort;
  policy.boundPort = actualPort;

  const formattedHost = formatHostForUrl(policy.bindHost);
  const baseUrl = `http://${formattedHost}:${actualPort}/`;
  const browserUrl = buildBrowserUrl(
    policy.bindHost,
    actualPort,
    token,
    policy.discloseTokenInBootstrap,
  );

  stdout(`Nodetto serve listening on ${baseUrl}\n`);
  stdout(`Workspace: ${fs.workspaceRoot}\n`);
  if (fs.initialFile !== null) {
    stdout(`Initial file: ${fs.initialFile}\n`);
  }
  if (policy.readonly) {
    stdout("Mode: readonly\n");
  }
  if (!policy.discloseTokenInBootstrap) {
    stdout(`Browser URL: ${browserUrl}\n`);
  }

  // Launch browser BEFORE activating Linux Landlock so xdg-open can exec.
  if (parsed.open) {
    try {
      if (options.launchBrowserFn) {
        options.launchBrowserFn(browserUrl);
      } else {
        launchBrowser(browserUrl, process.platform);
      }
    } catch (err) {
      stderr(
        `Warning: failed to launch browser: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
  }

  try {
    fs.activateProcessSandbox();
  } catch (err) {
    server.stop(true);
    watchManager.close();
    fs.close();
    throw err;
  }

  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    watchManager.close();
    server.stop(true);
    fs.close();
  };

  return {
    server,
    url: baseUrl,
    browserUrl,
    host: policy.bindHost,
    port: actualPort,
    token,
    policy,
    workspaceRoot: fs.workspaceRoot,
    initialFile: fs.initialFile,
    stop,
  };
}

export async function runServeCommand(
  args: readonly string[],
  options: StartServeServerOptions = {},
): Promise<number> {
  const stderr = options.stderr ?? ((s: string) => process.stderr.write(s));
  let started: StartedServeServer | null = null;
  let signalReceived = false;
  let resolveExit: ((code: number) => void) | null = null;
  let done = false;

  const cleanupHandlers = () => {
    process.off("SIGINT", shutdown);
    process.off("SIGTERM", shutdown);
  };

  const shutdown = () => {
    if (done) return;
    signalReceived = true;
    if (started !== null) {
      done = true;
      cleanupHandlers();
      started.stop();
      resolveExit?.(0);
    }
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  try {
    started = startServeServer(args, options);
  } catch (err) {
    done = true;
    cleanupHandlers();
    if (err instanceof ServeArgsError || err instanceof ServeFsError) {
      stderr(`nodetto-cli serve: ${err.message}\n`);
      return 2;
    }
    stderr(
      `nodetto-cli serve: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return 2;
  }

  if (signalReceived) {
    done = true;
    cleanupHandlers();
    started.stop();
    return 0;
  }

  return await new Promise<number>((resolve) => {
    resolveExit = resolve;
  });
}
