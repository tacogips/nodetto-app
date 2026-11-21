import { keyboardNotation, type Box } from "@nodetto/core";
import type { Element } from "@nodetto/ir";
import { For, type JSX } from "solid-js";
import { KeyboardPrimitiveView } from "./KeyboardPrimitiveView.tsx";

export interface KeyboardShapeViewProps {
  readonly element: Element;
  readonly box: Box;
}

/** A keyboard layout grid or keycap, drawn by the shared notation. */
export function KeyboardShapeView(props: KeyboardShapeViewProps): JSX.Element {
  const body = () => keyboardNotation(props.element, props.box).body;
  return (
    <svg
      class="nodetto-keyboard"
      width={props.box.width}
      height={props.box.height}
      viewBox={`0 0 ${props.box.width} ${props.box.height}`}
      preserveAspectRatio="none"
      style={{
        overflow: "visible",
        position: "absolute",
        left: 0,
        top: 0,
        "pointer-events": "none",
      }}
    >
      <title>{props.element.type}</title>
      <For each={body()}>
        {(primitive) => <KeyboardPrimitiveView primitive={primitive} />}
      </For>
    </svg>
  );
}
