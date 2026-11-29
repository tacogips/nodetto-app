// Built-in Agent Skills exposed over MCP (SEP-2640 / io.modelcontextprotocol/skills)
// and via `nodetto-cli skills`. Skills live as Markdown files under apps/cli/skills/
// and are loaded via skills-source.ts (from disk in Bun, or embedded at build time
// by build-engine.ts for the native Rust CLI).
import {
  BUILTIN_SKILL_FILES,
  type RawSkillSourceFile,
} from "./skills-source.ts";

export const SKILLS_EXTENSION_ID = "io.modelcontextprotocol/skills" as const;
export const SKILL_URI_PREFIX = "skill://" as const;
export const SKILL_MIME_TYPE = "text/markdown" as const;

export interface McpSkillFile {
  readonly uri: string;
  readonly size: number;
  readonly sha256: string;
}

export interface McpSkillFrontmatter {
  readonly name: string;
  readonly description: string;
  readonly license?: string;
  readonly [key: string]: string | undefined;
}

export interface McpSkillEntry {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly frontmatter: McpSkillFrontmatter;
  readonly files: readonly McpSkillFile[];
}

export interface McpSkillsListResult {
  readonly skills: readonly McpSkillEntry[];
  readonly resultType: "complete";
}

export interface McpSkillResourceDescriptor {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
}

export interface McpSkillResourceContent {
  readonly uri: string;
  readonly mimeType: string;
  readonly text: string;
}

export interface SkillCatalog {
  readonly entries: readonly McpSkillEntry[];
  readonly byUri: ReadonlyMap<string, McpSkillEntry>;
  readonly byName: ReadonlyMap<string, McpSkillEntry>;
  readonly resources: readonly McpSkillResourceDescriptor[];
  readonly contents: ReadonlyMap<string, McpSkillResourceContent>;
  readonly bodies: ReadonlyMap<string, string>;
}

// Standard FIPS 180-4 SHA-256 over UTF-8 bytes (no Node/WebCrypto dependency).
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function sha256Hex(bytes: Uint8Array): string {
  const bitLenHi = Math.floor(bytes.length / 0x20000000);
  const bitLenLo = (bytes.length << 3) >>> 0;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}

export function parseSkillFrontmatter(text: string): {
  readonly frontmatter: Record<string, string>;
  readonly body: string;
} {
  const normalized = text.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { frontmatter: {}, body: normalized.trim() };
  }
  const endIndex = normalized.indexOf("\n---\n", 4);
  if (endIndex === -1) {
    return { frontmatter: {}, body: normalized.trim() };
  }
  const rawHeader = normalized.slice(4, endIndex);
  const body = normalized.slice(endIndex + 5).trim();
  const frontmatter: Record<string, string> = {};
  for (const line of rawHeader.split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    let value = line.slice(colon + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) frontmatter[key] = value;
  }
  return { frontmatter, body };
}

function headingDescription(text: string, fallback: string): string {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#")) {
      return trimmed.replace(/^#+\s*/, "").trim() || fallback;
    }
  }
  return fallback;
}

function mimeTypeForPath(relativePath: string): string {
  if (relativePath.endsWith(".json")) return "application/json";
  if (relativePath.endsWith(".txt")) return "text/plain";
  return SKILL_MIME_TYPE;
}

export function buildSkillCatalog(
  sourceFiles: readonly RawSkillSourceFile[],
): SkillCatalog {
  const grouped = new Map<string, RawSkillSourceFile[]>();
  for (const file of sourceFiles) {
    const list = grouped.get(file.skillName) ?? [];
    list.push(file);
    grouped.set(file.skillName, list);
  }

  const entries: McpSkillEntry[] = [];
  const byUri = new Map<string, McpSkillEntry>();
  const byName = new Map<string, McpSkillEntry>();
  const resources: McpSkillResourceDescriptor[] = [];
  const contents = new Map<string, McpSkillResourceContent>();
  const bodies = new Map<string, string>();

  for (const [folderName, files] of [...grouped.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const sortedFiles = [...files].sort((a, b) => {
      if (a.relativePath === "SKILL.md") return -1;
      if (b.relativePath === "SKILL.md") return 1;
      return a.relativePath.localeCompare(b.relativePath);
    });
    const mainFile = sortedFiles.find((f) => f.relativePath === "SKILL.md");
    if (!mainFile) continue;

    const { frontmatter: parsed, body } = parseSkillFrontmatter(mainFile.text);
    const name = parsed.name || folderName;
    const description =
      parsed.description || headingDescription(body, `Nodetto skill: ${name}`);
    const frontmatter: McpSkillFrontmatter = {
      ...parsed,
      name,
      description,
    };

    const entryUri = `${SKILL_URI_PREFIX}${name}/SKILL.md`;
    const manifestFiles: McpSkillFile[] = [];

    for (const file of sortedFiles) {
      const uri = `${SKILL_URI_PREFIX}${name}/${file.relativePath}`;
      const bytes = utf8Bytes(file.text);
      const mimeType = mimeTypeForPath(file.relativePath);
      manifestFiles.push({
        uri,
        size: bytes.byteLength,
        sha256: sha256Hex(bytes),
      });
      resources.push({
        uri,
        name: `${name}/${file.relativePath}`,
        description:
          file.relativePath === "SKILL.md"
            ? description
            : headingDescription(file.text, `${name}/${file.relativePath}`),
        mimeType,
      });
      contents.set(uri, { uri, mimeType, text: file.text });
    }

    const entry: McpSkillEntry = {
      uri: entryUri,
      name,
      description,
      frontmatter,
      files: manifestFiles,
    };
    entries.push(entry);
    byUri.set(entryUri, entry);
    byName.set(name, entry);
    bodies.set(name, body);
  }

  return { entries, byUri, byName, resources, contents, bodies };
}

const CATALOG = buildSkillCatalog(BUILTIN_SKILL_FILES);

export function listMcpSkills(): McpSkillsListResult {
  return {
    skills: CATALOG.entries,
    resultType: "complete",
  };
}

export function getMcpSkill(uriOrName: string): McpSkillEntry | undefined {
  const direct = CATALOG.byUri.get(uriOrName) ?? CATALOG.byName.get(uriOrName);
  if (direct) return direct;
  if (uriOrName.startsWith(SKILL_URI_PREFIX)) {
    const rest = uriOrName.slice(SKILL_URI_PREFIX.length).replace(/\/+$/, "");
    if (!rest.includes("/") && !rest.includes("..")) {
      return CATALOG.byName.get(rest);
    }
  }
  return undefined;
}

export function listMcpSkillResources(): readonly McpSkillResourceDescriptor[] {
  return CATALOG.resources;
}

export function readMcpSkillResource(
  uri: string,
): McpSkillResourceContent | undefined {
  return CATALOG.contents.get(uri);
}

export function getMcpSkillBody(name: string): string | undefined {
  return CATALOG.bodies.get(name);
}

/** Deterministic payload exposed to the native Rust MCP server via Boa. */
export function serializeMcpSkillsPayload(): string {
  const contentsObject: Record<string, McpSkillResourceContent> = {};
  for (const [uri, content] of CATALOG.contents) {
    contentsObject[uri] = content;
  }
  return JSON.stringify({
    extensionId: SKILLS_EXTENSION_ID,
    skills: CATALOG.entries,
    resources: CATALOG.resources,
    contents: contentsObject,
  });
}
