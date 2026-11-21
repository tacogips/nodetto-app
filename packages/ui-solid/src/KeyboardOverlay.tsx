import {
  type Editor,
  keyboardGeometry,
  keyboardGhostNotation,
} from "@nodetto/core";
import { type Accessor, createMemo, For } from "solid-js";
import { KeyboardPrimitiveView } from "./shapes/KeyboardPrimitiveView.tsx";

export interface KeyboardOverlayProps {
  readonly editor: Editor;
  readonly revision: Accessor<number>;
}

/**
 * The live ghost half of every layout whose mirror is linked, drawn with the
 * same notation SVG export uses. Ghosts are not elements: they cannot be
 * picked, and they follow every edit of the source half.
 */
export function KeyboardOverlay(props: KeyboardOverlayProps) {
  const layouts = createMemo(() => {
    props.revision();
    return keyboardGeometry(
      props.editor.getSnapshot(),
      props.editor.currentPageId,
    ).filter((layout) => layout.ghosts.length > 0);
  });
  return (
    <g class="keyboard-overlay" pointer-events="none">
      <For each={layouts()}>
        {(layout) => (
          <g
            data-keyboard-ghosts={layout.layoutId}
            transform={`translate(${layout.origin.x} ${layout.origin.y})`}
          >
            <For each={keyboardGhostNotation(layout)}>
              {(primitive) => <KeyboardPrimitiveView primitive={primitive} />}
            </For>
          </g>
        )}
      </For>
    </g>
  );
}
