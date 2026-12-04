import { spawn } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateServeConfig, type ServePolicy } from "./serve-policy";

export class ServeArgsError extends Error {
  readonly exitCode = 2;
}
export interface ServeArgs {
  policy: ServePolicy;
  token: string | null;
  open: boolean;
  workspaceRoot: string;
  initialFile: string | null;
  assetsDir: string;
}
function validAssets(dir: string): boolean {
  try {
    return (
      statSync(dir).isDirectory() &&
      statSync(path.join(dir, "index.html")).isFile()
    );
  } catch {
    return false;
  }
}
export function parseServeArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
): ServeArgs {
  let host = "127.0.0.1";
  let port = 4747;
  let token: string | null = null;
  let open = false;
  let readonly = false;
  let assets: string | undefined;
  let positional: string | undefined;
  let afterDoubleDash = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (afterDoubleDash) {
      if (arg === undefined || positional !== undefined)
        throw new ServeArgsError(`Unexpected argument: ${arg}`);
      positional = arg;
      continue;
    }
    if (arg === "--") {
      afterDoubleDash = true;
      continue;
    }
    const equals = arg?.indexOf("=") ?? -1;
    const flag = equals < 0 ? arg : arg?.slice(0, equals);
    if (arg === "--open") open = true;
    else if (arg === "--no-open") open = false;
    else if (arg === "--readonly") readonly = true;
    else if (
      flag === "--host" ||
      flag === "--port" ||
      flag === "--assets-dir" ||
      flag === "--token"
    ) {
      const value = equals < 0 ? argv[++i] : arg?.slice(equals + 1);
      if (value === undefined || (equals < 0 && value.startsWith("--")))
        throw new ServeArgsError(`Missing value for ${flag}`);
      if (flag === "--host") host = value;
      else if (flag === "--token") token = value;
      else if (flag === "--assets-dir") {
        if (!value) throw new ServeArgsError("Empty assets directory");
        assets = value;
      } else {
        if (!/^[0-9]+$/.test(value)) throw new ServeArgsError("Invalid port");
        port = Number(value);
      }
    } else if (
      arg?.startsWith("-") ||
      arg === undefined ||
      positional !== undefined
    )
      throw new ServeArgsError(`Unexpected argument: ${arg}`);
    else positional = arg;
  }
  const validated = validateServeConfig({ host, port, token, readonly });
  if ("error" in validated) throw new ServeArgsError(validated.error);
  let workspaceRoot: string;
  let initialFile: string | null = null;
  try {
    const resolved = realpathSync(path.resolve(cwd, positional ?? "."));
    const stat = statSync(resolved);
    if (stat.isDirectory()) workspaceRoot = resolved;
    else if (stat.isFile()) {
      workspaceRoot = path.dirname(resolved);
      initialFile = path.basename(resolved);
    } else throw new Error("Unsupported path");
  } catch {
    throw new ServeArgsError(
      "Workspace path must be an existing file or directory",
    );
  }
  const explicit = assets ?? (env.NODETTO_SERVE_ASSETS_DIR || undefined);
  const sourceDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates =
    explicit !== undefined
      ? [path.resolve(cwd, explicit)]
      : [
          path.resolve(sourceDir, "../../desktop/dist"),
          path.resolve(path.dirname(process.execPath), "../share/nodetto/web"),
          path.resolve(path.dirname(process.execPath), "../Resources/web"),
          path.resolve(path.dirname(process.execPath), "web"),
        ];
  const found = candidates.find(validAssets);
  if (!found)
    throw new ServeArgsError(
      'Cannot locate built desktop web assets (index.html). Run "bun run build" or pass --assets-dir <dir>.',
    );
  return {
    policy: validated.ok,
    token,
    open,
    workspaceRoot,
    initialFile,
    assetsDir: realpathSync(found),
  };
}
export function buildBrowserUrl(
  displayHost: string,
  boundPort: number,
  token: string,
  discloseInBootstrap: boolean,
): string {
  const host =
    displayHost.includes(":") && !displayHost.startsWith("[")
      ? `[${displayHost}]`
      : displayHost;
  const encoded = encodeURIComponent(token).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `http://${host}:${boundPort}/${discloseInBootstrap ? "" : `#token=${encoded}`}`;
}
export function browserLaunchSpec(
  url: string,
  platform: NodeJS.Platform,
): { command: string; args: readonly string[] } {
  if (platform === "darwin") return { command: "/usr/bin/open", args: [url] };
  if (platform === "win32")
    return {
      command: "rundll32.exe",
      args: ["url.dll,FileProtocolHandler", url],
    };
  return { command: "xdg-open", args: [url] };
}
export function launchBrowser(url: string, platform: NodeJS.Platform): void {
  const spec = browserLaunchSpec(url, platform);
  const child = spawn(spec.command, spec.args, {
    shell: false,
    detached: true,
    stdio: "ignore",
  });
  child.on("error", () => {});
  child.unref();
}
