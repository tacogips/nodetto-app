// Loads Agent Skills folders from disk for the Bun CLI/MCP server.
// build-engine.ts replaces this module at bundle time with the pre-scanned
// BUILTIN_SKILL_FILES array so the native Rust binary needs no fs access.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

export interface RawSkillSourceFile {
  readonly skillName: string;
  readonly relativePath: string;
  readonly text: string;
}

export const DEFAULT_SKILLS_DIR = resolve(import.meta.dir, "../skills");

function collectFiles(
  skillName: string,
  skillRoot: string,
  currentDir: string,
  out: RawSkillSourceFile[],
): void {
  const entries = readdirSync(currentDir).sort();
  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    const fullPath = join(currentDir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      collectFiles(skillName, skillRoot, fullPath, out);
    } else if (stat.isFile()) {
      const rel = relative(skillRoot, fullPath).replaceAll("\\", "/");
      out.push({
        skillName,
        relativePath: rel,
        text: readFileSync(fullPath, "utf8"),
      });
    }
  }
}

export function loadRawSkillFiles(
  skillsDir: string = DEFAULT_SKILLS_DIR,
): readonly RawSkillSourceFile[] {
  const out: RawSkillSourceFile[] = [];
  const dirs = readdirSync(skillsDir).sort();
  for (const name of dirs) {
    if (name.startsWith(".")) continue;
    const skillRoot = join(skillsDir, name);
    if (!statSync(skillRoot).isDirectory()) continue;
    collectFiles(name, skillRoot, skillRoot, out);
  }
  return out;
}

export const BUILTIN_SKILL_FILES: readonly RawSkillSourceFile[] =
  loadRawSkillFiles();
