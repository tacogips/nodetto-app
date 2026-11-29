import { createHash } from "node:crypto";
import { expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { parseDocument } from "@nodetto/io";
import type { CommandResult } from "./commands.ts";
import { COMMAND_HELP } from "./help.ts";
import { SKILLS_EXTENSION_ID } from "./mcp-skills.ts";

const launches = [
  {
    name: "source",
    command: process.execPath,
    args: [join(import.meta.dir, "main.ts"), "mcp"],
  },
  ...(process.env.NODETTO_CLI_TEST_BINARY
    ? [
        {
          name: "compiled",
          command: process.env.NODETTO_CLI_TEST_BINARY,
          args: ["mcp"],
        },
      ]
    : []),
];
for (const launch of launches) {
  test(`MCP stdio ${launch.name} returns the PNG written by capture --inline`, async () => {
    const cwd = mkdtempSync(join(tmpdir(), "nodetto-mcp-capture-"));
    const document = "capture drawing.jsonl";
    const output = join(cwd, "captured page.png");
    const client = new Client({ name: "stdio-capture-test", version: "1" });
    try {
      writeFileSync(
        join(cwd, document),
        [
          '{"kind":"document","schemaVersion":1,"id":"drawing","title":"Fixture drawing"}',
          '{"kind":"page","id":"sheet","name":"Layout","pageKind":"freeform"}',
          '{"kind":"element","id":"tile","page":"sheet","index":"a0","type":"node.generic","semantic":{"label":"Tile"},"visual":{"x":20,"y":20,"width":100,"height":60}}',
          "",
        ].join("\n"),
      );
      await client.connect(
        new StdioClientTransport({
          command: launch.command,
          args: launch.args,
          cwd,
          stderr: "pipe",
        }),
      );
      expect(client.getInstructions()).toContain("nodetto_capture");
      const response = CallToolResultSchema.parse(
        await client.callTool({
          name: "nodetto_capture",
          arguments: { args: [document, "--inline", "--output", output] },
        }),
      );
      expect(response.isError).toBe(false);
      expect(response.structuredContent?.stdout).toEqual(
        expect.stringContaining(`path: ${output}\n`),
      );
      expect(response.content).toHaveLength(2);
      const [first, image] = response.content;
      if (first?.type !== "text" || image?.type !== "image") {
        throw new Error("Expected text followed by an image");
      }
      expect(JSON.parse(first.text)).toEqual(response.structuredContent);
      expect(image.mimeType).toBe("image/png");
      const bytes = readFileSync(output);
      expect([...bytes.subarray(0, 4)]).toEqual([137, 80, 78, 71]);
      expect(Buffer.from(image.data, "base64")).toEqual(bytes);
    } finally {
      await client.close();
      rmSync(cwd, { recursive: true, force: true });
    }
  }, 10000);
  test(`MCP stdio ${launch.name}: real client, filesystem, renders and orderly shutdown`, async () => {
    const cwd = mkdtempSync(join(tmpdir(), "nodetto-mcp-"));
    const path = "document with spaces.jsonl";
    writeFileSync(
      join(cwd, path),
      [
        '{"kind":"document","schemaVersion":1,"id":"doc","title":"Demo"}',
        '{"kind":"page","id":"p1","name":"Flow","pageKind":"freeform"}',
        "",
      ].join("\n"),
    );
    const transport = new StdioClientTransport({
      command: launch.command,
      args: launch.args,
      cwd,
      stderr: "pipe",
    });
    let diagnostics = "";
    transport.stderr?.on("data", (chunk) => {
      diagnostics += chunk.toString();
    });
    const client = new Client({ name: "stdio-test", version: "1" });
    try {
      await client.connect(transport);
      const tools = (await client.listTools()).tools;
      expect(tools.map((tool) => tool.name).sort()).toEqual(
        [
          "nodetto_cli",
          "nodetto_help",
          ...Object.keys(COMMAND_HELP)
            .filter((name) => name !== "mcp")
            .map((name) => `nodetto_${name}`),
        ].sort(),
      );
      for (const [command, description] of Object.entries(COMMAND_HELP)) {
        if (command === "mcp") continue;
        const help = await client.callTool({
          name: `nodetto_${command}`,
          arguments: { args: ["--help"] },
        });
        expect(
          (help.structuredContent as unknown as CommandResult).stdout,
        ).toBe(`${description}\n`);
      }
      const call = async (name: string, args: string[], stdin?: string) => {
        const result = await client.callTool({
          name,
          arguments: { args, ...(stdin === undefined ? {} : { stdin }) },
        });
        expect(result.isError).toBe(false);
        return result.structuredContent as unknown as CommandResult;
      };
      await call(
        "nodetto_edit",
        [path, "--ops", "-", "--snapshot", "baseline.jsonl"],
        JSON.stringify([
          {
            op: "add",
            page: "Flow",
            type: "node.generic",
            semantic: { label: "Hello MCP" },
          },
        ]),
      );
      const saved = readFileSync(join(cwd, path), "utf8");
      expect(parseDocument(saved).elements).toHaveLength(1);
      expect(readFileSync(join(cwd, "baseline.jsonl"), "utf8")).toBe(saved);
      expect((await call("nodetto_inspect", [path])).stdout).toContain(
        "Hello MCP",
      );
      await call("nodetto_validate", [path]);
      await call("nodetto_format", [path, "--check"]);
      await call("nodetto_export", [
        path,
        "--format",
        "png",
        "--output",
        "preview.png",
      ]);
      expect([
        ...readFileSync(join(cwd, "preview.png")).subarray(0, 4),
      ]).toEqual([137, 80, 78, 71]);
      const missing = await client.callTool({
        name: "nodetto_edit",
        arguments: { args: [path, "--ops", "-"] },
      });
      expect(missing.isError).toBe(true);
      expect((await call("nodetto_cli", ["--version"])).stdout).toMatch(
        /^nodetto-cli \d/,
      );
      // EOF must stop the server; a child left running would also block exit.
      const closed = new Promise<void>((resolve) => {
        transport.onclose = resolve;
      });
      await client.close();
      await closed;
      expect(diagnostics).toBe("");
    } finally {
      await client.close();
      rmSync(cwd, { recursive: true, force: true });
    }
    // Every MCP call starts a fresh native engine. The compiled run took 25 s
    // on the 0.8.10 Linux release runner and over 30 s on 0.9.0's, whose
    // larger engine starts about a quarter slower; the limit only catches a
    // hang, so runner speed does not fail a release.
  }, 60000);
  test(`MCP stdio ${launch.name} exits successfully on input EOF`, async () => {
    const child = Bun.spawn([launch.command, ...launch.args], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const timer = setTimeout(() => child.kill(), 5000);
    try {
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "eof-test", version: "1" },
          },
        })}\n`,
      );
      child.stdin.end();
      const [code, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      expect(code).toBe(0);
      expect(JSON.parse(stdout).result.serverInfo.name).toBe("nodetto-cli");
      expect(stderr).toBe("");
    } finally {
      clearTimeout(timer);
      child.kill();
    }
  }, 10000);
  test(`MCP stdio ${launch.name} exposes Skills over MCP (SEP-2640) and skill:// resources`, async () => {
    const transport = new StdioClientTransport({
      command: launch.command,
      args: launch.args,
      stderr: "pipe",
    });
    const client = new Client({ name: "skills-stdio-test", version: "1" });
    try {
      await client.connect(transport);
      const capabilities = client.getServerCapabilities();
      expect(capabilities?.resources).toBeDefined();
      expect(capabilities?.extensions?.[SKILLS_EXTENSION_ID]).toEqual({
        directoryRead: false,
      });

      const listSchema = z.object({
        skills: z.array(
          z.object({
            uri: z.string(),
            name: z.string(),
            description: z.string(),
            files: z.array(
              z.object({
                uri: z.string(),
                size: z.number().int(),
                sha256: z.string(),
              }),
            ),
          }),
        ),
        resultType: z.literal("complete"),
      });
      const listed = await client.request(
        { method: "skills/list", params: {} },
        listSchema,
      );
      expect(listed.skills.length).toBeGreaterThanOrEqual(5);
      const skill = listed.skills.find(
        (entry) => entry.name === "nodetto-diagram-authoring",
      );
      expect(skill).toBeDefined();
      if (!skill) return;

      const got = await client.request(
        { method: "skills/get", params: { uri: skill.uri } },
        z.object({ uri: z.string(), name: z.string() }),
      );
      expect(got.uri).toBe(skill.uri);

      const { resources } = await client.listResources();
      for (const file of skill.files) {
        expect(resources.some((r) => r.uri === file.uri)).toBe(true);
        const read = await client.readResource({ uri: file.uri });
        const item = read.contents[0];
        expect(item && "text" in item).toBe(true);
        if (!item || !("text" in item)) continue;
        const bytes = Buffer.from(item.text, "utf8");
        expect(bytes.byteLength).toBe(file.size);
        expect(createHash("sha256").update(bytes).digest("hex")).toBe(
          file.sha256,
        );
      }
    } finally {
      await client.close();
    }
  }, 30000);
}

test("MCP startup help and invalid options return promptly without starting a server", () => {
  for (const args of [
    ["mcp", "--help"],
    ["help", "mcp"],
    ["mcp", "--port", "1234"],
  ]) {
    const result = Bun.spawnSync([
      process.execPath,
      join(import.meta.dir, "main.ts"),
      ...args,
    ]);
    expect(result.exitCode).toBe(args.includes("--port") ? 2 : 0);
    expect(
      new TextDecoder().decode(
        args.includes("--port") ? result.stderr : result.stdout,
      ),
    ).toContain("Usage: nodetto-cli mcp");
  }
});
