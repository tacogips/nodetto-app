import { expect } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareFractional, isFractionalKey } from "@nodetto/core";
import { parseDocument } from "@nodetto/io";
import {
  binary,
  cliEntry,
  compare,
  compareFile,
  decodeRgbaPng,
  fixtureRoot,
  nativeTest,
} from "./harness.ts";

const seed = readFileSync(join(fixtureRoot, "freehand.jsonl"), "utf8");
const runPair = (paths: string[], ops: unknown[]) => {
  for (const path of paths) writeFileSync(path, seed);
  const stdin = new TextEncoder().encode(JSON.stringify(ops));
  const bun = Bun.spawnSync(
    [
      process.execPath,
      cliEntry,
      "edit",
      paths[0]!,
      "--ops",
      "-",
      "--format",
      "json",
    ],
    { stdin },
  );
  const native = Bun.spawnSync(
    [binary!, "edit", paths[1]!, "--ops", "-", "--format", "json"],
    { stdin },
  );
  expect(bun.exitCode).toBe(0);
  expect(native.exitCode).toBe(0);
  expect(native.stderr.toString().replaceAll(paths[1]!, "doc")).toBe(
    bun.stderr.toString().replaceAll(paths[0]!, "doc"),
  );
  return {
    bun,
    native,
    docs: paths.map((path) => parseDocument(readFileSync(path, "utf8"))),
  };
};

nativeTest(
  "freehand deterministic CLI parity",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "nodetto-freehand-"));
    try {
      for (const args of [
        ["types", "--kind", "freehand"],
        ["types", "draw.sketch"],
        ["shapes", "freehand"],
      ])
        expect(compare(args).exitCode).toBe(0);
      const file = join(dir, "doc.jsonl");
      const ops = join(dir, "ops.json");
      writeFileSync(
        ops,
        JSON.stringify([
          {
            op: "add-page",
            id: "ink",
            name: "Ink",
            kind: "freehand",
            order: "b1",
          },
          {
            op: "add-page",
            id: "board",
            name: "Board",
            kind: "pcb",
            order: "b2",
          },
          { op: "set-page-mode", id: "board", mode: "freehand" },
          {
            op: "update",
            id: "stroke-1",
            visual: { width: 100, height: 80, rotation: 30 },
          },
          {
            op: "update",
            id: "sketch-1",
            visual: { width: 640, height: 440, rotation: 45 },
          },
        ]),
      );
      expect(
        compareFile(["edit", file, "--ops", ops], file, seed).exitCode,
      ).toBe(0);
      writeFileSync(file, seed);
      for (const args of [
        ["validate", file],
        ["inspect", file, "--format", "json"],
        ["export", file, "--format", "svg", "--theme", "light"],
        ["export", file, "--format", "svg", "--theme", "dark"],
      ])
        expect(compare(args).exitCode).toBe(0);
      // The fixture is canonicalized before format --check.
      compare(["format", file]);
      expect(compare(["format", file, "--check"]).exitCode).toBe(0);
      const cadOps = join(dir, "cad-ops.json");
      writeFileSync(
        cadOps,
        JSON.stringify([
          {
            op: "add-page",
            id: "cad",
            name: "CAD",
            kind: "cad3d",
            order: "b3",
          },
          { op: "add", id: "invalid", page: "cad", type: "draw.sketch" },
        ]),
      );
      expect(
        compareFile(["edit", file, "--ops", cadOps], file, seed).exitCode,
      ).toBe(2);
      for (const command of ["capture", "export"]) {
        const themed: Uint8Array[] = [];
        for (const theme of ["light", "dark"]) {
          const output = join(dir, `${command}-${theme}.png`);
          const args =
            command === "capture"
              ? [command, file, "--theme", theme, "--output", output, "--force"]
              : [
                  command,
                  file,
                  "--format",
                  "png",
                  "--theme",
                  theme,
                  "--output",
                  output,
                ];
          const bun = Bun.spawnSync([process.execPath, cliEntry, ...args]);
          expect(bun.exitCode).toBe(0);
          const bunBytes = readFileSync(output);
          const native = Bun.spawnSync([binary!, ...args]);
          expect(native.exitCode).toBe(0);
          const nativeBytes = readFileSync(output);
          expect(native.stderr.toString()).toBe(bun.stderr.toString());
          for (const bytes of [bunBytes, nativeBytes])
            expect([...bytes.subarray(0, 8)]).toEqual([
              137, 80, 78, 71, 13, 10, 26, 10,
            ]);
          const expected = decodeRgbaPng(bunBytes);
          const actual = decodeRgbaPng(nativeBytes);
          expect(actual).toEqual(expected);
          expect([actual.width, actual.height]).toEqual([362, 262]);
          expect(
            actual.pixels.some(
              (value, i) => i >= 4 && value !== actual.pixels[i % 4],
            ),
          ).toBe(true);
          themed.push(actual.pixels);
          if (command === "capture") {
            const metadata = (stdout: Uint8Array) =>
              stdout
                .toString()
                .split("\n")
                .filter((line) => /^(path|format|size|page): /.test(line));
            expect(metadata(native.stdout)).toEqual(metadata(bun.stdout));
            expect(native.stdout.toString()).toContain(
              `size: ${actual.width}x${actual.height}\n`,
            );
            for (const [result, bytes] of [
              [bun, bunBytes],
              [native, nativeBytes],
            ] as const) {
              expect(result.stdout.toString()).toContain(
                `bytes: ${bytes.length}\n`,
              );
              expect(bytes.length).toBeGreaterThan(0);
            }
          } else {
            expect(bun.stdout.toString()).toBe("");
            expect(native.stdout.toString()).toBe(bun.stdout.toString());
            expect(native.stderr.toString()).toBe(
              `Wrote ${output} (page "Freehand", 362x262 px).\n`,
            );
          }
          const repeat = Bun.spawnSync([binary!, ...args]);
          expect(repeat.exitCode).toBe(0);
          expect(readFileSync(output)).toEqual(nativeBytes);
        }
        expect(themed[0]).not.toEqual(themed[1]);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60000,
);

nativeTest(
  "freehand add validates generated indices before document comparison",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "nodetto-freehand-add-"));
    try {
      const ids = ["pen", "marker", "highlight", "box"];
      const strokes = ["pen", "marker", "highlighter"].map((brush, i) => ({
        op: "add",
        id: ids[i],
        page: "p-freehand",
        type: "draw.freehand",
        semantic: {
          brush,
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 10 },
          ],
        },
      }));
      const ops = [
        ...strokes,
        {
          op: "add",
          id: "box",
          page: "p-freehand",
          type: "draw.sketch",
          semantic: {
            strokes: [
              {
                id: "one",
                points: [
                  { x: 0, y: 0 },
                  { x: 5, y: 5 },
                ],
              },
              {
                id: "two",
                points: [
                  { x: 4, y: 3 },
                  { x: 9, y: 8 },
                ],
              },
            ],
          },
        },
      ];
      const result = runPair(
        [join(dir, "bun.jsonl"), join(dir, "native.jsonl")],
        ops,
      );
      expect(result.native.stdout.toString()).toBe(
        result.bun.stdout.toString(),
      );
      for (const doc of result.docs) {
        expect(doc!.elements.find((e) => e.id === "stroke-1")!.index).toBe(
          "a0",
        );
        expect(doc!.elements.find((e) => e.id === "sketch-1")!.index).toBe(
          "a1",
        );
        let previous = "a1";
        for (const id of ids) {
          const element = doc!.elements.find((e) => e.id === id)!;
          expect(isFractionalKey(element.index)).toBe(true);
          expect(compareFractional(previous, element.index)).toBeLessThan(0);
          previous = element.index;
        }
      }
      const normalized = result.docs.map((doc) => ({
        ...doc!,
        elements: doc!.elements.map((element) =>
          ids.includes(element.id)
            ? { ...element, index: `generated-${element.id}` }
            : element,
        ),
      }));
      expect(normalized[1]).toEqual(normalized[0]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60000,
);

nativeTest(
  "freehand connect validates generated identity and index",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "nodetto-freehand-connect-"));
    try {
      const result = runPair(
        [join(dir, "bun.jsonl"), join(dir, "native.jsonl")],
        [{ op: "connect", from: "sketch-1", to: "stroke-1" }],
      );
      const reports = [
        JSON.parse(result.bun.stdout.toString()),
        JSON.parse(result.native.stdout.toString()),
      ];
      const normalizedDocs = [];
      for (let i = 0; i < 2; i++) {
        const doc = result.docs[i]!;
        expect(doc.elements.find((e) => e.id === "stroke-1")!.index).toBe("a0");
        expect(doc.elements.find((e) => e.id === "sketch-1")!.index).toBe("a1");
        const edges = doc.elements.filter((e) => e.type === "edge.generic");
        expect(edges).toHaveLength(1);
        const edge = edges[0]!;
        expect(edge.id.length).toBeGreaterThan(0);
        expect(["stroke-1", "sketch-1"]).not.toContain(edge.id);
        expect(edge.semantic).toMatchObject({
          from: "sketch-1",
          to: "stroke-1",
        });
        expect(isFractionalKey(edge.index)).toBe(true);
        expect(compareFractional("a1", edge.index)).toBeLessThan(0);
        expect(reports[i].created).toHaveLength(1);
        expect(reports[i].created[0].id).toBe(edge.id);
        reports[i] = {
          ...reports[i],
          created: reports[i].created.map((item: { id: string }) => ({
            ...item,
            id: "generated-connector-id",
          })),
        };
        normalizedDocs.push({
          ...doc,
          elements: doc.elements.map((element) =>
            element.id === edge.id
              ? {
                  ...element,
                  id: "generated-connector-id",
                  index: "generated-connector-index",
                }
              : element,
          ),
        });
      }
      expect(reports[1]).toEqual(reports[0]);
      expect(normalizedDocs[1]).toEqual(normalizedDocs[0]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60000,
);
