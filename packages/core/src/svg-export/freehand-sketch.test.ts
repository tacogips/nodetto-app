import { expect, test } from "bun:test";
import type { Element } from "@nodetto/ir";
import { Editor } from "../editor.ts";
import { document, element } from "../test-helpers.ts";

const points = [
  { x: 0, y: 0 },
  { x: 20, y: 20 },
];
function svg(item: Element, mode: "light" | "dark" = "light"): string {
  const result = new Editor({ document: document([item]) }).exportPageSvg({
    canvasMode: mode,
  });
  if (!result) throw new Error("missing SVG");
  return result;
}
function ink(
  brush?: "pen" | "highlighter",
  opacity?: number,
  stroke?: string,
): Element {
  return element({
    id: "ink",
    type: "draw.freehand",
    semantic: { points, ...(brush ? { brush } : {}) },
    visual: { x: 0, y: 0, width: 20, height: 20, style: { opacity, stroke } },
  });
}
function sketch(
  padStyle: "dots" | "grid" | "ruled",
  opacity: number,
  width = 320,
): Element {
  return element({
    id: "sketch",
    type: "draw.sketch",
    semantic: {
      label: "Notes",
      padStyle,
      strokes: [
        {
          id: "stroke",
          points,
          brush: "highlighter",
          opacity: 0.38,
          blendMode: "multiply",
        },
      ],
    },
    visual: {
      x: 10,
      y: 20,
      width,
      height: width,
      rotation: 15,
      style: { opacity },
    },
  });
}
test("freehand theme, explicit paint, legacy and highlighter opacity", () => {
  expect(svg(ink("pen"))).toContain('stroke="#1d2a2e"');
  expect(svg(ink("pen"), "dark")).toContain('stroke="#f8fafc"');
  expect(svg(ink("pen", undefined, "#dc2626"), "dark")).toContain(
    'stroke="#dc2626"',
  );
  expect(svg(ink(), "dark")).toBe(svg(ink(), "light"));
  for (const opacity of [0, 0.38, 1])
    expect(svg(ink("highlighter", opacity))).toContain(`opacity="${opacity}"`);
  expect(svg(ink("highlighter"))).toContain('opacity="0.38"');
});
test("sketch layer opacity wraps all content once and preserves stroke opacity", () => {
  for (const opacity of [0, 0.5]) {
    const result = svg(sketch("dots", opacity), "dark");
    expect(
      result.match(new RegExp(`<g opacity="${opacity}">`, "g")),
    ).toHaveLength(1);
    const body = result.slice(result.indexOf(`<g opacity="${opacity}">`));
    expect(body).toContain('fill="#1f2427"');
    expect(body).toContain('fill="url(#nd-sketch-pad-');
    expect(body).toContain(">Notes</text>");
    expect(body).toContain("<line ");
    expect(body).toContain('opacity="0.38"');
    expect(body).toContain("mix-blend-mode: multiply;");
    expect(body).toContain('clip-path="url(#nd-sketch-clip-');
    expect(result).toContain("rotate(15 ");
    expect(body.match(new RegExp(`opacity="${opacity}"`, "g"))).toHaveLength(1);
  }
});
test("large pads have one constant-size pattern", () => {
  for (const style of ["dots", "grid", "ruled"] as const) {
    const result = svg(sketch(style, 0.5, 1e9));
    expect(result.length).toBeLessThan(4000);
    expect(result.match(/<pattern /g)).toHaveLength(1);
    expect(result.match(/fill="url\(#nd-sketch-pad-/g)).toHaveLength(1);
  }
});

test("sketch pressure ink and explicit container paints are exported", () => {
  const item = element({
    id: "pressure",
    type: "draw.sketch",
    semantic: {
      strokes: [
        {
          id: "p",
          brush: "pen",
          color: "#dc2626",
          points: [
            { x: 0, y: 0, pressure: 0.2 },
            { x: 10, y: 10, pressure: 0.8 },
          ],
        },
      ],
    },
    visual: {
      x: 40,
      y: 60,
      width: 320,
      height: 220,
      style: { fill: "none", stroke: "#123456" },
    },
  });
  const result = svg(item, "dark");
  expect(result).toContain('fill="none" stroke="#123456"');
  expect(result).toContain('fill="#dc2626" fill-rule="evenodd"');
  expect(result).toContain('transform="translate(40 60)"');
  expect(result).toContain('clipPathUnits="userSpaceOnUse"');
});
