import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import {
  SKILLS_EXTENSION_ID,
  buildSkillCatalog,
  getMcpSkill,
  listMcpSkillResources,
  listMcpSkills,
  readMcpSkillResource,
  serializeMcpSkillsPayload,
  sha256Hex,
  utf8Bytes,
} from "./mcp-skills.ts";
import { skillsCommand } from "./skills-command.ts";
import { loadRawSkillFiles } from "./skills-source.ts";

test("pure-TS SHA-256 matches node:crypto across empty, ASCII, and UTF-8 inputs", () => {
  for (const sample of [
    "",
    "abc",
    "The quick brown fox jumps over the lazy dog",
    "a".repeat(64),
    "a".repeat(129),
    "建築・図面モード / nodetto skills over MCP",
  ]) {
    const expected = createHash("sha256").update(sample, "utf8").digest("hex");
    expect(sha256Hex(utf8Bytes(sample))).toBe(expected);
  }
});

test("every advertised skill file has valid URI, exact byte size, and matching SHA-256", () => {
  const { skills, resultType } = listMcpSkills();
  expect(resultType).toBe("complete");
  expect(skills.length).toBeGreaterThanOrEqual(5);

  const resources = listMcpSkillResources();
  const resourceUris = new Set(resources.map((r) => r.uri));

  for (const skill of skills) {
    expect(skill.uri).toBe(`skill://${skill.name}/SKILL.md`);
    expect(skill.frontmatter.name).toBe(skill.name);
    expect(skill.frontmatter.description).toBe(skill.description);
    expect(getMcpSkill(skill.uri)).toEqual(skill);
    expect(getMcpSkill(`skill://${skill.name}`)).toEqual(skill);

    for (const file of skill.files) {
      expect(resourceUris.has(file.uri)).toBe(true);
      const content = readMcpSkillResource(file.uri);
      expect(content).toBeDefined();
      if (!content) continue;
      const bytes = Buffer.from(content.text, "utf8");
      expect(file.size).toBe(bytes.byteLength);
      expect(file.sha256).toBe(
        createHash("sha256").update(bytes).digest("hex"),
      );
      if (file.uri.endsWith("/SKILL.md")) {
        expect(content.text).toContain(`name: ${skill.name}`);
      }
    }
  }
});

test("rejects unknown and path-traversal skill URIs", () => {
  expect(getMcpSkill("skill://nonexistent/SKILL.md")).toBeUndefined();
  expect(getMcpSkill("skill://../etc/passwd")).toBeUndefined();
  expect(
    readMcpSkillResource("skill://nodetto-diagram-authoring/../SKILL.md"),
  ).toBeUndefined();
  expect(readMcpSkillResource("file:///etc/passwd")).toBeUndefined();
});

test("serialized native payload preserves extension ID, skills, resources, and contents", () => {
  const parsed = JSON.parse(serializeMcpSkillsPayload()) as {
    extensionId: string;
    skills: unknown[];
    resources: unknown[];
    contents: Record<string, { uri: string; text: string }>;
  };
  expect(parsed.extensionId).toBe(SKILLS_EXTENSION_ID);
  expect(parsed.skills.length).toBe(listMcpSkills().skills.length);
  expect(parsed.resources.length).toBe(listMcpSkillResources().length);
  expect(Object.keys(parsed.contents).length).toBe(
    listMcpSkillResources().length,
  );
});

test("skills loader discovers custom skill folders from disk without hardcoding", () => {
  const dir = mkdtempSync(join(tmpdir(), "nodetto-skills-dir-"));
  try {
    mkdirSync(join(dir, "custom-flow", "references"), { recursive: true });
    writeFileSync(
      join(dir, "custom-flow", "SKILL.md"),
      "---\nname: custom-flow\ndescription: Custom workflow guide\nlicense: MIT\n---\n\n# Custom Flow\nStep 1.\n",
    );
    writeFileSync(
      join(dir, "custom-flow", "references", "extra.md"),
      "# Extra Reference\nDetails.\n",
    );
    const catalog = buildSkillCatalog(loadRawSkillFiles(dir));
    expect(catalog.entries).toHaveLength(1);
    const entry = catalog.entries[0];
    expect(entry?.name).toBe("custom-flow");
    expect(entry?.description).toBe("Custom workflow guide");
    expect(entry?.files.map((f) => f.uri)).toEqual([
      "skill://custom-flow/SKILL.md",
      "skill://custom-flow/references/extra.md",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("nodetto-cli skills command lists skills and prints prompts, references, and JSON", () => {
  const listRes = skillsCommand([]);
  expect(listRes.exitCode).toBe(0);
  expect(listRes.stdout).toContain("nodetto-diagram-authoring");
  expect(listRes.stdout).toContain(
    "skill://nodetto-diagram-authoring/SKILL.md",
  );

  const listJson = skillsCommand(["list", "--json"]);
  expect(listJson.exitCode).toBe(0);
  expect(JSON.parse(listJson.stdout).resultType).toBe("complete");

  const showRes = skillsCommand(["nodetto-diagram-authoring"]);
  expect(showRes.exitCode).toBe(0);
  expect(showRes.stdout).toContain("name: nodetto-diagram-authoring");
  expect(showRes.stdout).toContain("# Nodetto Diagram Authoring");

  const bodyRes = skillsCommand([
    "show",
    "nodetto-diagram-authoring",
    "--body",
  ]);
  expect(bodyRes.exitCode).toBe(0);
  expect(bodyRes.stdout.startsWith("# Nodetto Diagram Authoring")).toBe(true);

  const refRes = skillsCommand([
    "show",
    "nodetto-diagram-authoring",
    "--file",
    "references/edit-ops.md",
  ]);
  expect(refRes.exitCode).toBe(0);
  expect(refRes.stdout).toContain("# Common nodetto_edit Operations");

  const promptAll = skillsCommand(["prompt", "--all", "--body"]);
  expect(promptAll.exitCode).toBe(0);
  expect(promptAll.stdout).toContain("# Nodetto Diagram Authoring");
  expect(promptAll.stdout).toContain("# Nodetto 3D CAD & Enclosures");

  const missing = skillsCommand(["show", "does-not-exist"]);
  expect(missing.exitCode).toBe(2);
  expect(missing.stderr).toContain("Unknown skill");
});
