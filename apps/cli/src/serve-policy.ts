import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

export const MAX_REL_PATH_BYTES = 1024;
export const MAX_TOKEN_BYTES = 256;
export const SELF_WRITE_WINDOW_MS = 500;
export const utf8ByteLen = (s: string): number => Buffer.byteLength(s, "utf8");
export const asciiLowerChar = (c: string): string =>
  /^[A-Z]$/.test(c) ? c.toLowerCase() : c;
export const asciiLower = (s: string): string =>
  Array.from(s, asciiLowerChar).join("");
export const isSafeSegmentChar = (c: string): boolean => {
  const n = c.codePointAt(0) ?? 0;
  return n >= 32 && n !== 127 && c !== "/" && c !== "\\" && c !== ":";
};
export const isValidSegment = (s: string): boolean =>
  s !== "" && s !== "." && s !== ".." && Array.from(s).every(isSafeSegmentChar);
export const isValidAttachmentSegment = (s: string): boolean =>
  isValidSegment(s) &&
  !/[%?#]/.test(s) &&
  !s.startsWith(" ") &&
  !s.endsWith(" ");
export function normalizeRelPath(
  raw: string,
  allowEmpty: boolean,
): string[] | null {
  if (utf8ByteLen(raw) > MAX_REL_PATH_BYTES) return null;
  if (!raw) return allowEmpty ? [] : null;
  const parts = raw.split("/");
  return parts.every(isValidSegment) ? parts : null;
}
export function normalizeAttachmentPath(raw: string): string[] | null {
  const parts = normalizeRelPath(raw, false);
  return parts?.every(isValidAttachmentSegment) ? parts : null;
}
export const isWithinRoot = (
  root: readonly string[],
  target: readonly string[],
): boolean =>
  root.length <= target.length && root.every((s, i) => s === target[i]);
export const isStrictDescendant = (
  root: readonly string[],
  target: readonly string[],
): boolean => root.length < target.length && isWithinRoot(root, target);
export function resolveInWorkspace(
  root: readonly string[],
  raw: string,
  allowEmpty: boolean,
): string[] | null {
  const p = normalizeRelPath(raw, allowEmpty);
  return p ? [...root, ...p] : null;
}
export function resolveAttachmentInWorkspace(
  root: readonly string[],
  docRaw: string,
  attRaw: string,
): string[] | null {
  const doc = normalizeRelPath(docRaw, false);
  const att = normalizeAttachmentPath(attRaw);
  return doc && att ? [...root, ...doc.slice(0, -1), ...att] : null;
}
export const canonicalHost = (host: string): string =>
  asciiLower(
    host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host,
  );
export const isLoopbackHost = (host: string): boolean =>
  ["127.0.0.1", "localhost", "::1"].includes(canonicalHost(host));
export const isWildcardHost = (host: string): boolean =>
  ["0.0.0.0", "::"].includes(canonicalHost(host));
export const isValidTokenChar = (c: string): boolean => {
  const n = c.codePointAt(0) ?? 0;
  return n >= 33 && n <= 126;
};
export const isValidToken = (token: string): boolean =>
  token.length > 0 &&
  utf8ByteLen(token) <= MAX_TOKEN_BYTES &&
  Array.from(token).every(isValidTokenChar);
export interface ServeConfigInput {
  host: string;
  port: number;
  token: string | null;
  readonly: boolean;
}
export type ConfigError =
  | "emptyHost"
  | "portOutOfRange"
  | "nonLoopbackRequiresToken"
  | "invalidToken";
export interface ServePolicy {
  bindHost: string;
  boundPort: number;
  loopback: boolean;
  wildcard: boolean;
  readonly: boolean;
  discloseTokenInBootstrap: boolean;
}
export function validateServeConfig(
  input: ServeConfigInput,
): { ok: ServePolicy } | { error: ConfigError } {
  if (
    !input.host ||
    utf8ByteLen(input.host) > 256 ||
    !Array.from(input.host).every(isValidTokenChar)
  )
    return { error: "emptyHost" };
  if (!Number.isInteger(input.port) || input.port < 0 || input.port > 65535)
    return { error: "portOutOfRange" };
  if (input.token !== null && !isValidToken(input.token))
    return { error: "invalidToken" };
  const loopback = isLoopbackHost(input.host);
  if (!loopback && input.token === null)
    return { error: "nonLoopbackRequiresToken" };
  return {
    ok: {
      bindHost: canonicalHost(input.host),
      boundPort: input.port,
      loopback,
      wildcard: isWildcardHost(input.host),
      readonly: input.readonly,
      discloseTokenInBootstrap: loopback,
    },
  };
}
export interface HostPort {
  host: string;
  port: number | null;
}
export type HttpMethod =
  | "get"
  | "head"
  | "post"
  | "put"
  | "delete"
  | "options"
  | "other";
export type RouteClass =
  | "publicStatic"
  | "bootstrap"
  | "apiRead"
  | "apiSession"
  | "apiMutate"
  | "apiEvents";
export type AuthDecision =
  | "allow"
  | "denyHost"
  | "denyOrigin"
  | "denyToken"
  | "denyReadonly"
  | "denyMethod";
export interface RequestContext {
  method: HttpMethod;
  route: RouteClass;
  hostHeader: string | null;
  originHeader: string | null;
  headerToken: string | null;
  queryToken: string | null;
}
export function parsePort(raw: string): number | null {
  if (!/^[1-9][0-9]*$/.test(raw)) return null;
  const n = Number(raw);
  return n <= 65535 ? n : null;
}
export function parseHostPort(raw: string): HostPort | null {
  let host: string;
  let port: number | null = null;
  if (raw.startsWith("[")) {
    const m = /^\[([^\]]+)\](?::([^:]*))?$/.exec(raw);
    if (!m || !m[1] || !/^[a-zA-Z0-9.:-]+$/.test(m[1]) || isIP(m[1]) !== 6)
      return null;
    host = m[1];
    if (m[2] !== undefined) {
      port = parsePort(m[2]);
      if (port === null) return null;
    }
  } else {
    const m = /^([a-zA-Z0-9.-]+)(?::([^:]*))?$/.exec(raw);
    if (!m || !m[1]) return null;
    host = m[1];
    if (m[2] !== undefined) {
      port = parsePort(m[2]);
      if (port === null) return null;
    }
  }
  return { host, port };
}
export function parseOrigin(raw: string): [string, HostPort] | null {
  const parts = raw.split("://");
  if (parts.length !== 2 || parts[0] !== "http" || parts[1] === undefined)
    return null;
  const hp = parseHostPort(parts[1]);
  return hp ? ["http", hp] : null;
}
export const isAllowedHost = (pol: ServePolicy, hp: HostPort): boolean =>
  (hp.port ?? 80) === pol.boundPort &&
  (pol.loopback
    ? isLoopbackHost(hp.host)
    : pol.wildcard ||
      isLoopbackHost(hp.host) ||
      canonicalHost(hp.host) === pol.bindHost);
export function isAllowedMethod(
  route: RouteClass,
  method: HttpMethod,
): boolean {
  switch (route) {
    case "publicStatic":
      return method === "get" || method === "head";
    case "bootstrap":
    case "apiRead":
    case "apiEvents":
      return method === "get";
    case "apiSession":
      return method === "post" || method === "delete";
    case "apiMutate":
      return method === "put" || method === "post";
  }
}
function tokenEqual(actual: string | null, expected: string): boolean {
  if (actual === null) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function authorizeRequest(
  pol: ServePolicy,
  expectedToken: string,
  req: RequestContext,
): AuthDecision {
  const hp = req.hostHeader === null ? null : parseHostPort(req.hostHeader);
  if (!hp || !isAllowedHost(pol, hp)) return "denyHost";
  if (req.originHeader !== null) {
    const origin = parseOrigin(req.originHeader);
    if (
      !origin ||
      asciiLower(origin[1].host) !== asciiLower(hp.host) ||
      (origin[1].port ?? 80) !== pol.boundPort
    )
      return "denyOrigin";
  }
  if (!isAllowedMethod(req.route, req.method)) return "denyMethod";
  if (pol.readonly && req.route === "apiMutate") return "denyReadonly";
  if (req.route === "publicStatic" || req.route === "bootstrap") return "allow";
  return tokenEqual(req.headerToken, expectedToken) ||
    (req.route === "apiEvents" && tokenEqual(req.queryToken, expectedToken))
    ? "allow"
    : "denyToken";
}
export interface SelfWrite {
  path: string[];
  digest: string;
  expiresAtMs: number;
}
export interface WatchState {
  watched: string[] | null;
  lastSelfWrite: SelfWrite | null;
}
export const watchSet = (st: WatchState, path: string[]): WatchState => ({
  ...st,
  watched: path,
  lastSelfWrite: null,
});
export const watchClear = (st: WatchState): WatchState => ({
  ...st,
  watched: null,
  lastSelfWrite: null,
});
export const recordSelfWrite = (
  st: WatchState,
  path: string[],
  digest: string,
  nowMs: number,
): WatchState => ({
  ...st,
  lastSelfWrite: { path, digest, expiresAtMs: nowMs + SELF_WRITE_WINDOW_MS },
});
const samePath = (a: readonly string[] | null, b: readonly string[]): boolean =>
  a !== null && a.length === b.length && isWithinRoot(a, b);
export function onFsEvent(
  st: WatchState,
  eventPath: string[],
  eventDigest: string,
  nowMs: number,
): [boolean, WatchState] {
  if (!samePath(st.watched, eventPath)) return [false, st];
  const sw = st.lastSelfWrite;
  if (
    sw &&
    samePath(sw.path, eventPath) &&
    sw.digest === eventDigest &&
    nowMs <= sw.expiresAtMs
  )
    return [false, st];
  return [true, { ...st, lastSelfWrite: null }];
}
