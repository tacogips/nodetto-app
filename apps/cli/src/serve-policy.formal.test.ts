import { expect, test } from "bun:test";
import vectors from "../../../formal/vectors/serve.json";
import {
  authorizeRequest,
  isWithinRoot,
  normalizeRelPath,
  onFsEvent,
  parseHostPort,
  resolveAttachmentInWorkspace,
  resolveInWorkspace,
  validateServeConfig,
  type RequestContext,
  type ServeConfigInput,
  type ServePolicy,
  type WatchState,
} from "./serve-policy";

test("every formal serve vector matches the implementation", () => {
  const counts: Record<string, number> = {};
  for (const vector of vectors.cases) {
    counts[vector.fn] = (counts[vector.fn] ?? 0) + 1;
    const input = vector.in as Record<string, unknown>;
    let actual: unknown;
    switch (vector.fn) {
      case "normalizeRelPath":
        actual = {
          ok: normalizeRelPath(
            input.raw as string,
            input.allowEmpty as boolean,
          ),
        };
        break;
      case "resolveInWorkspace":
        actual = {
          ok: resolveInWorkspace(
            input.root as string[],
            input.raw as string,
            input.allowEmpty as boolean,
          ),
        };
        break;
      case "resolveAttachmentInWorkspace":
        actual = {
          ok: resolveAttachmentInWorkspace(
            input.root as string[],
            input.docRaw as string,
            input.attRaw as string,
          ),
        };
        break;
      case "isWithinRoot":
        actual = {
          ok: isWithinRoot(input.root as string[], input.target as string[]),
        };
        break;
      case "validateServeConfig":
        actual = validateServeConfig(input as unknown as ServeConfigInput);
        break;
      case "authorizeRequest":
        actual = {
          ok: authorizeRequest(
            input.policy as ServePolicy,
            input.expectedToken as string,
            input.request as RequestContext,
          ),
        };
        break;
      case "onFsEvent": {
        const [emit, state] = onFsEvent(
          input.state as WatchState,
          input.eventPath as string[],
          input.eventDigest as string,
          input.nowMs as number,
        );
        actual = { ok: { emit, state } };
        break;
      }
      default:
        throw new Error(`Unknown vector group: ${vector.fn}`);
    }
    expect(actual).toEqual(vector.out);
  }
  expect(counts).toEqual({
    normalizeRelPath: 58,
    resolveInWorkspace: 29,
    resolveAttachmentInWorkspace: 29,
    isWithinRoot: 25,
    validateServeConfig: 48,
    authorizeRequest: 285,
    onFsEvent: 20,
  });
});

test("bracketed IPv6 zone identifiers are rejected", () => {
  expect(parseHostPort("[fe80::1%en0]:4747")).toBeNull();
});
