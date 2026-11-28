import { expect, test } from "bun:test";

test("freehand canvas input works in light and dark themes", () => {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "--conditions=browser",
      "--config=./test-dom/bunfig.toml",
      "--preload",
      "./test-dom/setup.ts",
      "./test-dom/freehand-canvas.dom.tsx",
    ],
    { cwd: import.meta.dir, stdout: "pipe", stderr: "pipe" },
  );
  const output = `${result.stdout.toString()}\n${result.stderr.toString()}`;
  expect(result.exitCode, output).toBe(0);
  expect(output).toContain("ok light");
  expect(output).toContain("ok dark");
});

test("freehand tool shortcuts are blocked on cad3d", async () => {
  const { Editor } = await import("@nodetto/core");
  const { interactionFor, keyboard } = await import(
    "./interaction-test-helpers.ts"
  );
  const { Tool } = await import("./tools.ts");
  const editor = new Editor();
  const page = editor.createPage({ kind: "cad3d" });
  editor.setCurrentPage(page);
  const harness = interactionFor(editor, Tool.Select);
  for (const key of ["p", "m", "k", "e", "s"]) {
    harness.interaction.onKeyDown(keyboard(key));
    expect(harness.tool()).toBe(Tool.Select);
  }
  harness.interaction.dispose();
});
