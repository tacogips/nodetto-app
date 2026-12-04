import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  isValidTokenChar,
  onFsEvent,
  recordSelfWrite,
  type WatchState,
  watchClear,
  watchSet,
} from "./serve-policy";

export const DEFAULT_CLIENT_ID = "default";
export const isValidClientId = (raw: string): boolean =>
  raw.length > 0 && raw.length <= 64 && Array.from(raw).every(isValidTokenChar);
export type SseSink = { send(chunk: string): void; close(): void };
export type WatchDirIdentity = unknown;
export type WatchProbeResult =
  | { readonly kind: "present"; readonly bytes: Uint8Array }
  | { readonly kind: "deleted" }
  | { readonly kind: "leafDenied" }
  | { readonly kind: "parentDenied" };
type InitialProbe = Extract<WatchProbeResult, { kind: "present" | "deleted" }>;
export type ResolvedWatchTarget<T = WatchDirIdentity> = {
  readonly relPath: string;
  readonly parentRel: string;
  readonly dirId: T;
  readonly initialProbe: InitialProbe;
};
type Target<T> = ResolvedWatchTarget<T> & {
  lastDigest: string | null;
  refCount: number;
};
type Subscription<T> = {
  state: WatchState;
  target: Target<T> | null;
  streams: Set<SseSink>;
  hadStream: boolean;
};
const digest = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

export class ServeWatchManager<T = WatchDirIdentity> {
  private readonly subscriptions = new Map<string, Subscription<T>>();
  private readonly targets = new Set<Target<T>>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private readonly keepalives = new Map<
    SseSink,
    ReturnType<typeof setInterval>
  >();
  private readonly nowMs: () => number;
  constructor(
    private readonly options: {
      resolveWatchTarget: (relPath: string) => ResolvedWatchTarget<T>;
      probeWatchedFile: (
        relPath: string,
        expectedParentDirId: T,
      ) => WatchProbeResult;
      nowMs?: () => number;
      pollIntervalMs?: number;
      keepaliveMs?: number;
    },
  ) {
    this.nowMs = options.nowMs ?? Date.now;
  }
  private subscription(clientId: string): Subscription<T> {
    let sub = this.subscriptions.get(clientId);
    if (!sub) {
      sub = {
        state: { watched: null, lastSelfWrite: null },
        target: null,
        streams: new Set(),
        hadStream: false,
      };
      this.subscriptions.set(clientId, sub);
    }
    return sub;
  }
  private release(sub: Subscription<T>): void {
    if (sub.target && --sub.target.refCount === 0)
      this.targets.delete(sub.target);
    sub.target = null;
    sub.state = watchClear(sub.state);
    if (this.targets.size === 0 && this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
  setWatch(clientId: string, relPath: string): string {
    const resolved = this.options.resolveWatchTarget(relPath);
    const sub = this.subscription(clientId);
    let target = [...this.targets].find(
      (t) =>
        t.relPath === resolved.relPath &&
        t.parentRel === resolved.parentRel &&
        isDeepStrictEqual(t.dirId, resolved.dirId),
    );
    // Retain the shared observation when a client selects its current path.
    if (sub.target !== target || !target) {
      this.release(sub);
      if (!target) {
        target = {
          ...resolved,
          lastDigest:
            resolved.initialProbe.kind === "present"
              ? digest(resolved.initialProbe.bytes)
              : null,
          refCount: 0,
        };
        this.targets.add(target);
      }
      target.refCount++;
      sub.target = target;
    }
    sub.state = watchSet(sub.state, resolved.relPath.split("/"));
    if (this.pollTimer === null)
      this.pollTimer = setInterval(
        () => this.pollOnce(),
        this.options.pollIntervalMs ?? 100,
      );
    return resolved.relPath;
  }
  clearWatch(clientId: string): void {
    const sub = this.subscriptions.get(clientId);
    if (!sub) return;
    this.release(sub);
    if (!sub.streams.size) this.subscriptions.delete(clientId);
  }
  recordSelfWriteBytes(
    clientId: string,
    relPath: string,
    bytes: Uint8Array,
  ): void {
    const sub = this.subscriptions.get(clientId);
    if (sub)
      sub.state = recordSelfWrite(
        sub.state,
        relPath.split("/"),
        digest(bytes),
        this.nowMs(),
      );
    this.pollOnce(relPath);
  }
  attachStream(clientId: string, sink: SseSink): () => void {
    const sub = this.subscription(clientId);
    sub.streams.add(sink);
    sub.hadStream = true;
    sink.send("event: ready\ndata: {}\n\n");
    const timer = setInterval(
      () => sink.send(": keepalive\n\n"),
      this.options.keepaliveMs ?? 20_000,
    );
    this.keepalives.set(sink, timer);
    let detached = false;
    return () => {
      if (detached) return;
      detached = true;
      clearInterval(timer);
      this.keepalives.delete(sink);
      sub.streams.delete(sink);
      if (
        sub.streams.size === 0 &&
        sub.hadStream &&
        this.subscriptions.get(clientId) === sub
      )
        this.clearWatch(clientId);
    };
  }
  pollOnce(relPath?: string): void {
    for (const target of [...this.targets]) {
      if (
        !this.targets.has(target) ||
        (relPath !== undefined && target.relPath !== relPath)
      )
        continue;
      const result = this.options.probeWatchedFile(
        target.relPath,
        target.dirId,
      );
      if (result.kind === "parentDenied" || result.kind === "leafDenied") {
        for (const [clientId, sub] of this.subscriptions) {
          const watched = sub.target;
          if (
            watched &&
            (result.kind === "leafDenied"
              ? watched === target
              : watched.parentRel === target.parentRel &&
                isDeepStrictEqual(watched.dirId, target.dirId))
          )
            this.clearWatch(clientId);
        }
        continue;
      }
      const next = result.kind === "present" ? digest(result.bytes) : null;
      if (next === target.lastDigest) continue;
      target.lastDigest = next;
      for (const sub of this.subscriptions.values()) {
        if (sub.target !== target) continue;
        const [emit, state] = onFsEvent(
          sub.state,
          target.relPath.split("/"),
          next ?? "",
          this.nowMs(),
        );
        sub.state = state;
        if (emit)
          for (const sink of sub.streams)
            sink.send(
              `event: file-changed\ndata: ${JSON.stringify({ path: target.relPath })}\n\n`,
            );
      }
    }
  }
  close(): void {
    if (this.pollTimer !== null) clearInterval(this.pollTimer);
    this.pollTimer = null;
    for (const timer of this.keepalives.values()) clearInterval(timer);
    this.keepalives.clear();
    for (const sub of this.subscriptions.values())
      for (const sink of sub.streams) sink.close();
    this.subscriptions.clear();
    this.targets.clear();
  }
}
export function createServeWatchManager<T>(
  options: ConstructorParameters<typeof ServeWatchManager<T>>[0],
): ServeWatchManager<T> {
  return new ServeWatchManager(options);
}
