import { afterAll, expect, test } from "bun:test";
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  browserLaunchSpec,
  buildBrowserUrl,
  parseServeArgs,
  ServeArgsError,
} from "./serve-args";
const root = mkdtempSync(path.join(os.tmpdir(), "nodetto-serve-args-"));
const assets = path.join(root, "assets");
mkdirSync(assets);
writeFileSync(path.join(assets, "index.html"), "ok");
const env = { NODETTO_SERVE_ASSETS_DIR: assets };
afterAll(() => rmSync(root, { recursive: true, force: true }));
test("defaults, files and explicit flags", () => {
  writeFileSync(path.join(root, "file.jsonl"), "");
  expect(parseServeArgs([], env, root)).toMatchObject({
    workspaceRoot: realpathSync(root),
    initialFile: null,
    open: false,
    policy: { bindHost: "127.0.0.1", boundPort: 4747 },
  });
  expect(
    parseServeArgs(
      [
        "file.jsonl",
        "--host",
        "0.0.0.0",
        "--port",
        "0",
        "--token",
        "abc",
        "--open",
        "--readonly",
        "--assets-dir",
        assets,
      ],
      {},
      root,
    ),
  ).toMatchObject({
    initialFile: "file.jsonl",
    open: true,
    policy: { boundPort: 0, readonly: true },
  });
  expect(parseServeArgs(["--open", "--no-open"], env, root).open).toBe(false);
});
test("invalid arguments and assets fail with exit 2", () => {
  for (const args of [
    ["missing"],
    ["--host", "0.0.0.0"],
    ["--port", "65536"],
    ["--port", "-1"],
    ["--token"],
    ["--unknown"],
    ["a", "b"],
    ["--assets-dir", "missing"],
  ]) {
    try {
      parseServeArgs(args, env, root);
      throw new Error("expected failure");
    } catch (error) {
      expect(error).toBeInstanceOf(ServeArgsError);
      expect((error as ServeArgsError).exitCode).toBe(2);
    }
  }
  expect(() =>
    parseServeArgs([], { NODETTO_SERVE_ASSETS_DIR: "missing" }, root),
  ).toThrow(ServeArgsError);
  expect(() => parseServeArgs(["--assets-dir", root], env, root)).toThrow(
    ServeArgsError,
  );
});
test("inline value flags and end-of-options preserve their values", () => {
  writeFileSync(path.join(root, "-dash.jsonl"), "");
  const parsed = parseServeArgs(
    [
      "--host=0.0.0.0",
      "--port=0",
      "--token=local+demo%20&a=b",
      `--assets-dir=${assets}`,
    ],
    {},
    root,
  );
  expect(parsed.policy).toEqual({
    bindHost: "0.0.0.0",
    boundPort: 0,
    loopback: false,
    wildcard: true,
    readonly: false,
    discloseTokenInBootstrap: false,
  });
  expect(parsed.token).toBe("local+demo%20&a=b");
  expect(parsed.assetsDir).toBe(realpathSync(assets));
  expect(parseServeArgs(["--token=--secret"], env, root).token).toBe(
    "--secret",
  );
  expect(parseServeArgs(["--", "-dash.jsonl"], env, root).initialFile).toBe(
    "-dash.jsonl",
  );
});
test("invalid inline flags and empty asset paths fail with exit 2", () => {
  const cases: Array<[string[], NodeJS.ProcessEnv, string]> = [
    [["--", "file.jsonl", "-dash.jsonl"], env, root],
    [["--open=true"], env, root],
    [["--no-open=true"], env, root],
    [["--readonly=true"], env, root],
    [["--assets-dir="], env, assets],
    [["--assets-dir", ""], env, assets],
    [[], { NODETTO_SERVE_ASSETS_DIR: root }, root],
  ];
  for (const [args, environment, cwd] of cases) {
    let error: unknown;
    try {
      parseServeArgs(args, environment, cwd);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ServeArgsError);
    expect((error as ServeArgsError).exitCode).toBe(2);
  }
});
test("RFC 3986 fragment and shell-free platform specs", () => {
  const token = "local+demo%20&a=b!'()*";
  const url = buildBrowserUrl("::1", 4747, token, false);
  expect(url).toBe(
    "http://[::1]:4747/#token=local%2Bdemo%2520%26a%3Db%21%27%28%29%2A",
  );
  expect(decodeURIComponent(url.split("#token=")[1] ?? "")).toBe(token);
  expect(buildBrowserUrl("localhost", 4747, token, true)).toBe(
    "http://localhost:4747/",
  );
  expect(browserLaunchSpec(url, "darwin")).toEqual({
    command: "/usr/bin/open",
    args: [url],
  });
  expect(browserLaunchSpec(url, "linux")).toEqual({
    command: "xdg-open",
    args: [url],
  });
  expect(browserLaunchSpec(url, "win32")).toEqual({
    command: "rundll32.exe",
    args: ["url.dll,FileProtocolHandler", url],
  });
});
