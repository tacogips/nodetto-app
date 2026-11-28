import { expect, test } from "bun:test";
import { Editor } from "@nodetto/core";
import { serializeDocument } from "@nodetto/io";
import { PAGE_KINDS } from "@nodetto/ir";
import { runCli, type CommandIo } from "./commands.ts";

test("types exposes sketches on every non-CAD kind", () => {
  const io: CommandIo = { readText: () => "", writeText: () => {} };
  for (const kind of PAGE_KINDS) {
    const result = runCli(["types", "--kind", kind], io, "test");
    expect(result.exitCode).toBe(0);
    expect(result.stdout.includes("draw.sketch")).toBe(kind !== "cad3d");
  }
  expect(runCli(["types", "draw.sketch"], io, "test").stdout).toContain(
    "320x220",
  );
});

test("draw creates a labeled sketch", () => {
  const editor = new Editor();
  let data = serializeDocument(editor.getSnapshot());
  const io: CommandIo = {
    readText: () => data,
    writeText: (_path, value) => {
      data = value;
    },
  };
  const result = runCli(
    ["draw", "doc", "draw.sketch", "--label", "Notes", "--size", "320x220"],
    io,
    "test",
  );
  expect(result.exitCode).toBe(0);
  expect(data).toContain('"draw.sketch"');
  expect(data).toContain('"Notes"');
});

test("shapes and edit support freehand pages and reject CAD sketches", () => {
  const editor = new Editor();
  const pcb = editor.createPage({ name: "Board", kind: "pcb" });
  const cad = editor.createPage({ name: "CAD", kind: "cad3d" });
  let data = serializeDocument(editor.getSnapshot());
  let ops = JSON.stringify([
    { op: "add-page", name: "Ink", kind: "freehand" },
    { op: "set-page-mode", id: pcb, mode: "freehand" },
    { op: "add", page: pcb, type: "draw.sketch", label: "Board notes" },
  ]);
  const io: CommandIo = {
    readText: () => data,
    writeText: (_path, value) => {
      data = value;
    },
    readStdin: () => ops,
  };
  expect(runCli(["shapes", "freehand"], io, "test").stdout).toContain(
    "draw.sketch",
  );
  expect(runCli(["edit", "doc", "--ops", "-"], io, "test").exitCode).toBe(0);
  expect(data).toContain('"pageKind":"freehand"');
  expect(data).toContain('"mode":"freehand"');
  expect(data).toContain("Board notes");
  ops = JSON.stringify([{ op: "add", page: cad, type: "draw.sketch" }]);
  expect(runCli(["edit", "doc", "--ops", "-"], io, "test").exitCode).toBe(2);
});
