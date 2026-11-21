// Keyboard lint: overlapping keys, keys off the grid, duplicate or missing
// matrix positions and keys whose layout is gone. Findings, never errors in
// the document itself. See design-docs/specs/design-keyboard-layout.md, 4.5.

import type { Element, ElementId, PageId } from "@nodetto/ir";
import type { Vec } from "../geometry.ts";
import { byIndex, keyCorners, keySemantic, keysByLayout } from "./frame.ts";
import { layoutGeometry, type KeyboardKeyGeometry } from "./geometry.ts";

export type KeyboardLintRule =
  | "keyboard-key-overlap"
  | "keyboard-key-off-grid"
  | "keyboard-matrix-duplicate"
  | "keyboard-matrix-missing"
  | "keyboard-key-layout";

export interface KeyboardFinding {
  readonly elementId: ElementId;
  readonly severity: "error" | "warning";
  readonly ruleId: KeyboardLintRule;
  readonly message: string;
}

const EPSILON = 1e-4;

function corners(key: KeyboardKeyGeometry, pitchX: number, pitchY: number) {
  return keyCorners(
    { x: key.centerMm[0], y: key.centerMm[1] },
    key.widthU * pitchX,
    key.heightU * pitchY,
    key.rotation,
  );
}

/** Separating axis test: true when two convex polygons overlap with area. */
export function polygonsOverlap(
  left: readonly Vec[],
  right: readonly Vec[],
): boolean {
  for (const polygon of [left, right]) {
    for (let index = 0; index < polygon.length; index += 1) {
      const a = polygon[index] as Vec;
      const b = polygon[(index + 1) % polygon.length] as Vec;
      const axis = { x: b.y - a.y, y: a.x - b.x };
      const project = (points: readonly Vec[]) => {
        let min = Number.POSITIVE_INFINITY;
        let max = Number.NEGATIVE_INFINITY;
        for (const point of points) {
          const value = point.x * axis.x + point.y * axis.y;
          min = Math.min(min, value);
          max = Math.max(max, value);
        }
        return { min, max };
      };
      const p = project(left);
      const q = project(right);
      const length = Math.hypot(axis.x, axis.y) || 1;
      if (Math.min(p.max, q.max) - Math.max(p.min, q.min) <= EPSILON * length)
        return false;
    }
  }
  return true;
}

function onGrid(value: number, step: number): boolean {
  const ratio = value / step;
  return Math.abs(ratio - Math.round(ratio)) < EPSILON;
}

export function keyboardFindings(
  document: { readonly elements: readonly Element[] },
  pageId: PageId,
): readonly KeyboardFinding[] {
  const elements = document.elements.filter(
    (element) => element.page === pageId && element.visual.hidden !== true,
  );
  const findings: KeyboardFinding[] = [];
  const layouts = elements
    .filter((element) => element.type === "keyboard.layout")
    .sort(byIndex);
  const layoutIds = new Set(layouts.map((layout) => layout.id));
  for (const key of elements
    .filter((element) => element.type === "keyboard.key")
    .sort(byIndex)) {
    if (!layoutIds.has(keySemantic(key).layout))
      findings.push({
        elementId: key.id,
        severity: "error",
        ruleId: "keyboard-key-layout",
        message: `Key belongs to a missing layout ${keySemantic(key).layout}.`,
      });
  }
  const keyLists = keysByLayout(elements);
  for (const layout of layouts) {
    const geometry = layoutGeometry(layout, keyLists.get(layout.id) ?? []);
    const { pitchX, pitchY, grid } = geometry.semantic;
    const keys = geometry.keys;
    const shapes = keys.map((key) => corners(key, pitchX, pitchY));
    for (let i = 0; i < keys.length; i += 1)
      for (let j = i + 1; j < keys.length; j += 1)
        if (polygonsOverlap(shapes[i] as Vec[], shapes[j] as Vec[]))
          findings.push({
            elementId: keys[j]?.id ?? "",
            severity: "warning",
            ruleId: "keyboard-key-overlap",
            message: `Key overlaps key ${keys[i]?.id}.`,
          });
    for (const key of keys) {
      const rotated = key.rotation !== 0;
      const x = rotated
        ? key.centerMm[0] / pitchX
        : key.centerMm[0] / pitchX - key.widthU / 2;
      const y = rotated
        ? key.centerMm[1] / pitchY
        : key.centerMm[1] / pitchY - key.heightU / 2;
      if (!onGrid(x, grid) || !onGrid(y, grid))
        findings.push({
          elementId: key.id ?? "",
          severity: "warning",
          ruleId: "keyboard-key-off-grid",
          message: `Key ${rotated ? "centre" : "position"} (${round(x)}u, ${round(y)}u) is off the ${grid}u grid.`,
        });
    }
    const seen = new Map<string, string>();
    for (const key of keys) {
      if (key.row === undefined || key.column === undefined) {
        findings.push({
          elementId: key.id ?? "",
          severity: "warning",
          ruleId: "keyboard-matrix-missing",
          message: "Key has no matrix row/column.",
        });
        continue;
      }
      const slot = `${key.row},${key.column}`;
      const first = seen.get(slot);
      if (first !== undefined)
        findings.push({
          elementId: key.id ?? "",
          severity: "error",
          ruleId: "keyboard-matrix-duplicate",
          message: `Matrix position row ${key.row} column ${key.column} is also used by key ${first}.`,
        });
      else seen.set(slot, key.id ?? "");
    }
  }
  return findings;
}

function round(value: number): number {
  return Math.round(value * 10000) / 10000;
}
