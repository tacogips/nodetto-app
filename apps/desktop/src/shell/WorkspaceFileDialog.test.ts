import { expect, test } from "bun:test";
import {
  composeWorkspacePath,
  parentWorkspaceDir,
  validateSaveFileName,
  workspaceBreadcrumbs,
} from "./WorkspaceFileDialog.tsx";

test("workspace navigation remains rooted and builds breadcrumbs", () => {
  expect(parentWorkspaceDir("")).toBeNull();
  expect(parentWorkspaceDir("a")).toBe("");
  expect(parentWorkspaceDir("a/b")).toBe("a");
  expect(workspaceBreadcrumbs("docs/erd")).toEqual([
    { label: "Workspace", dir: "" },
    { label: "docs", dir: "docs" },
    { label: "erd", dir: "docs/erd" },
  ]);
  expect(composeWorkspacePath("", "a.jsonl")).toBe("a.jsonl");
  expect(composeWorkspacePath("sub", "a.jsonl")).toBe("sub/a.jsonl");
});

test("save names are trimmed, validated and extended", () => {
  expect(validateSaveFileName(" arch ")).toEqual({
    ok: true,
    name: "arch.jsonl",
  });
  expect(validateSaveFileName("arch.jsonl")).toEqual({
    ok: true,
    name: "arch.jsonl",
  });
  for (const name of [
    "",
    " ",
    ".",
    "..",
    "../escape",
    "a/b",
    "a\\b",
    "C:foo",
    "a\u0001b",
    "a\u007fb",
  ])
    expect(validateSaveFileName(name).ok).toBe(false);
});

test("workspace dialog supports navigation, isolation and save selection in a browser", async () => {
  const { createRequire } = await import("node:module");
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { existsSync } = await import("node:fs");
  const macChrome =
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const chrome =
    process.env.CHROME_PATH ??
    Bun.which("chromium") ??
    Bun.which("google-chrome") ??
    (existsSync(macChrome) ? macChrome : undefined);
  if (!chrome)
    throw new Error("Chrome or Chromium is required; set CHROME_PATH");
  const root = process.cwd();
  const require = createRequire(`${root}/apps/desktop/package.json`);
  const { createServer } = require("vite");
  const solid = require("vite-plugin-solid");
  const html = `<!doctype html><html><body><button id="previous">Previous</button><main id="app"></main><output id="result">pending</output><script type="module">
    import { render } from "solid-js/web";
    import { WorkspaceFileDialog } from "/@fs/${root}/apps/desktop/src/shell/WorkspaceFileDialog.tsx";
    const tick = () => new Promise(resolve => setTimeout(resolve, 50));
    let picked = "", cancelled = 0, leaked = 0;
    document.addEventListener("keydown", () => leaked++); document.addEventListener("keyup", () => leaked++);
    const listFiles = async dir => ({dir, entries: dir ? [{name:"old.jsonl",path:"sub/old.jsonl",kind:"file"}] : [{name:"sub",path:"sub",kind:"dir"},{name:"root.jsonl",path:"root.jsonl",kind:"file"}]});
    document.querySelector('#previous').focus();
    let dispose = render(() => WorkspaceFileDialog({mode:'open',listFiles,onSelect:p=>picked=p,onCancel:()=>cancelled++}), document.querySelector('#app'));
    await tick();
    const upDisabled = document.querySelector('nav button').disabled;
    const filter = document.querySelector('input'); filter.value = 'sub'; filter.dispatchEvent(new Event('input',{bubbles:true}));
    const filtered = document.querySelectorAll('.workspace-file-list button').length === 1;
    document.querySelector('.workspace-file-list button').click();
    filter.value = 'root'; filter.dispatchEvent(new Event('input',{bubbles:true}));
    const hiddenSelectionDisabled = document.querySelector('footer button').disabled;
    document.querySelector('footer button').click();
    const hiddenNotConfirmed = picked === '';
    filter.value = 'sub'; filter.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('.workspace-file-list button').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    await tick();
    const navigated = document.querySelector('nav').textContent.includes('sub');
    filter.value = 'old'; filter.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('nav button').click();
    await tick();
    const upClearsFilter = filter.value === '';
    document.querySelector('.workspace-file-list button').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    await tick();
    filter.value = 'old'; filter.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelectorAll('nav button')[1].click();
    await tick();
    const crumbClearsFilter = filter.value === '';
    document.querySelector('.workspace-file-list button').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    await tick();
    const file = document.querySelector('.workspace-file-list button'); file.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); file.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',bubbles:true}));
    const opened = picked; const cancel = new Event('cancel',{cancelable:true}); document.querySelector('dialog').dispatchEvent(cancel); dispose();
    const restored = document.activeElement.id === 'previous';
    picked = '';
    dispose = render(() => WorkspaceFileDialog({mode:'save',defaultName:'root',listFiles,onSelect:p=>picked=p,onCancel:()=>cancelled++}), document.querySelector('#app'));
    await tick();
    const name = document.querySelectorAll('input')[1];
    const saveFocusesName = document.activeElement === name;
    const warning = document.querySelector('dialog').textContent.includes('File already exists and will be overwritten');
    name.value = '../bad'; name.dispatchEvent(new Event('input',{bubbles:true}));
    const invalid = document.querySelector('footer button').disabled;
    name.value = 'root'; name.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('footer button').click();
    const saved = picked; dispose();
    document.querySelector('#result').textContent = JSON.stringify({upDisabled,filtered,hiddenSelectionDisabled,hiddenNotConfirmed,navigated,upClearsFilter,crumbClearsFilter,opened,leaked,cancelled,prevented:cancel.defaultPrevented,restored,saveFocusesName,warning,invalid,saved});
  </script></body></html>`;
  const server = await createServer({
    configFile: false,
    root: `${root}/apps/desktop`,
    cacheDir: `${root}/target/serve-picker-vite`,
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [
      solid(),
      {
        name: "workspace-picker-test",
        configureServer(vite: {
          transformIndexHtml: (url: string, html: string) => Promise<string>;
          middlewares: {
            use: (
              fn: (
                req: { url?: string },
                res: {
                  setHeader: (name: string, value: string) => void;
                  end: (body: string) => void;
                },
                next: () => void,
              ) => void,
            ) => void;
          };
        }) {
          vite.middlewares.use((req, res, next) => {
            if (req.url !== "/picker-test") return next();
            res.setHeader("Content-Type", "text/html");
            void vite
              .transformIndexHtml("/picker-test", html)
              .then((body) => res.end(body));
          });
        },
      },
    ],
    server: { host: "127.0.0.1", port: 0, watch: null },
    appType: "custom",
  });
  try {
    await server.listen();
    const port = server.httpServer.address().port;
    const { stdout } = await promisify(execFile)(
      chrome,
      [
        "--headless",
        "--disable-gpu",
        "--no-first-run",
        `--user-data-dir=${root}/target/serve-picker-chrome`,
        "--virtual-time-budget=10000",
        "--dump-dom",
        `http://127.0.0.1:${port}/picker-test`,
      ],
      { timeout: 30000, maxBuffer: 4 * 1024 * 1024 },
    );
    expect(stdout).toContain(
      '{"upDisabled":true,"filtered":true,"hiddenSelectionDisabled":true,"hiddenNotConfirmed":true,"navigated":true,"upClearsFilter":true,"crumbClearsFilter":true,"opened":"sub/old.jsonl","leaked":0,"cancelled":1,"prevented":true,"restored":true,"saveFocusesName":true,"warning":true,"invalid":true,"saved":"root.jsonl"}',
    );
  } finally {
    await server.close();
  }
}, 40000);

test("workspace row hover and selection retain contrast in both themes", async () => {
  const css = await Bun.file(
    `${import.meta.dir}/WorkspaceFileDialog.css`,
  ).text();
  const base = await Bun.file(`${import.meta.dir}/../styles/base.css`).text();
  expect(css).not.toMatch(
    /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\b(?:white|black)\b/i,
  );
  const light = base.match(/:root\s*\{([^}]*)\}/)?.[1];
  const dark = base.match(
    /:root\[data-nodetto-theme="dark"\]\s*\{([^}]*)\}/,
  )?.[1];
  expect(light).toBeDefined();
  expect(dark).toBeDefined();
  const color = (block: string, token: string): string => {
    const value = block.match(
      new RegExp(`${token}:\\s*(#[0-9a-f]{6})\\s*;`, "i"),
    )?.[1];
    if (!value) throw new Error(`Missing hex token ${token}`);
    return value;
  };
  const luminance = (hex: string): number => {
    const channels = [1, 3, 5].map((index) => {
      const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
      return value <= 0.04045
        ? value / 12.92
        : ((value + 0.055) / 1.055) ** 2.4;
    });
    return (
      0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
    );
  };
  for (const state of ["hover", "selected"]) {
    const selector = state === "hover" ? ":hover" : ".selected";
    const escaped = selector.replace(/[.:]/g, "\\$&");
    const token = css.match(
      new RegExp(
        `\\.workspace-file-list\\s+button${escaped}\\s*\\{[^}]*background:\\s*var\\((--[\\w-]+)\\)`,
        "s",
      ),
    )?.[1];
    expect(token).toBe(
      state === "hover" ? "--app-chrome-hover" : "--app-chrome-active",
    );
    if (!token || !light || !dark)
      throw new Error("Missing row token or theme");
    for (const theme of [light, dark]) {
      const ink = luminance(color(theme, "--nodetto-ink"));
      const background = luminance(color(theme, token));
      expect(
        (Math.max(ink, background) + 0.05) / (Math.min(ink, background) + 0.05),
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
});
