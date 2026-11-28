import { FREEHAND_BRUSH_PRESETS, type Editor } from "@nodetto/core";
import type { BlendMode, ElementId, FreehandBrush } from "@nodetto/ir";
import { createSignal } from "solid-js";

export type FreehandEraserMode = "stroke" | "partial";
export interface FreehandPreset {
  readonly color?: string;
  readonly width: number;
  readonly opacity: number;
  readonly blendMode?: BlendMode;
  readonly smoothing: number;
  readonly streamline: number;
}
function createState(editor: Editor) {
  const [presets, setPresets] = createSignal<
    Record<FreehandBrush, FreehandPreset>
  >({
    pen: { ...FREEHAND_BRUSH_PRESETS.pen },
    marker: { ...FREEHAND_BRUSH_PRESETS.marker },
    highlighter: {
      ...FREEHAND_BRUSH_PRESETS.highlighter,
      color: FREEHAND_BRUSH_PRESETS.highlighter.defaultColor,
    },
  });
  const [eraser, setEraser] = createSignal<{
    mode: FreehandEraserMode;
    radius: number;
  }>({ mode: "stroke", radius: 12 });
  const [activeSketchId, setActiveSketchId] = createSignal<ElementId | null>(
    null,
  );
  editor.subscribe(() => {
    const id = activeSketchId();
    const element = id === null ? undefined : editor.store.get(id);
    if (
      id !== null &&
      (editor.readOnly ||
        !element ||
        element.type !== "draw.sketch" ||
        element.page !== editor.currentPageId)
    )
      setActiveSketchId(null);
  });
  return {
    presets,
    setPresets,
    eraser,
    setEraser,
    activeSketchId,
    setActiveSketchId,
  };
}
export type FreehandUiState = ReturnType<typeof createState>;
const states = new WeakMap<Editor, FreehandUiState>();
export function freehandUiState(editor: Editor): FreehandUiState {
  let state = states.get(editor);
  if (!state) {
    state = createState(editor);
    states.set(editor, state);
  }
  return state;
}
