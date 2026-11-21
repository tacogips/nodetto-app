import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { keyboardFindings, keyboardGeometry } from "@nodetto/core";
import { parseDocumentResult } from "@nodetto/io";
import type { Document, KeyboardLayoutSemantic } from "@nodetto/ir";
import {
  EXIT_DRIFT,
  EXIT_ERROR,
  EXIT_OK,
  EXIT_WARNINGS,
  type CommandIo,
  runCli,
} from "./commands.ts";
import { COMMAND_HELP } from "./help.ts";

const exampleRoot = join(import.meta.dir, "../../../examples/keyboard");
const example = (name: string) => readFileSync(join(exampleRoot, name), "utf8");

function memoryIo(
  initial: Record<string, string> = {},
  stdin = "",
): CommandIo & { readonly files: Map<string, string> } {
  const files = new Map(Object.entries(initial));
  return {
    files,
    readText(path) {
      const value = files.get(path);
      if (value === undefined) throw new Error("ENOENT");
      return value;
    },
    writeText(path, text) {
      files.set(path, text);
    },
    exists(path) {
      return files.has(path);
    },
    readStdin() {
      return stdin;
    },
  };
}

const cli = (args: readonly string[], io: CommandIo) => runCli(args, io, "t");

function parsed(io: ReturnType<typeof memoryIo>, path = "kb.jsonl"): Document {
  const result = parseDocumentResult(io.files.get(path) ?? "");
  if (!result.ok) throw new Error(`invalid ${path}`);
  return result.document;
}

function newDoc(extra: readonly string[] = []) {
  const io = memoryIo();
  const result = cli(
    ["keyboard", "new", "kb.jsonl", "--columns", "3", "--rows", "2", ...extra],
    io,
  );
  expect(result.exitCode).toBe(EXIT_OK);
  return io;
}

/** The commands of examples/keyboard/generate.sh, run in memory. */
function generateExample(): ReturnType<typeof memoryIo> {
  const doc = "examples/keyboard/split-6x3-3.jsonl";
  const io = memoryIo(
    {},
    '[{"op":"move","id":"layout-t2","x":1080,"y":552.5}]\n',
  );
  const steps: string[][] = [
    [
      "keyboard",
      "new",
      doc,
      "--switch",
      "choc-v1",
      "--columns",
      "6",
      "--rows",
      "3",
      "--thumb",
      "3",
      "--mirror",
      "linked",
      "--gap",
      "40",
      "--name",
      "Left",
      "--page-name",
      "Split 6x3+3",
    ],
    ["keyboard", "stagger", doc, "--column", "2", "--offset", "-0.25"],
    ["keyboard", "stagger", doc, "--column", "3", "--offset", "-0.5"],
    ["keyboard", "stagger", doc, "--column", "4", "--offset", "-0.25"],
    ["keyboard", "set", doc, "--key", "layout-t0", "--label", "Lower"],
    ["keyboard", "set", doc, "--key", "layout-t1", "--label", "Space"],
    [
      "keyboard",
      "set",
      doc,
      "--key",
      "layout-t2",
      "--label",
      "Raise",
      "--width",
      "1.5",
    ],
    ["edit", doc, "--ops", "-"],
    ["keyboard", "set", doc, "--key", "layout-t2", "--rotate", "15"],
    ["keyboard", "matrix", doc],
  ];
  for (const step of steps) {
    const result = cli(step, io);
    if (result.exitCode !== EXIT_OK) throw new Error(result.stderr);
  }
  return io;
}

describe("keyboard new", () => {
  test("creates a document with a keyboard page, layout and keys", () => {
    const io = newDoc(["--thumb", "2", "--switch", "mx", "--gap", "30"]);
    const document = parsed(io);
    expect(document.pages).toEqual([
      { id: "keyboard", name: "Keyboard", kind: "keyboard" },
    ]);
    const layout = document.elements.find((item) => item.id === "layout");
    expect(layout?.semantic).toMatchObject({
      switch: "mx",
      pitchX: 19.05,
      mirror: "linked",
      mirrorGap: 30,
    } satisfies Partial<KeyboardLayoutSemantic>);
    expect(
      document.elements.filter((item) => item.type === "keyboard.key"),
    ).toHaveLength(8);
  });

  test("adds a second keyboard page to an existing document", () => {
    const io = newDoc();
    expect(
      cli(["keyboard", "new", "kb.jsonl", "--columns", "1"], io).exitCode,
    ).toBe(EXIT_OK);
    const document = parsed(io);
    expect(document.pages.map((page) => page.id)).toEqual([
      "keyboard",
      "keyboard-2",
    ]);
    expect(
      document.elements.filter((item) => item.type === "keyboard.layout"),
    ).toHaveLength(2);
    // Two keyboard pages: edits must name one.
    const ambiguous = cli(["keyboard", "matrix", "kb.jsonl"], io);
    expect(ambiguous.exitCode).toBe(EXIT_ERROR);
    expect(ambiguous.stderr).toContain("choose one with --page");
    expect(
      cli(["keyboard", "matrix", "kb.jsonl", "--layout", "layout-2"], io)
        .exitCode,
    ).toBe(EXIT_OK);
  });

  test("--pitch overrides the switch pitch, square or x by y", () => {
    const square = parsed(newDoc(["--switch", "choc-v2", "--pitch", "18"]));
    const layout = square.elements.find((item) => item.id === "layout");
    expect(layout?.semantic).toMatchObject({
      switch: "choc-v2",
      pitchX: 18,
      pitchY: 18,
    } satisfies Partial<KeyboardLayoutSemantic>);
    const key = square.elements.find((item) => item.type === "keyboard.key");
    expect(key?.visual).toMatchObject({ width: 180, height: 180 });
    const rect = parsed(newDoc(["--pitch", "18.5x17"]));
    expect(
      rect.elements.find((item) => item.id === "layout")?.semantic,
    ).toMatchObject({ pitchX: 18.5, pitchY: 17 });
  });

  test("rejects bad options", () => {
    for (const args of [
      ["--switch", "alps"],
      ["--mirror", "auto"],
      ["--columns", "0"],
      ["--rows", "1.5"],
      ["--gap", "x"],
      ["--pitch", "0"],
      ["--pitch", "18x"],
      ["--pitch", "18x17x1"],
      ["--pitch", "abc"],
    ]) {
      const result = cli(["keyboard", "new", "kb.jsonl", ...args], memoryIo());
      expect(result.exitCode).toBe(EXIT_ERROR);
      expect(result.stderr).toContain("Usage: nodetto-cli keyboard new");
    }
  });
});

describe("keyboard edits", () => {
  test("stagger moves one column, set edits keys, matrix and mirror", () => {
    const io = newDoc(["--thumb", "0"]);
    expect(
      cli(
        [
          "keyboard",
          "stagger",
          "kb.jsonl",
          "--column",
          "1",
          "--offset",
          "-0.5",
        ],
        io,
      ).exitCode,
    ).toBe(EXIT_OK);
    let document = parsed(io);
    expect(
      document.elements.find((item) => item.id === "layout-r0c1")?.visual.y,
    ).toBe(-85);
    const set = cli(
      [
        "keyboard",
        "set",
        "kb.jsonl",
        "--key",
        "layout-r0c0,layout-r1c0",
        "--width",
        "1.25",
        "--label",
        "Esc",
      ],
      io,
    );
    expect(set.exitCode).toBe(EXIT_OK);
    document = parsed(io);
    const key = document.elements.find((item) => item.id === "layout-r1c0");
    expect(key?.semantic).toMatchObject({ width: 1.25, label: "Esc" });
    expect(key?.visual.width).toBe(225);
    expect(cli(["keyboard", "matrix", "kb.jsonl"], io).exitCode).toBe(EXIT_OK);
    const mirror = cli(["keyboard", "mirror", "kb.jsonl", "--detach"], io);
    expect(mirror.exitCode).toBe(EXIT_OK);
    expect(mirror.stderr).toContain("into layout layout-mirror (6 keys)");
    document = parsed(io);
    expect(
      keyboardGeometry(document, "keyboard").map((l) => l.ghosts.length),
    ).toEqual([0, 0]);
    const again = cli(["keyboard", "mirror", "kb.jsonl", "--detach"], io);
    expect(again.exitCode).toBe(EXIT_ERROR);
    expect(again.stderr).toContain("choose one with --layout");
  });

  test("set --rotate rotates keys and reports unknown keys", () => {
    const io = newDoc();
    expect(
      cli(
        ["keyboard", "set", "kb.jsonl", "--key", "layout-t1", "--rotate", "20"],
        io,
      ).exitCode,
    ).toBe(EXIT_OK);
    expect(
      parsed(io).elements.find((item) => item.id === "layout-t1")?.visual
        .rotation,
    ).toBe(20);
    const missing = cli(
      ["keyboard", "set", "kb.jsonl", "--key", "nope", "--label", "x"],
      io,
    );
    expect(missing.exitCode).toBe(EXIT_ERROR);
    expect(missing.stderr).toContain("No keyboard key with id nope.");
  });

  test("usage errors", () => {
    const io = newDoc();
    const cases: [string[], string][] = [
      [["keyboard"], "expects the new, stagger"],
      [
        ["keyboard", "stagger", "kb.jsonl", "--column", "1"],
        "requires --column and --offset",
      ],
      [
        ["keyboard", "stagger", "kb.jsonl", "--column", "9", "--offset", "1"],
        "no keys in column 9",
      ],
      [["keyboard", "set", "kb.jsonl"], "requires --key"],
      [
        ["keyboard", "set", "kb.jsonl", "--key", "layout-t0"],
        "needs at least one of",
      ],
      [
        ["keyboard", "set", "kb.jsonl", "--key", "layout-t0", "--width", "0"],
        "greater than 0",
      ],
      [["keyboard", "mirror", "kb.jsonl"], "requires --detach"],
      [
        ["keyboard", "matrix", "kb.jsonl", "--layout", "x"],
        "No keyboard layout with id x.",
      ],
      [["keyboard", "export", "kb.jsonl"], "--format kle, csv or json"],
      [["keyboard", "import", "a.json"], "requires --output"],
      [["keyboard", "matrix", "missing.jsonl"], "Cannot read missing.jsonl"],
    ];
    for (const [args, message] of cases) {
      const result = cli(args, io);
      expect(result.exitCode).toBe(EXIT_ERROR);
      expect(result.stderr).toContain(message);
    }
  });
});

describe("keyboard export and import", () => {
  test("export writes, checks and prints each format", () => {
    const io = newDoc();
    for (const format of ["kle", "csv", "json"]) {
      const printed = cli(
        ["keyboard", "export", "kb.jsonl", "--format", format],
        io,
      );
      expect(printed.exitCode).toBe(EXIT_OK);
      expect(printed.stdout.length).toBeGreaterThan(0);
      expect(
        cli(
          [
            "keyboard",
            "export",
            "kb.jsonl",
            "--format",
            format,
            "--output",
            `out.${format}`,
          ],
          io,
        ).exitCode,
      ).toBe(EXIT_OK);
      expect(io.files.get(`out.${format}`)).toBe(printed.stdout);
      expect(
        cli(
          [
            "keyboard",
            "export",
            "kb.jsonl",
            "--format",
            format,
            "--check",
            `out.${format}`,
          ],
          io,
        ).exitCode,
      ).toBe(EXIT_OK);
    }
    io.files.set("out.csv", "stale\n");
    expect(
      cli(
        [
          "keyboard",
          "export",
          "kb.jsonl",
          "--format",
          "csv",
          "--check",
          "out.csv",
        ],
        io,
      ).exitCode,
    ).toBe(EXIT_DRIFT);
  });

  test("import round-trips an export into a new document", () => {
    const io = newDoc(["--mirror", "none"]);
    cli(
      [
        "keyboard",
        "export",
        "kb.jsonl",
        "--format",
        "kle",
        "--output",
        "kb.json",
      ],
      io,
    );
    const result = cli(
      ["keyboard", "import", "kb.json", "--output", "copy.jsonl"],
      io,
    );
    expect(result.exitCode).toBe(EXIT_OK);
    expect(result.stderr).toContain("Imported 9 key(s)");
    const units = (document: Document) =>
      (keyboardGeometry(document, "keyboard")[0]?.keys ?? [])
        .map(
          (key) =>
            `${(key.centerMm[0] / 18).toFixed(4)},${(key.centerMm[1] / 17).toFixed(4)}`,
        )
        .sort();
    expect(units(parsed(io, "copy.jsonl"))).toEqual(units(parsed(io)));
  });

  test("import warns about unsupported properties; --strict exits 3", () => {
    const io = memoryIo({ "in.json": '[[{"c":"#ccc"},"A","B"]]' });
    const result = cli(
      ["keyboard", "import", "in.json", "--output", "out.jsonl"],
      io,
    );
    expect(result.exitCode).toBe(EXIT_OK);
    expect(result.stderr).toContain(
      'warning: Unsupported KLE property "c" ignored.',
    );
    const strict = cli(
      ["keyboard", "import", "in.json", "--output", "o2.jsonl", "--strict"],
      io,
    );
    expect(strict.exitCode).toBe(EXIT_WARNINGS);
    expect(io.files.has("o2.jsonl")).toBe(false);
    io.files.set("bad.json", "{");
    const bad = cli(
      ["keyboard", "import", "bad.json", "--output", "o3.jsonl"],
      io,
    );
    expect(bad.exitCode).toBe(EXIT_ERROR);
    expect(bad.stderr).toContain("Not valid JSON");
  });
});

describe("keyboard help and lint", () => {
  test("help is wired for keyboard", () => {
    const help = cli(["keyboard", "--help"], memoryIo());
    expect(help.exitCode).toBe(EXIT_OK);
    expect(help.stdout).toBe(`${COMMAND_HELP["keyboard"]}\n`);
    for (const word of [
      "new",
      "stagger",
      "set",
      "matrix",
      "mirror",
      "export",
      "import",
    ])
      expect(help.stdout).toContain(`nodetto-cli keyboard ${word}`);
    expect(cli(["--help"], memoryIo()).stdout).toContain(
      "nodetto-cli keyboard",
    );
  });

  test("lint reports keyboard findings", () => {
    const io = newDoc();
    io.files.set(
      "kb.jsonl",
      (io.files.get("kb.jsonl") ?? "").replace(
        '"id":"layout-r0c1","page":"keyboard","type":"keyboard.key","index":"3","semantic":{"layout":"layout","label":"","width":1,"height":1,"row":0,"column":1}',
        '"id":"layout-r0c1","page":"keyboard","type":"keyboard.key","index":"3","semantic":{"layout":"layout","label":"","width":1,"height":1,"row":0,"column":0}',
      ),
    );
    const result = cli(["lint", "kb.jsonl", "--format", "json"], io);
    expect(result.exitCode).toBe(EXIT_DRIFT);
    const report = JSON.parse(result.stdout) as {
      pages: { findings: { elementId: string; ruleId: string }[] }[];
    };
    expect(report.pages[0]?.findings).toEqual([
      expect.objectContaining({
        elementId: "layout-r0c1",
        ruleId: "keyboard-matrix-duplicate",
      }),
    ]);
  });
});

describe("examples/keyboard/split-6x3-3", () => {
  test("the committed example is what the generate script produces", () => {
    const io = generateExample();
    expect(io.files.get("examples/keyboard/split-6x3-3.jsonl")).toBe(
      example("split-6x3-3.jsonl"),
    );
  });

  test("exports match the committed goldens and the example lints clean", () => {
    const io = memoryIo({ "doc.jsonl": example("split-6x3-3.jsonl") });
    for (const [format, golden] of [
      ["kle", "split-6x3-3.kle.json"],
      ["csv", "split-6x3-3.positions.csv"],
      ["json", "split-6x3-3.positions.json"],
    ] as const) {
      const result = cli(
        ["keyboard", "export", "doc.jsonl", "--format", format],
        io,
      );
      expect(result.exitCode).toBe(EXIT_OK);
      expect(result.stdout).toBe(example(golden));
    }
    const document = parsed(io, "doc.jsonl");
    expect(keyboardFindings(document, "keyboard")).toEqual([]);
    const [layout] = keyboardGeometry(document, "keyboard");
    expect(layout?.keys).toHaveLength(21);
    expect(layout?.ghosts).toHaveLength(21);
  });
});
