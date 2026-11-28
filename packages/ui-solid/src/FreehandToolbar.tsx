import { FREEHAND_SWATCHES, type Editor } from "@nodetto/core";
import type { BlendMode, FreehandBrush } from "@nodetto/ir";
import { For, Show, type JSX } from "solid-js";
import { createEditorSignals } from "./adapter.ts";
import { freehandUiState, type FreehandPreset } from "./freehand-state.ts";
import { canUseTool, Tool, type ToolKind } from "./tools.ts";
import "./FreehandToolbar.css";

export function FreehandToolbar(props: {
  editor: Editor;
  tool: ToolKind;
  onToolChange: (tool: ToolKind) => void;
}): JSX.Element {
  const state = freehandUiState(props.editor);
  const readOnly = createEditorSignals(props.editor).readOnly;
  const brush = (): FreehandBrush =>
    props.tool === Tool.FreehandMarker
      ? "marker"
      : props.tool === Tool.FreehandHighlighter
        ? "highlighter"
        : "pen";
  const preset = () => state.presets()[brush()];
  const patch = (value: Partial<FreehandPreset>) =>
    state.setPresets((prev) => ({
      ...prev,
      [brush()]: { ...prev[brush()], ...value },
    }));
  const tools = [
    [Tool.Select, "Select", "V"],
    [Tool.Freehand, "Pen", "P"],
    [Tool.FreehandMarker, "Marker", "M"],
    [Tool.FreehandHighlighter, "Highlighter", "K"],
    [Tool.FreehandEraser, "Eraser", "E"],
    [Tool.FreehandBox, "Freehand write", "S"],
  ] as const;
  return (
    <div
      class="nodetto-freehand-toolbar"
      role="toolbar"
      aria-label="Freehand tools"
    >
      <For each={tools}>
        {([tool, label, key]) => (
          <button
            type="button"
            aria-label={label}
            title={`${label} (${key})`}
            aria-pressed={props.tool === tool}
            disabled={!canUseTool(tool, readOnly())}
            onClick={() => props.onToolChange(tool)}
          >
            {label}
          </button>
        )}
      </For>
      <Show when={state.activeSketchId() !== null}>
        <span>Editing Freehand write</span>
        <button type="button" onClick={() => state.setActiveSketchId(null)}>
          Done (Esc)
        </button>
      </Show>
      <Show
        when={props.tool === Tool.FreehandEraser}
        fallback={
          <Show
            when={
              props.tool === Tool.Freehand ||
              props.tool === Tool.FreehandMarker ||
              props.tool === Tool.FreehandHighlighter
            }
          >
            <For each={FREEHAND_SWATCHES}>
              {(swatch) => (
                <button
                  type="button"
                  aria-label={swatch.label}
                  aria-pressed={preset().color === swatch.value}
                  disabled={readOnly()}
                  onClick={() => patch({ color: swatch.value })}
                >
                  {swatch.label}
                </button>
              )}
            </For>
            <label>
              Width{" "}
              <input
                aria-label="Width"
                type="range"
                min="0.1"
                max="64"
                step="0.1"
                value={preset().width}
                disabled={readOnly()}
                onInput={(e) => patch({ width: e.currentTarget.valueAsNumber })}
              />
            </label>
            <label>
              Smoothing{" "}
              <input
                aria-label="Smoothing"
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={preset().smoothing}
                disabled={readOnly()}
                onInput={(e) =>
                  patch({ smoothing: e.currentTarget.valueAsNumber })
                }
              />
            </label>
            <Show when={brush() === "highlighter"}>
              <label>
                Opacity{" "}
                <input
                  aria-label="Opacity"
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={preset().opacity}
                  disabled={readOnly()}
                  onInput={(e) =>
                    patch({ opacity: e.currentTarget.valueAsNumber })
                  }
                />
              </label>
              <label>
                Blend mode{" "}
                <select
                  aria-label="Blend mode"
                  value={preset().blendMode ?? "normal"}
                  disabled={readOnly()}
                  onChange={(e) =>
                    patch({ blendMode: e.currentTarget.value as BlendMode })
                  }
                >
                  <option value="normal">Normal</option>
                  <option value="multiply">Multiply</option>
                  <option value="screen">Screen</option>
                </select>
              </label>
            </Show>
          </Show>
        }
      >
        <label>
          Eraser mode{" "}
          <select
            aria-label="Eraser mode"
            value={state.eraser().mode}
            disabled={readOnly()}
            onChange={(e) =>
              state.setEraser({
                ...state.eraser(),
                mode: e.currentTarget.value as "stroke" | "partial",
              })
            }
          >
            <option value="stroke">Whole stroke</option>
            <option value="partial">Split</option>
          </select>
        </label>
        <label>
          Radius{" "}
          <input
            aria-label="Radius"
            type="range"
            min="1"
            max="100"
            step="1"
            value={state.eraser().radius}
            disabled={readOnly()}
            onInput={(e) =>
              state.setEraser({
                ...state.eraser(),
                radius: e.currentTarget.valueAsNumber,
              })
            }
          />
        </label>
      </Show>
    </div>
  );
}
