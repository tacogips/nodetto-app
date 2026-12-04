import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  lstatSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createServeWatchManager,
  isValidClientId,
  type SseSink,
  type WatchProbeResult,
} from "./serve-watch";

const bytes = (s: string) => new TextEncoder().encode(s);
function fixture() {
  const values = new Map<string, WatchProbeResult>([
    ["dir/a.jsonl", { kind: "present", bytes: bytes("a") }],
    ["dir/b.jsonl", { kind: "present", bytes: bytes("b") }],
  ]);
  let now = 100;
  let probes = 0;
  const manager = createServeWatchManager({
    resolveWatchTarget: (path: string) => {
      if (path === "escape") throw new Error("403");
      const initialProbe = values.get(path) ?? { kind: "deleted" as const };
      if (
        initialProbe.kind === "parentDenied" ||
        initialProbe.kind === "leafDenied"
      )
        throw new Error("403");
      return {
        relPath: path,
        parentRel: "dir",
        dirId: { dev: 1, ino: 2 },
        initialProbe,
      };
    },
    probeWatchedFile: (path: string) => {
      probes++;
      return values.get(path) ?? { kind: "deleted" };
    },
    nowMs: () => now,
    pollIntervalMs: 100000,
    keepaliveMs: 100000,
  });
  function stream(id: string) {
    const messages: string[] = [];
    let closed = false;
    const sink: SseSink = {
      send: (s) => messages.push(s),
      close: () => {
        closed = true;
      },
    };
    const detach = manager.attachStream(id, sink);
    return {
      messages,
      detach,
      get closed() {
        return closed;
      },
    };
  }
  return {
    values,
    manager,
    stream,
    advance: (ms: number) => {
      now += ms;
    },
    probes: () => probes,
  };
}
let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

describe("confined watch manager", () => {
  test("validates ASCII client identifiers", () => {
    expect(isValidClientId("a+%&=b")).toBe(true);
    for (const value of ["", "a b", "é", "x".repeat(65), "a\n"])
      expect(isValidClientId(value)).toBe(false);
  });
  test("notifies only the matching client, once per change and deletion", () => {
    const f = fixture();
    cleanup = () => f.manager.close();
    const a = f.stream("a");
    const b = f.stream("b");
    f.manager.setWatch("a", "dir/a.jsonl");
    f.manager.setWatch("b", "dir/b.jsonl");
    f.values.set("dir/a.jsonl", { kind: "present", bytes: bytes("changed") });
    f.manager.pollOnce();
    f.manager.pollOnce();
    expect(a.messages).toEqual([
      "event: ready\ndata: {}\n\n",
      'event: file-changed\ndata: {"path":"dir/a.jsonl"}\n\n',
    ]);
    expect(b.messages).toHaveLength(1);
    f.values.set("dir/a.jsonl", { kind: "deleted" });
    f.manager.pollOnce();
    f.manager.pollOnce();
    expect(a.messages).toHaveLength(3);
  });
  test("dispatches a local write immediately and suppresses only the writer's matching digest", () => {
    const f = fixture();
    cleanup = () => f.manager.close();
    const a = f.stream("a");
    const b = f.stream("b");
    f.manager.setWatch("a", "dir/a.jsonl");
    f.manager.setWatch("b", "dir/a.jsonl");
    f.values.set("dir/a.jsonl", { kind: "present", bytes: bytes("saved") });
    f.manager.recordSelfWriteBytes("b", "dir/a.jsonl", bytes("saved"));
    expect(a.messages).toHaveLength(2);
    expect(b.messages).toHaveLength(1);
    f.advance(1);
    f.values.set("dir/a.jsonl", { kind: "present", bytes: bytes("external") });
    f.manager.pollOnce();
    expect(a.messages).toHaveLength(3);
    expect(b.messages).toHaveLength(2);
    b.detach();
    f.values.set("dir/a.jsonl", { kind: "deleted" });
    f.manager.pollOnce();
    expect(a.messages).toHaveLength(4);
    expect(b.messages).toHaveLength(2);
    a.detach();
    const count = f.probes();
    f.manager.pollOnce();
    expect(f.probes()).toBe(count);
  });
  for (const cause of ["symlink ELOOP", "unreadable EACCES"]) {
    test(`isolates leaf denial (${cause}) and tears down the parent only on parent denial`, () => {
      const f = fixture();
      cleanup = () => f.manager.close();
      const a = f.stream("a");
      const b = f.stream("b");
      f.manager.setWatch("a", "dir/a.jsonl");
      f.manager.setWatch("b", "dir/b.jsonl");
      f.values.set("dir/a.jsonl", { kind: "leafDenied" });
      f.manager.pollOnce();
      expect(a.messages).toHaveLength(1);
      expect(b.messages).toHaveLength(1);
      f.values.set("dir/a.jsonl", { kind: "present", bytes: bytes("revived") });
      f.values.set("dir/b.jsonl", { kind: "present", bytes: bytes("changed") });
      const beforeSiblingPoll = f.probes();
      f.manager.pollOnce();
      expect(f.probes()).toBe(beforeSiblingPoll + 1);
      expect(a.messages).toHaveLength(1);
      expect(b.messages).toHaveLength(2);
      f.values.set("dir/b.jsonl", { kind: "parentDenied" });
      f.manager.pollOnce();
      expect(b.messages).toHaveLength(2);
      const count = f.probes();
      f.manager.pollOnce();
      expect(f.probes()).toBe(count);
    });
  }
  test("rejects failed registration and handles parent replacement without emitting deletion", () => {
    const f = fixture();
    cleanup = () => f.manager.close();
    const a = f.stream("a");
    const b = f.stream("b");
    expect(() => f.manager.setWatch("a", "escape")).toThrow("403");
    f.manager.setWatch("a", "dir/a.jsonl");
    f.manager.setWatch("b", "dir/b.jsonl");
    f.values.set("dir/a.jsonl", { kind: "parentDenied" });
    f.values.set("dir/b.jsonl", {
      kind: "present",
      bytes: bytes("replacement"),
    });
    f.manager.pollOnce();
    expect(a.messages).toHaveLength(1);
    expect(b.messages).toHaveLength(1);
    const count = f.probes();
    f.manager.pollOnce();
    expect(f.probes()).toBe(count);
  });
  test("stops poll and keepalive timers on clearWatch and disconnect", () => {
    type Handle = ReturnType<typeof setInterval>;
    const active = new Map<Handle, () => void>();
    let nextId = 0;
    const setSpy = spyOn(globalThis, "setInterval").mockImplementation(((
      callback: TimerHandler,
    ) => {
      const handle = ++nextId as unknown as Handle;
      if (typeof callback !== "function") throw new Error("expected callback");
      active.set(handle, callback as () => void);
      return handle;
    }) as unknown as typeof setInterval);
    const clearSpy = spyOn(globalThis, "clearInterval").mockImplementation(
      (handle) => {
        if (handle !== undefined) active.delete(handle as Handle);
      },
    );
    const f = fixture();
    try {
      const a = f.stream("a");
      expect(active.size).toBe(1);
      const keepalive = [...active.values()][0];
      expect(keepalive).toBeDefined();
      keepalive?.();
      expect(a.messages).toContain(": keepalive\n\n");
      f.manager.setWatch("a", "dir/a.jsonl");
      f.manager.setWatch("b", "dir/b.jsonl");
      expect(active.size).toBe(2);
      const poll = [...active.values()][1];
      expect(poll).toBeDefined();
      f.values.set("dir/a.jsonl", { kind: "present", bytes: bytes("changed") });
      poll?.();
      expect(a.messages).toContain(
        'event: file-changed\ndata: {"path":"dir/a.jsonl"}\n\n',
      );
      f.manager.clearWatch("b");
      expect(active.size).toBe(2);
      f.manager.clearWatch("a");
      expect(active.size).toBe(1);
      f.manager.setWatch("a", "dir/a.jsonl");
      expect(active.size).toBe(2);
      a.detach();
      expect(active.size).toBe(0);
    } finally {
      f.manager.close();
      setSpy.mockRestore();
      clearSpy.mockRestore();
    }
  });
  test("close closes streams and disconnect is idempotent", () => {
    const f = fixture();
    const a = f.stream("a");
    f.manager.setWatch("a", "dir/a.jsonl");
    f.manager.close();
    a.detach();
    a.detach();
    expect(a.closed).toBe(true);
  });
  test("transient filesystem parent swap cannot register foreign changes", () => {
    const root = mkdtempSync(join(tmpdir(), "nodetto-watch-"));
    const dir = join(root, "dir");
    const outside = join(root, "outside");
    mkdirSync(dir);
    mkdirSync(outside);
    writeFileSync(join(dir, "a.jsonl"), "workspace");
    writeFileSync(join(outside, "a.jsonl"), "foreign");
    const probe = (): WatchProbeResult => {
      if (lstatSync(dir).isSymbolicLink()) return { kind: "parentDenied" };
      try {
        return { kind: "present", bytes: readFileSync(join(dir, "a.jsonl")) };
      } catch {
        return { kind: "deleted" };
      }
    };
    const manager = createServeWatchManager({
      resolveWatchTarget: (relPath: string) => {
        const initialProbe = probe();
        if (initialProbe.kind !== "present" && initialProbe.kind !== "deleted")
          throw new Error("403");
        return { relPath, parentRel: "dir", dirId: 1, initialProbe };
      },
      probeWatchedFile: probe,
      pollIntervalMs: 100000,
      keepaliveMs: 100000,
    });
    cleanup = () => {
      manager.close();
      rmSync(root, { recursive: true, force: true });
    };
    const messages: string[] = [];
    manager.attachStream("a", {
      send: (s) => messages.push(s),
      close: () => {},
    });
    renameSync(dir, join(root, "held"));
    symlinkSync(outside, dir);
    expect(() => manager.setWatch("a", "dir/a.jsonl")).toThrow("403");
    writeFileSync(join(outside, "a.jsonl"), "changed foreign");
    manager.pollOnce();
    expect(messages).toHaveLength(1);
    unlinkSync(dir);
    renameSync(join(root, "held"), dir);
    manager.setWatch("a", "dir/a.jsonl");
    writeFileSync(join(dir, "a.jsonl"), "changed workspace");
    manager.pollOnce();
    unlinkSync(join(dir, "a.jsonl"));
    manager.pollOnce();
    expect(messages).toHaveLength(3);
  });
});
