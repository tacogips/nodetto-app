import { expect, test } from "bun:test";

test("keyboard shapes, ghosts and the inspector section render", async () => {
  const { createRequire } = await import("node:module");
  const root = process.cwd();
  const require = createRequire(`${root}/apps/desktop/package.json`);
  const { createServer } = require("vite");
  const solid = require("vite-plugin-solid");
  const server = await createServer({
    configFile: false,
    root: `${root}/apps/desktop`,
    cacheDir: `${root}/tmp/keyboard-view/vite-cache`,
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [solid({ ssr: true })],
    server: { middlewareMode: true, watch: null },
    appType: "custom",
  });
  try {
    const core = await server.ssrLoadModule(
      `${root}/packages/core/src/index.ts`,
    );
    const { KeyboardShapeView } = await server.ssrLoadModule(
      `${root}/packages/ui-solid/src/shapes/KeyboardShapeView.tsx`,
    );
    const { KeyboardOverlay } = await server.ssrLoadModule(
      `${root}/packages/ui-solid/src/KeyboardOverlay.tsx`,
    );
    const { KeyboardSection } = await server.ssrLoadModule(
      `${root}/packages/ui-solid/src/inspector/KeyboardSection.tsx`,
    );
    const { renderToString } = await server.ssrLoadModule("solid-js/web");
    const editor = new core.Editor({
      document: {
        schemaVersion: 1,
        id: "doc",
        title: "Doc",
        pages: [{ id: "kb", name: "Keyboard", kind: "keyboard" }],
        elements: [],
      },
    });
    editor.apply(
      core.createKeyboardGrid(editor.getSnapshot(), {
        pageId: "kb",
        columns: 2,
        rows: 1,
        thumbKeys: 1,
        mirror: "linked",
      }),
    );
    const key = editor.store.get("layout-t0");
    const keyMarkup = renderToString(() =>
      KeyboardShapeView({
        element: { ...key, semantic: { ...key.semantic, label: "Space" } },
        box: { x: 0, y: 0, width: 180, height: 170 },
      }),
    );
    expect(keyMarkup).toContain("keyboard-keycap");
    expect(keyMarkup).toContain("keyboard-switch-body");
    expect(keyMarkup).toContain("Space");
    const overlay = renderToString(() =>
      KeyboardOverlay({ editor, revision: () => 0 }),
    );
    expect(overlay.match(/keyboard-ghost-keycap/g)).toHaveLength(3);
    const layout = editor.store.get("layout");
    const section = renderToString(() =>
      KeyboardSection({ editor, element: layout }),
    );
    for (const text of [
      "Keyboard layout",
      "Switch",
      "Mirror gap (mm)",
      "Stagger column",
      "Assign matrix",
      "Detach mirror",
    ])
      expect(section).toContain(text);
    const keySection = renderToString(() =>
      KeyboardSection({ editor, element: key }),
    );
    expect(keySection).toContain("Width (u)");
    expect(keySection).toContain("Role");
  } finally {
    await server.close();
  }
});
