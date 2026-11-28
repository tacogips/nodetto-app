import { sketchGeometry, sketchPadPatternSpec, type Box } from "@nodetto/core";
import type { Element, SketchSemantic } from "@nodetto/ir";
import { For, Show, type JSX } from "solid-js";

export function SketchView(props: {
  element: Element;
  box: Box;
  canvasMode?: "light" | "dark";
  editing?: boolean;
}): JSX.Element {
  const semantic = () => props.element.semantic as SketchSemantic;
  const pattern = () => sketchPadPatternSpec(semantic().padStyle);
  const id = () =>
    `nd-sketch-${Array.from(props.element.id, (c) => c.codePointAt(0)?.toString(16)).join("-")}`;
  const ink = () =>
    props.canvasMode === "dark"
      ? "var(--nodetto-canvas-crop-line, #f8fafc)"
      : "var(--nodetto-ink, #1d2a2e)";
  const surface = "var(--nodetto-canvas-ruler-surface, #fffdf8)";
  const line = "var(--nodetto-canvas-ruler-line, #d8d2c3)";
  const radius = () => props.element.visual.style?.cornerRadius ?? 8;
  return (
    <svg
      width="100%"
      height="100%"
      classList={{ "nodetto-sketch-editing": props.editing }}
    >
      <title>Freehand write</title>
      <defs>
        <clipPath id={`${id()}-clip`}>
          <rect
            width={props.box.width}
            height={props.box.height}
            rx={radius()}
          />
        </clipPath>
        <Show when={pattern()}>
          {(tile) => (
            <pattern
              id={`${id()}-pad`}
              width={tile().width}
              height={tile().height}
              patternUnits="userSpaceOnUse"
            >
              <Show when={tile().kind === "line"}>
                <line x1="0" y1="23.5" x2="24" y2="23.5" stroke={line} />
              </Show>
              <Show when={tile().kind === "path"}>
                <path d="M24 0 H0 V24" fill="none" stroke={line} />
              </Show>
              <Show when={tile().kind === "circle"}>
                <circle cx="12" cy="12" r="1.2" fill={line} />
              </Show>
            </pattern>
          )}
        </Show>
      </defs>
      <rect
        width={props.box.width}
        height={props.box.height}
        rx={radius()}
        fill={props.element.visual.style?.fill ?? surface}
        stroke={props.element.visual.style?.stroke ?? line}
        stroke-width={props.element.visual.style?.strokeWidth ?? 1}
      />
      <g clip-path={`url(#${id()}-clip)`}>
        <Show when={pattern()}>
          <rect
            width={props.box.width}
            height={props.box.height}
            fill={`url(#${id()}-pad)`}
          />
        </Show>
        <For each={sketchGeometry(props.element, props.box)}>
          {(geometry) => (
            <g
              opacity={
                geometry.stroke.opacity ??
                (geometry.stroke.brush === "highlighter" ? 0.38 : 1)
              }
              style={{
                "mix-blend-mode": geometry.stroke.blendMode ?? "normal",
              }}
            >
              <For each={geometry.runs}>
                {(run) => (
                  <path
                    d={run.pressureOutline?.path ?? run.path}
                    fill={
                      run.pressureOutline
                        ? (geometry.stroke.color ?? ink())
                        : "none"
                    }
                    fill-rule="evenodd"
                    stroke={
                      run.pressureOutline
                        ? "none"
                        : (geometry.stroke.color ?? ink())
                    }
                    stroke-width={geometry.renderedWidth}
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                )}
              </For>
            </g>
          )}
        </For>
        <Show when={semantic().label}>
          <text x="8" y="17" fill="var(--nodetto-canvas-ruler-text, #596366)">
            {semantic().label}
          </text>
        </Show>
      </g>
      <Show when={props.editing}>
        <rect
          width={props.box.width}
          height={props.box.height}
          rx={radius()}
          fill="none"
          stroke={ink()}
          stroke-width="2"
        />
      </Show>
    </svg>
  );
}
