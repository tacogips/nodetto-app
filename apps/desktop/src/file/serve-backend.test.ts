import { Editor, createDefaultRegistry } from "@nodetto/core";
import { serializeDocument } from "@nodetto/io";
import { DocumentSession } from "./session";
import { describe, expect, test } from "bun:test";
import {
  createServeFileBackend,
  createServeLaunchBackend,
  detectServeMode,
  extractHashToken,
} from "./serve-backend";

class FakeSource extends EventTarget {
  closed = false;
  close() {
    this.closed = true;
  }
  ready() {
    this.dispatchEvent(new Event("ready"));
  }
  error() {
    this.dispatchEvent(new Event("error"));
  }
}
const picker = {
  pickOpenPath: async () => null,
  pickSavePath: async () => null,
};
const tick = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("serve backend", () => {
  test("scrubs and decodes a punctuation token once before bootstrap", async () => {
    expect(
      extractHashToken("#x=1&token=local%2Bdemo%2520%26a%3Db&y=2"),
    ).toEqual({ token: "local+demo%20&a=b", cleanedHash: "#x=1&y=2" });
    const calls: string[] = [];
    const result = await detectServeMode({
      location: {
        hash: "#token=local%2Bdemo%2520%26a%3Db",
        pathname: "/",
        search: "",
      },
      history: {
        replaceState: (_a, _b, url) => {
          calls.push(String(url));
        },
      },
      fetchImpl: async (_url, init) => {
        const sent = new Headers(init?.headers).get("X-Nodetto-Token") ?? "";
        calls.push(sent);
        return Response.json({
          mode: "serve",
          protocolVersion: 1,
          token: sent === "local+demo%20&a=b" ? sent : null,
          tokenRequired: sent !== "local+demo%20&a=b",
        });
      },
    });
    expect(calls).toEqual(["/", "local+demo%20&a=b"]);
    expect(result.active && result.token).toBe("local+demo%20&a=b");

    // Invalid hash token on non-loopback: bootstrap.token is authoritative (null)
    const rejected = await detectServeMode({
      location: {
        hash: "#token=WRONG",
        pathname: "/",
        search: "",
      },
      history: { replaceState: () => {} },
      fetchImpl: async () =>
        Response.json({
          mode: "serve",
          protocolVersion: 1,
          readonly: false,
          workspaceName: "ws",
          initialFile: null,
          token: null,
          tokenRequired: true,
        }),
    });
    expect(rejected.active).toBe(true);
    if (rejected.active) {
      expect(rejected.hashToken).toBe("WRONG");
      expect(rejected.token).toBeNull();
      expect(rejected.bootstrap.tokenRequired).toBe(true);
    }
  });
  test("generates and propagates client IDs without randomUUID", async () => {
    const original = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
    Object.defineProperty(crypto, "randomUUID", {
      value: undefined,
      configurable: true,
    });
    try {
      const headers: string[] = [];
      let eventUrl = "";
      const options = {
        token: "secret",
        readonly: false,
        picker,
        fetchImpl: async (_url: RequestInfo | URL, init?: RequestInit) => {
          headers.push(
            new Headers(init?.headers).get("X-Nodetto-Client") ?? "",
          );
          return Response.json({});
        },
        eventSourceFactory: (url: string) => {
          eventUrl = url;
          return new FakeSource() as unknown as EventSource;
        },
      };
      const first = createServeFileBackend(options);
      const second = createServeFileBackend(options);
      expect(first.clientId).toMatch(/^[0-9a-f]{32}$/);
      expect(second.clientId).toMatch(/^[\x21-\x7e]{1,64}$/);
      expect(first.clientId).not.toBe(second.clientId);
      await first.writeDocument("a", "content");
      await first.watch("a");
      await first.unwatch();
      first.onFileChanged(() => {});
      expect(headers).toEqual([first.clientId, first.clientId, first.clientId]);
      expect(eventUrl).toBe(
        `/api/events?token=secret&client=${first.clientId}`,
      );
      first.dispose();
      second.dispose();
    } finally {
      if (original) Object.defineProperty(crypto, "randomUUID", original);
      else Reflect.deleteProperty(crypto, "randomUUID");
    }
  });
  test("writes create-only per operation and gates readonly operations", async () => {
    const calls: RequestInit[] = [];
    const fetchImpl = async (_url: RequestInfo | URL, init?: RequestInit) => {
      calls.push(init ?? {});
      return Response.json({});
    };
    const backend = createServeFileBackend({
      token: "t",
      readonly: false,
      picker,
      clientId: "tab",
      fetchImpl,
    });
    await backend.writeDocument("a", "x", { createOnly: true });
    await backend.writeDocument("a", "y");
    expect(new Headers(calls[0]?.headers).get("If-None-Match")).toBe("*");
    expect(new Headers(calls[1]?.headers).get("If-None-Match")).toBeNull();
    expect(new Headers(calls[0]?.headers).get("X-Nodetto-Client")).toBe("tab");
    let savePickerCalls = 0;
    const ro = createServeFileBackend({
      token: null,
      readonly: true,
      picker: {
        pickOpenPath: async () => null,
        pickSavePath: async () => {
          savePickerCalls++;
          return "should-not-pick.jsonl";
        },
      },
      fetchImpl,
    });
    expect(ro.autosavePath).toBeUndefined();
    expect(await ro.pickSavePath("a.jsonl")).toBeNull();
    expect(savePickerCalls).toBe(0);
    await expect(ro.writeDocument("a", "x")).rejects.toThrow();
    await expect(
      ro.storeAttachment?.("a", "png", new Uint8Array([1])),
    ).rejects.toThrow();
    expect(calls).toHaveLength(2);
  });
  test("maps missing reads and encodes the event URL", async () => {
    let url = "";
    const source = new FakeSource();
    const backend = createServeFileBackend({
      token: "local+demo%20&a=b",
      readonly: false,
      picker,
      clientId: "tab+1",
      fetchImpl: async () =>
        Response.json({ error: "missing" }, { status: 404 }),
      eventSourceFactory: (value) => {
        url = value;
        return source as unknown as EventSource;
      },
    });
    await expect(backend.readDocument("a")).rejects.toThrow(
      "file not found: a",
    );
    await expect(backend.readDocumentBytes?.("a")).rejects.toThrow(
      "file not found: a",
    );
    const stop = backend.onFileChanged(() => {});
    expect(url).toBe(
      "/api/events?token=local%2Bdemo%2520%26a%3Db&client=tab%2B1",
    );
    stop();
    expect(source.closed).toBe(true);
  });
  for (const readyFirst of [true, false])
    test(`reconciles initial registration (ready first: ${readyFirst})`, async () => {
      const source = new FakeSource();
      const events: string[] = [];
      const backend = createServeFileBackend({
        token: null,
        readonly: false,
        picker,
        clientId: "tab",
        fetchImpl: async () => Response.json({}),
        eventSourceFactory: () => source as unknown as EventSource,
      });
      backend.onFileChanged((path) => events.push(path));
      if (readyFirst) source.ready();
      await backend.watch("a");
      if (!readyFirst) source.ready();
      expect(events).toEqual(["a"]);
      backend.dispose();
    });
  test("restores on reconnect and suppresses stale queued restore", async () => {
    const source = new FakeSource();
    const events: string[] = [];
    const paths: string[] = [];
    let release: (() => void) | undefined;
    const backend = createServeFileBackend({
      token: null,
      readonly: false,
      picker,
      clientId: "tab",
      fetchImpl: async (_url, init) => {
        if (init?.method === "POST") {
          paths.push(JSON.parse(String(init.body)).path);
          if (paths.length === 2)
            await new Promise<void>((resolve) => {
              release = resolve;
            });
        }
        return Response.json({});
      },
      eventSourceFactory: () => source as unknown as EventSource,
    });
    backend.onFileChanged((path) => events.push(path));
    source.ready();
    await backend.watch("a");
    source.error();
    source.ready();
    await tick();
    const switching = backend.watch("b");
    release?.();
    await switching;
    await tick();
    expect(paths).toEqual(["a", "a", "b"]);
    expect(events).toEqual(["a", "b"]);
    source.error();
    source.ready();
    await tick();
    expect(paths).toEqual(["a", "a", "b", "b"]);
    expect(events).toEqual(["a", "b", "b"]);
    backend.dispose();
  });
  test("re-registers active watch when error occurs before initial ready", async () => {
    const source = new FakeSource();
    const events: string[] = [];
    const watchPosts: string[] = [];
    const backend = createServeFileBackend({
      token: null,
      readonly: false,
      picker,
      clientId: "tab",
      fetchImpl: async (_url, init) => {
        if (init?.method === "POST") {
          watchPosts.push(JSON.parse(String(init.body)).path);
        }
        return Response.json({});
      },
      eventSourceFactory: () => source as unknown as EventSource,
    });
    backend.onFileChanged((path) => events.push(path));
    await backend.watch("a");
    expect(watchPosts).toEqual(["a"]);
    source.error();
    source.ready();
    await tick();
    expect(watchPosts).toEqual(["a", "a"]);
    expect(events).toEqual(["a"]);
    backend.dispose();
  });
  test("launch override is consumed once", async () => {
    const launch = createServeLaunchBackend(
      "a.jsonl",
      "?file=b.jsonl&pageNumber=2",
    );
    expect(await launch.takeRequests()).toEqual([
      { path: "b.jsonl", pageNumber: 2 },
    ]);
    expect(await launch.takeRequests()).toEqual([]);
  });
});

for (const readyFirst of [true, false]) {
  for (const changed of [true, false]) {
    test(`session reconciles open gap (ready first ${readyFirst}, changed ${changed})`, async () => {
      const source = new FakeSource();
      const editor = new Editor({ registry: createDefaultRegistry() });
      const original = editor.getSnapshot();
      const before = serializeDocument(original);
      const after = serializeDocument({
        ...original,
        title: "Changed on disk",
      });
      let disk = before;
      let reads = 0;
      const backend = createServeFileBackend({
        token: null,
        readonly: false,
        picker,
        clientId: "session",
        eventSourceFactory: () => source as unknown as EventSource,
        fetchImpl: async (url, init) => {
          const path = String(url);
          if (path.startsWith("/api/file?")) {
            reads++;
            const result = disk;
            if (reads === 1 && changed) disk = after;
            return new Response(result);
          }
          if (path === "/api/recent") return Response.json({ entries: [] });
          if (path === "/api/watch" && init?.method === "POST") {
            if (readyFirst) source.ready();
            return Response.json({ ok: true });
          }
          return Response.json({ entries: [] });
        },
      });
      const session = new DocumentSession({ editor, backend });
      await session.openPath("a.jsonl");
      if (!readyFirst) {
        await tick();
        source.ready();
      }
      for (let i = 0; i < 10; i++) await tick();
      expect(editor.getSnapshot().title).toBe(
        changed ? "Changed on disk" : original.title,
      );
      expect(reads).toBe(2);
      session.dispose();
      backend.dispose();
    });
  }
}

test("unwatch before registration resolves suppresses stale invalidation", async () => {
  const source = new FakeSource();
  const events: string[] = [];
  let release: (() => void) | undefined;
  const backend = createServeFileBackend({
    token: null,
    readonly: false,
    picker,
    clientId: "tab",
    eventSourceFactory: () => source as unknown as EventSource,
    fetchImpl: async (_url, init) => {
      if (init?.method === "POST")
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      return Response.json({});
    },
  });
  backend.onFileChanged((path) => events.push(path));
  source.ready();
  const watching = backend.watch("a");
  await tick();
  const stopping = backend.unwatch();
  release?.();
  await watching;
  await stopping;
  expect(events).toEqual([]);
  backend.dispose();
});
