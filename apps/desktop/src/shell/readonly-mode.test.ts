import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
const actions = readFileSync(
  new URL("./FileActions.tsx", import.meta.url),
  "utf8",
);
const status = readFileSync(
  new URL("./DocumentStatus.tsx", import.meta.url),
  "utf8",
);

const mainSource = readFileSync(
  new URL("../main.tsx", import.meta.url),
  "utf8",
);

test("main.tsx uses authoritative detection.token, cancels superseded pick requests, and keys WorkspaceFileDialog", () => {
  expect(mainSource).toContain(
    "let token = detection.active ? detection.token : null;",
  );
  expect(mainSource).toContain("previous?.resolve(null);");
  expect(mainSource).toContain("<Show when={request()} keyed>");
});

test("read-only disables both save controls while leaving other file actions enabled", () => {
  for (const action of ["Save", "SaveAs"]) {
    expect(actions).toMatch(
      new RegExp(
        `props\\.isCloud \\|\\| props\\.readonlyMode\\s*}\\s*onClick=\\{\\(\\) => props\\.on${action}\\(\\)}`,
      ),
    );
  }
  for (const action of ["Open", "Reload", "Export"])
    expect(actions).toContain(`onClick={() => props.on${action}()}`);
  expect(status).toContain("!props.isCloud && props.readonlyMode");
  expect(status).toMatch(/Read-only\s*<\/span>/);
});

test("read-only forces manual mode and guards saves and settings preference", () => {
  expect(app).toMatch(/props\.readonlyMode\s*\?\s*"manual"\s*:\s*loadSaveMode/);
  expect(app).toContain(
    "filesAvailable={props.filesAvailable && !props.readonlyMode}",
  );
  expect(app).toMatch(
    /onSaveModeChange=\{\(mode\) => \{\s*if \(props\.readonlyMode\) return;/,
  );
  expect(
    app.match(/if \(\!props\.readonlyMode\) void props\.session\.save\(\)/g)
      ?.length,
  ).toBeGreaterThanOrEqual(3);
  expect(
    app.match(/if \(\!props\.readonlyMode\) void props\.session\.saveAs\(\)/g)
      ?.length,
  ).toBeGreaterThanOrEqual(2);
});

test("serve startup and read-only controls behave in a browser", async () => {
  const { createRequire } = await import("node:module");
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { existsSync } = await import("node:fs");
  const { Editor, createDefaultRegistry } = await import("@nodetto/core");
  const { serializeDocument } = await import("@nodetto/io");
  const chrome =
    process.env.CHROME_PATH ??
    Bun.which("chromium") ??
    Bun.which("google-chrome") ??
    (existsSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : undefined);
  if (!chrome)
    throw new Error("Chrome or Chromium is required; set CHROME_PATH");
  const root = process.cwd();
  const require = createRequire(`${root}/apps/desktop/package.json`);
  const { createServer } = require("vite");
  const solid = require("vite-plugin-solid");
  const documentText = serializeDocument(
    new Editor({ registry: createDefaultRegistry() }).getSnapshot(),
  );
  const html = `<!doctype html><html><body><main id="app"></main><output id="result">pending</output><script type="module">
    const readonly = location.search.includes('readonly');
    const tokenPrompt = location.search.includes('prompt');
    const calls = [];
    localStorage.setItem('nodetto.file.save-mode', 'automatic');
    const documentText = ${JSON.stringify(documentText)};
    window.fetch = async (url, init = {}) => {
      url = String(url); calls.push({url, method:init.method || 'GET', token:new Headers(init.headers).get('X-Nodetto-Token')});
      if (url.startsWith('/api/bootstrap')) return Response.json({mode:'serve', protocolVersion:1, workspaceName:'test', initialFile:'initial.jsonl', readonly, token:tokenPrompt ? null : 'secret', tokenRequired:tokenPrompt});
      if (url.startsWith('/api/file?')) return new Response(documentText);
      if (url.startsWith('/api/recent')) return Response.json({entries:[{path:'initial.jsonl'}]});
      if (url.startsWith('/api/files')) return Response.json({dir:'', entries:[{name:'initial.jsonl',path:'initial.jsonl',kind:'file'}]});
      return Response.json({});
    };
    window.EventSource = class extends EventTarget { close() {} };
    const tick = () => new Promise(resolve => setTimeout(resolve, 100));
    try {
      await import('/src/main.tsx');
      if (tokenPrompt) {
        for (let i = 0; i < 30 && !document.querySelector('dialog input[type=password]'); i++) await tick();
        document.querySelector('dialog input[type=password]').value = 'secret';
        document.querySelector('dialog button[value=connect]').click();
      }
      for (let i = 0; i < 100 && !document.querySelector('[aria-label="Save"]'); i++) await tick();
      await tick(); await tick();
      const button = name => document.querySelector('[aria-label="' + name + '"]');
      const saveDisabled = button('Save').disabled;
      const saveAsDisabled = button('Save As').disabled;
      const openEnabled = !button('Open').disabled;
      const reloadEnabled = !button('Reload from disk').disabled;
      const exportEnabled = !button('Export…').disabled;
      const badge = !!document.querySelector('.app-readonly-badge');
      const initialOpened = document.querySelector('.app-file-name').textContent.includes('initial');
      const keyboard = new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true,cancelable:true});
      window.dispatchEvent(keyboard); await tick();
      const keyboardPicker = !!document.querySelector('.workspace-file-dialog');
      if (keyboardPicker) document.querySelector('.workspace-file-dialog header button').click();
      button('Open').click(); await tick();
      const openPicker = !!document.querySelector('.workspace-file-dialog');
      if (openPicker) document.querySelector('.workspace-file-dialog header button').click();
      button('Settings').click(); await tick();
      const filesTab = document.querySelector('#app-settings-tab-files');
      let automaticChecked = null;
      if (filesTab) { filesTab.click(); await tick(); automaticChecked = document.querySelector('.app-settings-row input[type=checkbox]').checked; }
      const preference = localStorage.getItem('nodetto.file.save-mode');
      document.querySelector('#result').textContent = JSON.stringify({saveDisabled,saveAsDisabled,openEnabled,reloadEnabled,exportEnabled,badge,initialOpened,keyboardPicker,openPicker,filesTab:!!filesTab,automaticChecked,preference,bootstrap:calls.some(c=>c.url==='/api/bootstrap'), fileRead:calls.some(c=>c.url.startsWith('/api/file?') && c.token==='secret'), listings:calls.filter(c=>c.url.startsWith('/api/files')).length, writes:calls.filter(c=>c.method==='PUT').length});
    } catch (error) { document.querySelector('#result').textContent = 'ERROR: ' + (error.stack || error); }
  </script></body></html>`;
  const server = await createServer({
    configFile: false,
    root: `${root}/apps/desktop`,
    cacheDir: `${root}/target/serve-readonly-vite`,
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { dedupe: ["solid-js"] },
    plugins: [
      solid(),
      {
        name: "readonly-browser-test",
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
            if (!req.url?.startsWith("/readonly-test")) return next();
            res.setHeader("Content-Type", "text/html");
            void vite
              .transformIndexHtml("/readonly-test", html)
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
    for (const mode of ["readonly", "writable", "prompt"]) {
      const readonly = mode === "readonly";
      const { stdout } = await promisify(execFile)(
        chrome,
        [
          "--headless",
          "--disable-gpu",
          "--no-first-run",
          `--user-data-dir=${root}/target/serve-readonly-chrome-${mode}`,
          "--virtual-time-budget=15000",
          "--dump-dom",
          `http://127.0.0.1:${port}/readonly-test?${mode}${mode === "prompt" ? "#token=WRONG" : ""}`,
        ],
        { timeout: 40000, maxBuffer: 8 * 1024 * 1024 },
      );
      const result = stdout.match(/<output id="result">([^<]*)<\/output>/)?.[1];
      if (!result || result === "pending" || result.startsWith("ERROR"))
        throw new Error(
          `Browser test failed (${mode}): ${result} ${stdout.slice(-1500)}`,
        );
      const actual = JSON.parse(
        result.replaceAll("&quot;", '"').replaceAll("&amp;", "&"),
      );
      expect(actual).toEqual({
        saveDisabled: readonly,
        saveAsDisabled: readonly,
        openEnabled: true,
        reloadEnabled: true,
        exportEnabled: true,
        badge: readonly,
        initialOpened: true,
        keyboardPicker: false,
        openPicker: true,
        filesTab: !readonly,
        automaticChecked: readonly ? null : true,
        preference: "automatic",
        bootstrap: true,
        fileRead: true,
        listings: 1,
        writes: readonly ? 0 : 1,
      });
    }
  } finally {
    await server.close();
  }
}, 90000);
