// Per-type dispatch for every non-edge element, plus the drawing, image
// and frame types that need little more than a path or an image tag.

import {
  type Element,
  type FrameSemantic,
  type FreehandSemantic,
  type SketchSemantic,
  type ImageSemantic,
  isBreadboardElementType,
  isPcbElementType,
  type PathSemantic,
  UmlComponentType,
} from "@nodetto/ir";
import { isBpmnShapeType } from "../bpmn/notation.ts";
import type { BreadboardNotation } from "../breadboard/notation.ts";
import { resolvedCornerRadii, roundedRectPath } from "../corner-radii.ts";
import {
  defaultOpacityOf,
  FREEHAND_CANVAS_THEMES,
} from "../freehand/presets.ts";
import { sketchGeometry, sketchPadPatternSpec } from "../shapes/sketch.ts";
import type { Box } from "../geometry.ts";
import { gradientId } from "../gradient.ts";
import { croppedImageBox } from "../image-crop.ts";
import {
  renderIconMarkup,
  renderIconPlaceholder,
} from "../icons/icon-markup.ts";
import { findIcon } from "../icons/icon-registry.ts";
import { compoundPathGeometry } from "../shapes/compound-path.ts";
import { freehandGeometry } from "../shapes/freehand.ts";
import {
  FRAME_OUTSIDE_TITLE_GAP,
  resolveTitlePlacement,
} from "../shapes/frame.ts";
import { stateNodeNotation } from "../shapes/state.ts";
import { useCaseNodeNotation } from "../shapes/usecase.ts";
import {
  renderGeo,
  renderNode,
  renderSequenceActivation,
  renderSequenceParticipant,
  renderUnsupported,
} from "./basic-shapes.ts";
import { fmt, readString, tag, text, wrap } from "./markup.ts";
import {
  renderBpmnShape,
  renderBreadboardShape,
  renderNotationPrimitive,
} from "./notation.ts";
import { styled, textStyled } from "./paint.ts";
import { rectStrokeMarkup, rectStrokeParts } from "./rect-strokes.ts";
import {
  renderDatabaseObject,
  renderErdTable,
  renderUmlClass,
  renderUmlComponent,
} from "./structured-shapes.ts";
import { renderCodeSnippet } from "./code-snippet.ts";
import { renderMarkdownSnippet } from "./markdown-snippet.ts";
import { renderTableSheet } from "./table-sheet.ts";
import { renderTextNote } from "./text-note.ts";
import { renderPcbShape } from "./pcb-shapes.ts";
import type { SvgTheme } from "./theme.ts";
import { renderUiControl } from "./ui-control.ts";

export function renderShape(
  element: Element,
  box: Box,
  theme: SvgTheme,
  resolveAsset?: (source: string) => string,
  breadboard?: BreadboardNotation,
  canvasMode: "light" | "dark" = "light",
  defs: string[] = [],
): string {
  if (isBreadboardElementType(element.type))
    return renderBreadboardShape(element, box, breadboard);
  if (isBpmnShapeType(element.type)) return renderBpmnShape(element, box);
  if (isPcbElementType(element.type)) return renderPcbShape(element);
  switch (element.type) {
    case "draw.path": {
      const geometry = compoundPathGeometry(element);
      if (!geometry) return "";
      const closedPath = geometry.path
        ? tag(
            "path",
            styled(
              {
                d: geometry.path,
                transform: `translate(${fmt(box.x)} ${fmt(box.y)})`,
                fill: theme.ink,
                stroke: "none",
                "fill-rule": (element.semantic as PathSemantic).fillRule,
              },
              element.visual,
              element.id,
            ),
          )
        : "";
      const openPath = geometry.openPath
        ? tag("path", {
            ...styled(
              {
                d: geometry.openPath,
                transform: `translate(${fmt(box.x)} ${fmt(box.y)})`,
                fill: "none",
                stroke: theme.ink,
              },
              element.visual,
              element.id,
            ),
            fill: "none",
          })
        : "";
      return closedPath + openPath;
    }
    case "draw.freehand": {
      const geometry = freehandGeometry(element);
      if (!geometry) return "";
      const brush = (element.semantic as FreehandSemantic).brush;
      const ink =
        brush === undefined
          ? theme.ink
          : FREEHAND_CANVAS_THEMES[canvasMode].ink;
      const visual =
        brush === "highlighter"
          ? {
              ...element.visual,
              style: {
                ...element.visual.style,
                opacity: element.visual.style?.opacity ?? 0.38,
              },
            }
          : element.visual;
      if (geometry.pressureOutline) {
        const style = visual.style;
        const hasFill =
          (element.semantic as { closed?: boolean }).closed === true &&
          Boolean(
            style?.fillGradient ||
              (style?.fill &&
                style.fill !== "none" &&
                style.fill !== "transparent"),
          );
        const paths: string[] = [];
        if (hasFill) {
          const fill = styled(
            { d: geometry.path, stroke: "none" },
            element.visual,
            element.id,
          );
          fill["stroke"] = "none";
          fill["stroke-width"] = undefined;
          fill["stroke-dasharray"] = undefined;
          fill["stroke-linecap"] = undefined;
          fill["stroke-linejoin"] = undefined;
          fill["stroke-miterlimit"] = undefined;
          fill["opacity"] = undefined;
          paths.push(tag("path", fill));
        }
        const outline = styled(
          { d: geometry.pressureOutline.path, fill: "none", stroke: ink },
          visual,
          element.id,
        );
        outline["fill"] = outline["stroke"] ?? ink;
        outline["fill-rule"] = "evenodd";
        outline["stroke"] = "none";
        outline["stroke-width"] = undefined;
        outline["stroke-dasharray"] = undefined;
        outline["stroke-linecap"] = undefined;
        outline["stroke-linejoin"] = undefined;
        outline["stroke-miterlimit"] = undefined;
        outline["opacity"] = undefined;
        paths.push(tag("path", outline));
        return wrap(
          "g",
          {
            transform: `translate(${fmt(box.x)} ${fmt(box.y)})`,
            opacity: style?.opacity,
          },
          paths.join(""),
        );
      }
      return tag(
        "path",
        styled(
          {
            d: geometry.path,
            transform: `translate(${fmt(box.x)} ${fmt(box.y)})`,
            fill: "none",
            stroke: ink,
            "stroke-width": 2,
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          },
          visual,
          element.id,
        ),
      );
    }
    case "draw.sketch": {
      const semantic = element.semantic as SketchSemantic;
      const palette = FREEHAND_CANVAS_THEMES[canvasMode];
      const visual = {
        ...element.visual,
        style: { ...element.visual.style, opacity: undefined },
      };
      const suffix = Array.from(element.id, (c) =>
        c.codePointAt(0)?.toString(16),
      ).join("-");
      const clipId = `nd-sketch-clip-${suffix}`;
      const padId = `nd-sketch-pad-${suffix}`;
      const outline = roundedRectPath(box, resolvedCornerRadii(visual.style));
      defs.push(
        wrap(
          "clipPath",
          { id: clipId, clipPathUnits: "userSpaceOnUse" },
          tag("path", { d: outline }),
        ),
      );
      const spec = sketchPadPatternSpec(semantic.padStyle);
      if (spec) {
        const attrs = { stroke: palette.line, opacity: 0.45 };
        const primitive =
          spec.kind === "circle"
            ? tag("circle", {
                cx: spec.cx,
                cy: spec.cy,
                r: spec.r,
                fill: palette.line,
                opacity: 0.45,
              })
            : spec.kind === "line"
              ? tag("line", {
                  x1: spec.x1,
                  y1: spec.y1,
                  x2: spec.x2,
                  y2: spec.y2,
                  ...attrs,
                })
              : tag("path", { d: spec.d, fill: "none", ...attrs });
        defs.push(
          wrap(
            "pattern",
            {
              id: padId,
              patternUnits: "userSpaceOnUse",
              x: box.x,
              y: box.y,
              width: 24,
              height: 24,
            },
            primitive,
          ),
        );
      }
      const paint = styled(
        { fill: palette.surface, stroke: palette.line, "stroke-width": 1.5 },
        visual,
        element.id,
      );
      const parts = rectStrokeParts(box, visual.style);
      const background = parts
        ? rectStrokeMarkup(
            parts,
            { fill: String(paint.fill), stroke: String(paint.stroke) },
            `nd-sketch-border-${suffix}`,
          )
        : tag("path", { d: outline, ...paint });
      const pad = spec
        ? wrap(
            "g",
            { "clip-path": `url(#${clipId})` },
            tag("rect", { ...box, fill: `url(#${padId})` }),
          )
        : "";
      const label = semantic.label
        ? text(
            textStyled(
              {
                x: box.x + 10,
                y: box.y + 16,
                fill: palette.muted,
                "font-size": 12,
              },
              visual,
            ),
            semantic.label,
          ) +
          tag("line", {
            x1: box.x,
            y1: box.y + 24,
            x2: box.x + box.width,
            y2: box.y + 24,
            stroke: palette.line,
          })
        : "";
      const strokes = sketchGeometry(element, box)
        .map(({ stroke, renderedWidth, runs }) =>
          runs
            .map((run) => {
              const color = stroke.color ?? palette.ink;
              const attrs = {
                opacity: stroke.opacity ?? defaultOpacityOf(stroke.brush),
                style: stroke.blendMode
                  ? `mix-blend-mode: ${stroke.blendMode};`
                  : undefined,
              };
              return run.pressureOutline
                ? tag("path", {
                    d: run.pressureOutline.path,
                    fill: color,
                    "fill-rule": "evenodd",
                    ...attrs,
                  })
                : tag("path", {
                    d: run.path,
                    fill: "none",
                    stroke: color,
                    "stroke-width": renderedWidth,
                    "stroke-linecap": "round",
                    "stroke-linejoin": "round",
                    ...attrs,
                  });
            })
            .join(""),
        )
        .join("");
      return wrap(
        "g",
        { opacity: element.visual.style?.opacity },
        background +
          pad +
          label +
          wrap(
            "g",
            { "clip-path": `url(#${clipId})` },
            wrap(
              "g",
              { transform: `translate(${fmt(box.x)} ${fmt(box.y)})` },
              strokes,
            ),
          ),
      );
    }
    case "image.raster": {
      const semantic = element.semantic as ImageSemantic;
      const imageBox = semantic.crop
        ? croppedImageBox(semantic.crop, {
            x: 0,
            y: 0,
            width: box.width,
            height: box.height,
          })
        : box;
      const image = tag("image", {
        ...imageBox,
        href: resolveAsset ? resolveAsset(semantic.src) : semantic.src,
        "aria-label": semantic.alt,
        opacity: element.visual.style?.opacity ?? 1,
        preserveAspectRatio: semantic.crop
          ? "none"
          : semantic.fit === "fill"
            ? "none"
            : semantic.fit === "cover"
              ? "xMidYMid slice"
              : "xMidYMid meet",
      });
      const painted = semantic.crop
        ? wrap("svg", { ...box, overflow: "hidden" }, image)
        : image;
      if (
        !element.visual.style?.cornerRadii &&
        !element.visual.style?.cornerRadius
      )
        return painted;
      const clipId = `${gradientId(element.id)}-corners`;
      return (
        wrap(
          "defs",
          {},
          wrap(
            "clipPath",
            { id: clipId, clipPathUnits: "userSpaceOnUse" },
            tag("path", {
              d: roundedRectPath(
                box,
                resolvedCornerRadii(element.visual.style),
              ),
            }),
          ),
        ) + wrap("g", { "clip-path": `url(#${clipId})` }, painted)
      );
    }
    case "frame": {
      const semantic = element.semantic as FrameSemantic;
      const outside = resolveTitlePlacement(semantic) === "outside";
      const parts = rectStrokeParts(box, element.visual.style);
      const paint = styled(
        { fill: "#ffffff", stroke: "#cbd5e1" },
        element.visual,
        element.id,
      );
      const clipId = `nd-strokes-${Array.from(element.id, (c) => c.codePointAt(0)?.toString(16)).join("-")}`;
      return (
        (parts
          ? rectStrokeMarkup(
              parts,
              {
                fill: String(paint.fill),
                stroke: String(paint.stroke),
                opacity: element.visual.style?.opacity,
              },
              clipId,
            )
          : tag(
              element.visual.style?.cornerRadii ? "path" : "rect",
              styled(
                element.visual.style?.cornerRadii
                  ? {
                      d: roundedRectPath(
                        box,
                        resolvedCornerRadii(element.visual.style),
                      ),
                      fill: "#ffffff",
                      stroke: "#cbd5e1",
                      "stroke-width": 1,
                    }
                  : {
                      ...box,
                      rx: element.visual.style?.cornerRadius ?? 0,
                      fill: "#ffffff",
                      stroke: "#cbd5e1",
                      "stroke-width": 1,
                    },
                element.visual,
                element.id,
              ),
            )) +
        (semantic.showTitle === false
          ? ""
          : text(
              textStyled(
                {
                  x: outside ? box.x : box.x + 8,
                  y: outside ? box.y - FRAME_OUTSIDE_TITLE_GAP : box.y + 16,
                  fill: theme.ink,
                  "font-size": 12,
                },
                element.visual,
              ),
              readString(element.semantic, "name"),
            ))
      );
    }
    case "shape.geo":
      return renderGeo(element, box, theme);
    case "node.generic":
      return renderNode(element, box, theme);
    case "sequence.participant":
      return renderSequenceParticipant(element, box, theme);
    case "sequence.activation":
      return renderSequenceActivation(element, box, theme);
    case "erd.view":
    case "erd.materialized-view":
    case "erd.function":
    case "erd.procedure":
      return renderDatabaseObject(element, box, theme);
    case "erd.table":
      return renderErdTable(element, box, theme);
    case "text.code":
      return renderCodeSnippet(element, box);
    case "text.markdown":
      return renderMarkdownSnippet(element, box);
    case "table.sheet":
      return renderTableSheet(element, box, theme);
    case UmlComponentType.Component:
    case UmlComponentType.Interface:
    case UmlComponentType.Port:
      return renderUmlComponent(element, box, theme);
    case "state.node":
      return stateNodeNotation(element, box)
        .map((primitive) => renderNotationPrimitive(primitive))
        .join("");
    case "usecase.node":
      return useCaseNodeNotation(element, box)
        .map((primitive) => renderNotationPrimitive(primitive))
        .join("");
    case "uml.class":
      return renderUmlClass(element, box, theme);
    case "ui.control":
      return renderUiControl(element, box, theme);
    case "ui.icon": {
      const semantic = element.semantic as {
        icon?: string;
        path?: string;
        viewBox?: number;
      };
      const style = element.visual.style;
      const source =
        semantic.path !== undefined
          ? { path: semantic.path }
          : findIcon(semantic.icon ?? "");
      const stroke = style?.stroke ?? "#000000";
      const painted = source
        ? renderIconMarkup(source, box, {
            stroke,
            strokeWidth: style?.strokeWidth ?? 2,
            fill: style?.fill ?? "none",
            viewBox: semantic.viewBox ?? 24,
            opacity: style?.opacity,
          })
        : wrap(
            "g",
            { opacity: style?.opacity },
            renderIconPlaceholder(box, stroke),
          );
      const flipX = element.visual.flipX === true;
      const flipY = element.visual.flipY === true;
      if (!flipX && !flipY) return painted;
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      return wrap(
        "g",
        {
          transform: `translate(${fmt(cx)} ${fmt(cy)}) scale(${flipX ? -1 : 1} ${flipY ? -1 : 1}) translate(${fmt(-cx)} ${fmt(-cy)})`,
        },
        painted,
      );
    }
    case "text.note":
      return renderTextNote(element, box, theme);
    default:
      return renderUnsupported(element, box, theme);
  }
}
