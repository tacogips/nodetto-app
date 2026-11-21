// `nodetto-cli keyboard`: draw and edit keyboard layout pages, and exchange
// them as KLE raw JSON and switch-position CSV/JSON.
// See design-docs/specs/design-keyboard-layout.md, section 8.

import {
  type Command,
  Editor,
  assignMatrix,
  createKeyboardGrid,
  detachMirror,
  exportKeyboardKle,
  exportKeyboardPositionsCsv,
  exportKeyboardPositionsJson,
  importKleCommands,
  parseKle,
  resolveKeyboardLayout,
  rotateKeys,
  setKeyLabels,
  setKeyUnits,
  staggerColumn,
  DEFAULT_KEYBOARD_MIRROR_GAP,
} from "@nodetto/core";
import { serializeDocument } from "@nodetto/io";
import {
  KEYBOARD_MIRROR_MODES,
  KEYBOARD_SWITCHES,
  SCHEMA_VERSION,
  resolvePageQuery,
  type Document,
  type KeyboardMirrorMode,
  type KeyboardSwitch,
  type Page,
} from "@nodetto/ir";
import {
  EXIT_DRIFT,
  EXIT_WARNINGS,
  type CommandIo,
  type CommandResult,
  fail,
  loadDocument,
  ok,
  parseArgs,
  writeOutput,
} from "./commands.ts";
import { helpFor } from "./help.ts";

const usage = (message: string): CommandResult =>
  fail(`${message}\n\n${helpFor("keyboard")}`);

type Parsed = Exclude<ReturnType<typeof parseArgs>, string>;

function parseNumber(
  parsed: Parsed,
  name: string,
  options: {
    readonly integer?: boolean;
    readonly min?: number;
    readonly positive?: boolean;
  } = {},
): number | undefined | string {
  const raw = parsed.options.get(name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(value))
    return `${name} expects a number, got "${raw}".`;
  if (options.integer && !Number.isInteger(value))
    return `${name} expects an integer, got "${raw}".`;
  if (options.min !== undefined && value < options.min)
    return `${name} must be at least ${options.min}.`;
  if (options.positive && value <= 0) return `${name} must be greater than 0.`;
  return value;
}

function baseName(path: string): string {
  return (path.split(/[\\/]/).at(-1) ?? path).replace(/\.jsonl$/i, "");
}

function uniquePageId(document: Document, base: string): string {
  const taken = new Set(document.pages.map((page) => page.id));
  let candidate = base;
  for (let suffix = 2; taken.has(candidate); suffix += 1)
    candidate = `${base}-${suffix}`;
  return candidate;
}

/** Load `path`, or an empty document when it does not exist yet. */
function loadOrCreate(
  io: CommandIo,
  path: string,
): { document: Document; warnings: string; created: boolean } | string {
  const exists = io.exists ? io.exists(path) : true;
  if (!exists)
    return {
      document: {
        schemaVersion: SCHEMA_VERSION,
        id: `${baseName(path) || "keyboard"}-document`,
        title: baseName(path) || "Keyboard",
        pages: [],
        elements: [],
      },
      warnings: "",
      created: true,
    };
  const loaded = loadDocument(io, path);
  if (typeof loaded === "string") return loaded;
  return {
    document: loaded.document,
    warnings: loaded.warnings,
    created: false,
  };
}

/** Add a keyboard page to `document` and return the document with it. */
function withKeyboardPage(
  document: Document,
  name: string,
): { document: Document; page: Page } {
  const page: Page = {
    id: uniquePageId(document, "keyboard"),
    name,
    kind: "keyboard",
  };
  return { document: { ...document, pages: [...document.pages, page] }, page };
}

function applyAll(document: Document, batches: readonly Command[][]): Document {
  const editor = new Editor({ document });
  for (const batch of batches) if (batch.length) editor.apply(batch);
  return editor.getSnapshot();
}

function selectKeyboardPage(
  document: Document,
  query: string | undefined,
): Page | string {
  const pages = document.pages.filter((page) => page.kind === "keyboard");
  if (query !== undefined) {
    const resolved = resolvePageQuery(pages, query);
    return resolved.ok ? resolved.page : resolved.message;
  }
  const [only, ...others] = pages;
  if (!only) return "The document contains no keyboard pages.";
  if (!others.length) return only;
  return `The document has ${pages.length} keyboard pages; choose one with --page:\n${pages
    .map((page) => `  ${page.name} (full id: ${page.id})`)
    .join("\n")}`;
}

function save(
  io: CommandIo,
  path: string,
  document: Document,
  warnings: string,
  message: string,
): CommandResult {
  const error = writeOutput(io, path, serializeDocument(document));
  if (error) return fail(`${warnings}${error}`);
  return ok("", `${warnings}${message}\n`);
}

/** `--pitch 18` (square) or `--pitch 18x17` (x by y), in millimetres. */
export function parsePitch(
  value: string | undefined,
): { readonly x: number; readonly y: number } | undefined | string {
  if (value === undefined) return undefined;
  const parts = value.split(/x/i);
  const numbers = parts.map((part) => Number(part));
  if (
    parts.length < 1 ||
    parts.length > 2 ||
    parts.some((part) => part.trim() === "") ||
    numbers.some((n) => !Number.isFinite(n) || n <= 0)
  )
    return "--pitch must be a positive number of millimetres, or <x>x<y> (for example 18 or 18x17).";
  const [x = 0, y = x] = numbers;
  return { x, y };
}

function newCommand(io: CommandIo, args: readonly string[]): CommandResult {
  const parsed = parseArgs(
    args,
    new Set([
      "--switch",
      "--columns",
      "--rows",
      "--thumb",
      "--mirror",
      "--gap",
      "--pitch",
      "--name",
      "--page-name",
    ]),
    new Set(),
  );
  if (typeof parsed === "string") return usage(parsed);
  if (parsed.positional.length !== 1)
    return usage("keyboard new expects exactly one document path.");
  const switchType = parsed.options.get("--switch") ?? "choc-v1";
  if (!(KEYBOARD_SWITCHES as readonly string[]).includes(switchType))
    return usage(`--switch must be one of ${KEYBOARD_SWITCHES.join(", ")}.`);
  const mirror = parsed.options.get("--mirror") ?? "linked";
  if (!(KEYBOARD_MIRROR_MODES as readonly string[]).includes(mirror))
    return usage(
      `--mirror must be one of ${KEYBOARD_MIRROR_MODES.join(", ")}.`,
    );
  const columns = parseNumber(parsed, "--columns", { integer: true, min: 1 });
  const rows = parseNumber(parsed, "--rows", { integer: true, min: 1 });
  const thumbs = parseNumber(parsed, "--thumb", { integer: true, min: 0 });
  const gap = parseNumber(parsed, "--gap", { min: 0 });
  for (const value of [columns, rows, thumbs, gap])
    if (typeof value === "string") return usage(value);
  const pitch = parsePitch(parsed.options.get("--pitch"));
  if (typeof pitch === "string") return usage(pitch);
  const [path = ""] = parsed.positional;
  const loaded = loadOrCreate(io, path);
  if (typeof loaded === "string") return fail(loaded);
  const { document, page } = withKeyboardPage(
    loaded.document,
    parsed.options.get("--page-name") ?? "Keyboard",
  );
  const columnCount = (columns as number | undefined) ?? 6;
  const thumbCount = Math.min(columnCount, (thumbs as number | undefined) ?? 3);
  const commands = createKeyboardGrid(document, {
    pageId: page.id,
    columns: columnCount,
    rows: (rows as number | undefined) ?? 3,
    thumbKeys: thumbCount,
    switch: switchType as KeyboardSwitch,
    mirror: mirror as KeyboardMirrorMode,
    mirrorGap: (gap as number | undefined) ?? DEFAULT_KEYBOARD_MIRROR_GAP,
    ...(pitch ? { pitchX: pitch.x, pitchY: pitch.y } : {}),
    name: parsed.options.get("--name") ?? "",
  });
  const layout = commands[0];
  const layoutId =
    layout?.type === "createElement" ? layout.element.id : "layout";
  const next = applyAll(document, [commands]);
  return save(
    io,
    path,
    next,
    loaded.warnings,
    `${loaded.created ? "Created" : "Updated"} ${path}: keyboard page ${page.id} with layout ${layoutId} (${commands.length - 1} keys).`,
  );
}

/** Load a document and resolve the layout an edit applies to. */
function loadLayout(
  io: CommandIo,
  parsed: Parsed,
  verb: string,
):
  | { document: Document; warnings: string; layoutId: string; path: string }
  | CommandResult {
  if (parsed.positional.length !== 1)
    return usage(`keyboard ${verb} expects exactly one document path.`);
  const [path = ""] = parsed.positional;
  const loaded = loadDocument(io, path);
  if (typeof loaded === "string") return fail(loaded);
  const layoutId = parsed.options.get("--layout");
  let pageId: string | undefined;
  if (layoutId === undefined) {
    const page = selectKeyboardPage(
      loaded.document,
      parsed.options.get("--page"),
    );
    if (typeof page === "string") return fail(page);
    pageId = page.id;
  }
  const layout = resolveKeyboardLayout(loaded.document, pageId, layoutId);
  if (typeof layout === "string") return fail(layout);
  return {
    document: loaded.document,
    warnings: loaded.warnings,
    layoutId: layout.id,
    path,
  };
}

function isResult(value: unknown): value is CommandResult {
  return typeof value === "object" && value !== null && "exitCode" in value;
}

function guarded(run: () => CommandResult): CommandResult {
  try {
    return run();
  } catch (cause) {
    return fail(cause instanceof Error ? cause.message : String(cause));
  }
}

function staggerCommand(io: CommandIo, args: readonly string[]): CommandResult {
  const parsed = parseArgs(
    args,
    new Set(["--column", "--offset", "--layout", "--page"]),
    new Set(["--include-thumbs"]),
  );
  if (typeof parsed === "string") return usage(parsed);
  const column = parseNumber(parsed, "--column", { integer: true, min: 0 });
  const offset = parseNumber(parsed, "--offset");
  if (typeof column === "string") return usage(column);
  if (typeof offset === "string") return usage(offset);
  if (column === undefined || offset === undefined)
    return usage("keyboard stagger requires --column and --offset.");
  const target = loadLayout(io, parsed, "stagger");
  if (isResult(target)) return target;
  return guarded(() => {
    const commands = staggerColumn(
      target.document,
      target.layoutId,
      column,
      offset,
      {
        includeThumbs: parsed.flags.has("--include-thumbs"),
      },
    );
    if (!commands.length)
      return fail(`Layout ${target.layoutId} has no keys in column ${column}.`);
    return save(
      io,
      target.path,
      applyAll(target.document, [commands]),
      target.warnings,
      `Moved ${commands.length} key(s) of column ${column} by ${offset}u.`,
    );
  });
}

function setCommand(io: CommandIo, args: readonly string[]): CommandResult {
  const parsed = parseArgs(
    args,
    new Set(["--key", "--width", "--height", "--label", "--rotate"]),
    new Set(),
  );
  if (typeof parsed === "string") return usage(parsed);
  if (parsed.positional.length !== 1)
    return usage("keyboard set expects exactly one document path.");
  const keyList = parsed.options.get("--key");
  if (keyList === undefined) return usage("keyboard set requires --key.");
  const keys = keyList
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (!keys.length) return usage("--key expects one or more key ids.");
  const width = parseNumber(parsed, "--width", { positive: true });
  const height = parseNumber(parsed, "--height", { positive: true });
  const rotate = parseNumber(parsed, "--rotate");
  for (const value of [width, height, rotate])
    if (typeof value === "string") return usage(value);
  const label = parsed.options.get("--label");
  if (
    width === undefined &&
    height === undefined &&
    rotate === undefined &&
    label === undefined
  )
    return usage(
      "keyboard set needs at least one of --width, --height, --label or --rotate.",
    );
  const [path = ""] = parsed.positional;
  const loaded = loadDocument(io, path);
  if (typeof loaded === "string") return fail(loaded);
  return guarded(() => {
    const editor = new Editor({ document: loaded.document });
    if (width !== undefined || height !== undefined)
      editor.apply(
        setKeyUnits(editor.getSnapshot(), keys, {
          ...(width === undefined ? {} : { width: width as number }),
          ...(height === undefined ? {} : { height: height as number }),
        }),
      );
    if (label !== undefined)
      editor.apply(setKeyLabels(editor.getSnapshot(), keys, label));
    if (rotate !== undefined)
      editor.apply(rotateKeys(editor.getSnapshot(), keys, rotate as number));
    return save(
      io,
      path,
      editor.getSnapshot(),
      loaded.warnings,
      `Updated ${keys.length} key(s).`,
    );
  });
}

function matrixCommand(io: CommandIo, args: readonly string[]): CommandResult {
  const parsed = parseArgs(args, new Set(["--layout", "--page"]), new Set());
  if (typeof parsed === "string") return usage(parsed);
  const target = loadLayout(io, parsed, "matrix");
  if (isResult(target)) return target;
  return guarded(() => {
    const commands = assignMatrix(target.document, target.layoutId);
    return save(
      io,
      target.path,
      applyAll(target.document, [commands]),
      target.warnings,
      `Assigned matrix positions: ${commands.length} key(s) changed.`,
    );
  });
}

function mirrorCommand(io: CommandIo, args: readonly string[]): CommandResult {
  const parsed = parseArgs(
    args,
    new Set(["--layout", "--page"]),
    new Set(["--detach"]),
  );
  if (typeof parsed === "string") return usage(parsed);
  if (!parsed.flags.has("--detach"))
    return usage("keyboard mirror requires --detach.");
  const target = loadLayout(io, parsed, "mirror");
  if (isResult(target)) return target;
  return guarded(() => {
    const commands = detachMirror(target.document, target.layoutId);
    const created = commands[0];
    return save(
      io,
      target.path,
      applyAll(target.document, [commands]),
      target.warnings,
      `Detached the mirror of ${target.layoutId} into layout ${created?.type === "createElement" ? created.element.id : ""} (${commands.length - 2} keys).`,
    );
  });
}

function exportCommand(io: CommandIo, args: readonly string[]): CommandResult {
  const parsed = parseArgs(
    args,
    new Set(["--format", "--output", "--check", "--page"]),
    new Set(),
  );
  if (typeof parsed === "string") return usage(parsed);
  if (parsed.positional.length !== 1)
    return usage("keyboard export expects exactly one document path.");
  const format = parsed.options.get("--format");
  if (format !== "kle" && format !== "csv" && format !== "json")
    return usage("keyboard export requires --format kle, csv or json.");
  if (parsed.options.has("--output") && parsed.options.has("--check"))
    return fail("--output and --check cannot be used together.");
  const [path = ""] = parsed.positional;
  const loaded = loadDocument(io, path);
  if (typeof loaded === "string") return fail(loaded);
  const page = selectKeyboardPage(
    loaded.document,
    parsed.options.get("--page"),
  );
  if (typeof page === "string") return fail(page);
  const text =
    format === "kle"
      ? exportKeyboardKle(loaded.document, page.id)
      : format === "csv"
        ? exportKeyboardPositionsCsv(loaded.document, page.id)
        : exportKeyboardPositionsJson(loaded.document, page.id);
  const checkPath = parsed.options.get("--check");
  if (checkPath !== undefined) {
    let current: string;
    try {
      current = io.readText(checkPath);
    } catch (cause) {
      return fail(
        `${loaded.warnings}Cannot read ${checkPath}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    if (current.replace(/\r\n/g, "\n") !== text)
      return fail(`${loaded.warnings}${checkPath} is out of date.`, EXIT_DRIFT);
    return ok("", `${loaded.warnings}${checkPath} is up to date.\n`);
  }
  const output = parsed.options.get("--output");
  if (output !== undefined) {
    const error = writeOutput(io, output, text);
    if (error) return fail(`${loaded.warnings}${error}`);
    return ok("", `${loaded.warnings}Wrote keyboard ${format} to ${output}.\n`);
  }
  return ok(text, loaded.warnings);
}

function importCommand(io: CommandIo, args: readonly string[]): CommandResult {
  const parsed = parseArgs(
    args,
    new Set(["--output", "--switch", "--name", "--page-name"]),
    new Set(["--strict"]),
  );
  if (typeof parsed === "string") return usage(parsed);
  if (parsed.positional.length !== 1)
    return usage("keyboard import expects exactly one KLE JSON file.");
  const output = parsed.options.get("--output");
  if (output === undefined) return usage("keyboard import requires --output.");
  const switchType = parsed.options.get("--switch") ?? "choc-v1";
  if (!(KEYBOARD_SWITCHES as readonly string[]).includes(switchType))
    return usage(`--switch must be one of ${KEYBOARD_SWITCHES.join(", ")}.`);
  const [path = ""] = parsed.positional;
  let source: string;
  try {
    source = io.readText(path);
  } catch (cause) {
    return fail(
      `Cannot read ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  let imported: ReturnType<typeof parseKle>;
  try {
    imported = parseKle(source);
  } catch (cause) {
    return fail(
      `Cannot import ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  const warnings = imported.warnings
    .map((warning) => `warning: ${warning}\n`)
    .join("");
  if (parsed.flags.has("--strict") && imported.warnings.length)
    return {
      exitCode: EXIT_WARNINGS,
      stdout: "",
      stderr: `${warnings}${imported.warnings.length} KLE import warning(s) with --strict.\n`,
    };
  const loaded = loadOrCreate(io, output);
  if (typeof loaded === "string") return fail(loaded);
  const { document, page } = withKeyboardPage(
    loaded.document,
    parsed.options.get("--page-name") ?? "Keyboard",
  );
  const commands = importKleCommands(document, page.id, imported, {
    switch: switchType as KeyboardSwitch,
    name: parsed.options.get("--name") ?? "",
  });
  return save(
    io,
    output,
    applyAll(document, [commands]),
    `${loaded.warnings}${warnings}`,
    `Imported ${imported.keys.length} key(s) from ${path} into ${output} (page ${page.id}).`,
  );
}

export function keyboardCommand(
  io: CommandIo,
  args: readonly string[],
): CommandResult {
  const [subcommand, ...rest] = args;
  switch (subcommand) {
    case "new":
      return newCommand(io, rest);
    case "stagger":
      return staggerCommand(io, rest);
    case "set":
      return setCommand(io, rest);
    case "matrix":
      return matrixCommand(io, rest);
    case "mirror":
      return mirrorCommand(io, rest);
    case "export":
      return exportCommand(io, rest);
    case "import":
      return importCommand(io, rest);
    default:
      return usage(
        "keyboard expects the new, stagger, set, matrix, mirror, export or import subcommand.",
      );
  }
}
