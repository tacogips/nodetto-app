import type { WorkspaceFileListing } from "../shell/WorkspaceFileDialog";
import type { FileBackend, FileChangedListener, RecentEntry } from "./backend";
import type { LaunchBackend, LaunchRequest } from "./launch";

export type ServeBootstrap = {
  readonly mode: "serve";
  readonly protocolVersion: 1;
  readonly workspaceName: string;
  readonly initialFile: string | null;
  readonly readonly: boolean;
  readonly token: string | null;
  readonly tokenRequired: boolean;
};
export type ServePickerController = {
  pickOpenPath(): Promise<string | null>;
  pickSavePath(defaultName?: string): Promise<string | null>;
};
export type ServeModeDetection =
  | {
      readonly active: true;
      readonly bootstrap: ServeBootstrap;
      readonly token: string | null;
      readonly hashToken: string | null;
    }
  | { readonly active: false };

export function extractHashToken(hash: string): {
  token: string | null;
  cleanedHash: string;
} {
  const parts = hash.replace(/^#/, "").split("&");
  let token: string | null = null;
  const remaining = parts.filter((part) => {
    if (!part.startsWith("token=")) return true;
    if (token === null) {
      try {
        token = decodeURIComponent(part.slice(6));
      } catch {
        token = null;
      }
    }
    return false;
  });
  const cleaned = remaining.join("&");
  return { token, cleanedHash: cleaned ? `#${cleaned}` : "" };
}

export async function detectServeMode(
  options: {
    fetchImpl?: (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => Promise<Response>;
    location?: Pick<Location, "hash" | "pathname" | "search">;
    history?: Pick<History, "replaceState">;
  } = {},
): Promise<ServeModeDetection> {
  const location = options.location ?? window.location;
  const history = options.history ?? window.history;
  const { token: hashToken, cleanedHash } = extractHashToken(location.hash);
  if (cleanedHash !== location.hash)
    history.replaceState(
      null,
      "",
      `${location.pathname}${location.search}${cleanedHash}`,
    );
  try {
    const headers: Record<string, string> = {};
    if (hashToken !== null) headers["X-Nodetto-Token"] = hashToken;
    const response = await (options.fetchImpl ?? fetch)("/api/bootstrap", {
      headers,
    });
    if (response.status !== 200) return { active: false };
    const bootstrap = (await response.json()) as ServeBootstrap;
    if (bootstrap.mode !== "serve" || bootstrap.protocolVersion !== 1)
      return { active: false };
    return {
      active: true,
      bootstrap,
      token: bootstrap.token,
      hashToken,
    };
  } catch {
    return { active: false };
  }
}

function generateClientId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function")
    return globalThis.crypto.randomUUID();
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    );
  }
  // Minimal test harnesses may not supply Web Crypto.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function createServeFileBackend(options: {
  readonly token: string | null;
  readonly readonly: boolean;
  readonly picker: ServePickerController;
  readonly clientId?: string;
  readonly fetchImpl?: (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => Promise<Response>;
  readonly eventSourceFactory?: (url: string) => EventSource;
}): FileBackend & {
  readonly clientId: string;
  listWorkspaceFiles(dir: string): Promise<WorkspaceFileListing>;
  dispose(): void;
} {
  const clientId = options.clientId ?? generateClientId();
  const fetchImpl = options.fetchImpl ?? fetch;
  const listeners = new Set<FileChangedListener>();
  let source: EventSource | null = null;
  let activeWatchPath: string | null = null;
  let watchGeneration = 0;
  let registeredWatchGen: number | null = null;
  let reconciledWatchGen: number | null = null;
  let streamReady = false;
  let hasConnectedOnce = false;
  let sawError = false;
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (fn: () => Promise<void>): Promise<void> => {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  };
  const request = async (
    url: string,
    init: RequestInit = {},
    client = false,
    missingPath?: string,
  ): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (options.token !== null) headers.set("X-Nodetto-Token", options.token);
    if (client) headers.set("X-Nodetto-Client", clientId);
    const response = await fetchImpl(url, { ...init, headers });
    if (!response.ok) {
      if (response.status === 404 && missingPath !== undefined)
        throw new Error(`file not found: ${missingPath}`);
      let message = `HTTP ${response.status}`;
      try {
        const body = (await response.json()) as { error?: string };
        message = body.error ?? message;
      } catch {
        /* use status */
      }
      throw new Error(message);
    }
    return response;
  };
  const json = async <T>(
    url: string,
    init?: RequestInit,
    client = false,
  ): Promise<T> => (await request(url, init, client)).json() as Promise<T>;
  const body = (value: unknown): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
  const query = (values: Record<string, string>) =>
    Object.entries(values)
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .join("&");
  const emit = (path: string) => {
    for (const listener of listeners) listener(path);
  };
  const current = (path: string, gen: number) =>
    gen === watchGeneration && activeWatchPath === path;
  const reconcile = (path: string, gen: number) => {
    if (
      streamReady &&
      registeredWatchGen === gen &&
      current(path, gen) &&
      reconciledWatchGen !== gen
    ) {
      reconciledWatchGen = gen;
      emit(path);
    }
  };
  const register = async (path: string) => {
    await request("/api/watch", body({ path }), true);
  };
  const stopStream = () => {
    source?.close();
    source = null;
    streamReady = false;
    sawError = false;
  };
  return {
    available: true,
    clientId,
    pickOpenPath: () => options.picker.pickOpenPath(),
    pickSavePath: (name) =>
      options.readonly
        ? Promise.resolve(null)
        : options.picker.pickSavePath(name),
    ...(options.readonly
      ? {}
      : {
          autosavePath: async (name?: string | null) =>
            (
              await json<{ path: string }>(
                "/api/autosave-path",
                body({ name: name ?? null }),
              )
            ).path,
        }),
    listWorkspaceFiles: (dir) =>
      json<WorkspaceFileListing>(`/api/files?${query({ dir })}`),
    readDocument: async (path) =>
      (await request(`/api/file?${query({ path })}`, {}, false, path)).text(),
    readDocumentBytes: async (path) =>
      new Uint8Array(
        await (
          await request(`/api/file-bytes?${query({ path })}`, {}, false, path)
        ).arrayBuffer(),
      ),
    writeDocument: async (path, contents, writeOptions) => {
      if (options.readonly)
        throw new Error("Server is running in read-only mode.");
      await request(
        `/api/file?${query({ path })}`,
        {
          method: "PUT",
          headers: writeOptions?.createOnly ? { "If-None-Match": "*" } : {},
          body: contents,
        },
        true,
      );
    },
    readAttachment: async (documentPath, relative) =>
      new Uint8Array(
        await (
          await request(`/api/attachments?${query({ documentPath, relative })}`)
        ).arrayBuffer(),
      ),
    storeAttachment: async (documentPath, extension, contents) => {
      if (options.readonly)
        throw new Error("Server is running in read-only mode.");
      return (
        await json<{ path: string }>(
          `/api/attachments?${query({ documentPath, extension })}`,
          { method: "POST", body: new Blob([new Uint8Array(contents)]) },
        )
      ).path;
    },
    listRecent: async () =>
      (await json<{ entries: RecentEntry[] }>("/api/recent")).entries,
    addRecent: async (path) =>
      (await json<{ entries: RecentEntry[] }>("/api/recent", body({ path })))
        .entries,
    removeRecent: async (path) =>
      (
        await json<{ entries: RecentEntry[] }>(
          `/api/recent?${query({ path })}`,
          { method: "DELETE" },
        )
      ).entries,
    watch: (path) => {
      activeWatchPath = path;
      registeredWatchGen = null;
      const gen = ++watchGeneration;
      return enqueue(async () => {
        await register(path);
        if (current(path, gen)) {
          registeredWatchGen = gen;
          reconcile(path, gen);
        }
      });
    },
    unwatch: () => {
      activeWatchPath = null;
      registeredWatchGen = null;
      ++watchGeneration;
      return enqueue(async () => {
        await request("/api/watch", { method: "DELETE" }, true);
      });
    },
    onFileChanged: (listener) => {
      listeners.add(listener);
      if (!source) {
        const params: Record<string, string> = {};
        if (options.token !== null) params.token = options.token;
        params.client = clientId;
        const created = (
          options.eventSourceFactory ?? ((url) => new EventSource(url))
        )(`/api/events?${query(params)}`);
        source = created;
        created.addEventListener("ready", () => {
          if (source !== created) return;
          streamReady = true;
          const hadError = sawError;
          sawError = false;
          const path = activeWatchPath;
          const gen = watchGeneration;
          if (!hasConnectedOnce && !hadError) {
            hasConnectedOnce = true;
            if (path !== null) reconcile(path, gen);
            return;
          }
          hasConnectedOnce = true;
          if (path !== null)
            void enqueue(async () => {
              if (!current(path, gen) || source !== created || !streamReady)
                return;
              await register(path);
              if (current(path, gen) && source === created && streamReady) {
                registeredWatchGen = gen;
                reconciledWatchGen = gen;
                emit(path);
              }
            }).catch(() => {});
        });
        created.addEventListener("file-changed", (event) => {
          try {
            const value = JSON.parse((event as MessageEvent<string>).data) as {
              path?: unknown;
            };
            if (typeof value.path === "string") emit(value.path);
          } catch {
            /* ignore malformed events */
          }
        });
        created.addEventListener("error", () => {
          if (source === created) {
            streamReady = false;
            sawError = true;
          }
        });
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stopStream();
      };
    },
    dispose: () => {
      listeners.clear();
      stopStream();
      activeWatchPath = null;
      registeredWatchGen = null;
      ++watchGeneration;
    },
  };
}

export function createServeLaunchBackend(
  initialFile: string | null,
  search = "",
): LaunchBackend {
  const params = new URLSearchParams(search);
  const path = params.get("file") || initialFile;
  const page = params.get("page");
  const number = params.get("pageNumber");
  const pageNumber = number && /^\d+$/.test(number) ? Number(number) : 0;
  let requests: LaunchRequest[] = path
    ? [
        {
          path,
          ...(page ? { page } : {}),
          ...(Number.isSafeInteger(pageNumber) && pageNumber > 0
            ? { pageNumber }
            : {}),
        },
      ]
    : [];
  return {
    takeRequests: async () => {
      const result = requests;
      requests = [];
      return result;
    },
    onOpenRequested: async () => () => {},
  };
}
