// The Keyboard export tab: KLE raw JSON and switch positions as files.

import {
  exportKeyboardKle,
  exportKeyboardPositionsCsv,
  exportKeyboardPositionsJson,
} from "@nodetto/core";
import type { Document, Page } from "@nodetto/ir";

export type KeyboardExportKind = "kle" | "csv" | "json";

export const KEYBOARD_EXPORTS: readonly {
  kind: KeyboardExportKind;
  label: string;
}[] = [
  { kind: "kle", label: "KLE raw JSON (.json)" },
  { kind: "csv", label: "Switch positions (CSV)" },
  { kind: "json", label: "Switch positions (JSON)" },
];

function baseName(name: string): string {
  const safe = name.replace(/[/\\:*?"<>|]+/g, "-").trim();
  return safe === "" ? "keyboard" : safe;
}

/** File name, extension, MIME type and text of one keyboard export. */
export function keyboardExportFile(
  document: Document,
  page: Pick<Page, "id" | "name">,
  kind: KeyboardExportKind,
): {
  readonly name: string;
  readonly extension: "json" | "csv";
  readonly mime: string;
  readonly text: string;
} {
  const base = baseName(page.name);
  if (kind === "kle")
    return {
      name: `${base}.kle.json`,
      extension: "json",
      mime: "application/json",
      text: exportKeyboardKle(document, page.id),
    };
  if (kind === "csv")
    return {
      name: `${base}-positions.csv`,
      extension: "csv",
      mime: "text/csv",
      text: exportKeyboardPositionsCsv(document, page.id),
    };
  return {
    name: `${base}-positions.json`,
    extension: "json",
    mime: "application/json",
    text: exportKeyboardPositionsJson(document, page.id),
  };
}
