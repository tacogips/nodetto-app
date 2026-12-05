import { expect, test } from "bun:test";

test("ERD relation focus mode dims unrelated tables and edges on hover", () => {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "--conditions=browser",
      "--config=./test-dom/bunfig.toml",
      "--preload",
      "./test-dom/setup.ts",
      "./test-dom/erd-relation-focus.dom.tsx",
    ],
    { cwd: import.meta.dir, stdout: "pipe", stderr: "pipe" },
  );
  expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
});
