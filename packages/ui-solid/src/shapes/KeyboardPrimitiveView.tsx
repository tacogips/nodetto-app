import type { KeyboardPrimitive } from "@nodetto/core";
import { For, type JSX, Match, Switch } from "solid-js";
import { primitiveAttributes } from "./bpmn-primitive.ts";

/** One keyboard notation primitive as SVG, shared by keys and ghosts. */
export function KeyboardPrimitiveView(props: {
  readonly primitive: KeyboardPrimitive;
}): JSX.Element {
  const attrs = () => ({
    ...primitiveAttributes(props.primitive).attrs,
    class: `keyboard-${props.primitive.role}`,
    opacity: props.primitive.opacity,
  });
  return (
    <Switch>
      <Match when={props.primitive.kind === "rect"}>
        <rect {...attrs()} />
      </Match>
      <Match when={props.primitive.kind === "path"}>
        <path {...attrs()} />
      </Match>
      <Match when={props.primitive.kind === "polygon"}>
        <polygon {...attrs()} />
      </Match>
      <Match when={props.primitive.kind === "circle"}>
        <circle {...attrs()} />
      </Match>
      <Match when={props.primitive.kind === "text"}>
        <text {...attrs()}>
          <For
            each={props.primitive.kind === "text" ? props.primitive.lines : []}
          >
            {(line) => (
              <tspan
                x={props.primitive.kind === "text" ? props.primitive.x : 0}
              >
                {line}
              </tspan>
            )}
          </For>
        </text>
      </Match>
    </Switch>
  );
}
