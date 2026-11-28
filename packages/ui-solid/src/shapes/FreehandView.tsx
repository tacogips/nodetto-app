import { freehandGeometry, gradientId, strokeGradientId } from "@nodetto/core";
import type { Element } from "@nodetto/ir";
import { type JSX, Show } from "solid-js";
import { SvgFillGradient } from "./SvgFillGradient.tsx";
import { svgStyle } from "./visual.ts";
export function FreehandView(props: {
  element: Element;
  canvasMode?: "light" | "dark";
}): JSX.Element {
  const brush = () => (props.element.semantic as { brush?: string }).brush;
  const defaultInk = () =>
    brush() === undefined
      ? "#1d2a2e"
      : props.canvasMode === "dark"
        ? "var(--nodetto-canvas-crop-line, #f8fafc)"
        : "var(--nodetto-ink, #1d2a2e)";
  const fillPaint = () =>
    props.element.visual.style?.fillGradient
      ? `url(#${gradientId(props.element.id)})`
      : (props.element.visual.style?.fill ?? "none");
  const strokePaint = () =>
    props.element.visual.style?.strokeGradient
      ? `url(#${strokeGradientId(props.element.id)})`
      : (props.element.visual.style?.stroke ?? defaultInk());
  return (
    <Show when={freehandGeometry(props.element)}>
      {(geometry) => (
        <svg
          width="100%"
          height="100%"
          style={{ overflow: "visible" }}
          opacity={
            brush() === "highlighter" &&
            props.element.visual.style?.opacity === undefined
              ? 0.38
              : undefined
          }
        >
          <title>Freehand stroke</title>
          <SvgFillGradient
            element={props.element}
            width={geometry().box.width}
            height={geometry().box.height}
          />
          <Show
            when={geometry().pressureOutline}
            fallback={
              <path
                data-smart-paint="svg"
                d={geometry().path}
                fill="none"
                stroke={defaultInk()}
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                {...svgStyle(props.element.visual, props.element.id)}
              />
            }
          >
            {(outline) => (
              <>
                <Show
                  when={
                    (props.element.semantic as { closed?: boolean }).closed ===
                      true && fillPaint() !== "none"
                  }
                >
                  <path
                    data-smart-paint="svg"
                    d={geometry().path}
                    fill={fillPaint()}
                    stroke="none"
                  />
                </Show>
                <path
                  data-smart-pressure
                  d={outline().path}
                  fill={strokePaint()}
                  fill-rule="evenodd"
                  stroke="none"
                />
              </>
            )}
          </Show>
        </svg>
      )}
    </Show>
  );
}
