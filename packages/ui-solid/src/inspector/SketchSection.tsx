import type { Editor } from "@nodetto/core";
import {
  getElementTypeDefinition,
  MAX_SKETCH_POINTS,
  MAX_SKETCH_STROKES,
  type Element,
  type SketchSemantic,
  type SketchPadStyle,
} from "@nodetto/ir";
import { createSignal, type JSX, Show } from "solid-js";
import {
  canFlattenSketchToPath,
  clearSketchStrokes,
  convertSketchToFreehand,
  flattenSketchToPath,
  type FreehandActionResult,
} from "../../../core/src/freehand/actions.ts";
import {
  sketchGeometry,
  sketchShapeUtil,
} from "../../../core/src/shapes/sketch.ts";
import { createEditorSignals } from "../adapter.ts";
import { freehandUiState } from "../freehand-state.ts";
import { Field, Section, SelectInput, TextInput } from "./controls.tsx";

export function SketchSection(props: {
  editor: Editor;
  element: Element;
}): JSX.Element {
  const signals = createEditorSignals(props.editor);
  const semantic = () => props.element.semantic as SketchSemantic;
  const disabled = () => {
    signals.rev();
    return (
      props.editor.readOnly ||
      !!props.editor.createShapeContext().isLocked?.(props.element.id)
    );
  };
  const commonReason = () => {
    signals.rev();
    const element = props.editor.store.get(props.element.id);
    if (
      !element ||
      element.type !== "draw.sketch" ||
      element.page !== props.editor.currentPageId
    )
      return "not-found: Element not found on the current page.";
    if (disabled()) return "locked: Element is locked.";
    return "";
  };
  const explodeReason = () => {
    const common = commonReason();
    if (common) return common;
    const element = props.editor.store.get(props.element.id);
    if (!element) return "not-found: Element not found on the current page.";
    if (!props.editor.canCreateOn(element.page, "draw.freehand"))
      return "unsupported-page: Freehand is unavailable on this page.";
    const context = props.editor.createShapeContext();
    const box = sketchShapeUtil.getBounds(element, context);
    const runs = box
      ? sketchGeometry(element, box).reduce(
          (count, stroke) => count + stroke.runs.length,
          0,
        )
      : 0;
    if (!runs) return "empty: Sketch has no strokes.";
    if (runs > 1) {
      const elements = props.editor.store.getPageElements(element.page);
      if (
        elements.some((candidate) => {
          const definition = getElementTypeDefinition(candidate.type);
          return (
            definition?.onReferenceDeleted === "cascade" &&
            definition
              .references(candidate.semantic)
              .some((ref) => ref.id === element.id)
          );
        })
      )
        return "has-references: Disconnect edges before exploding multiple strokes.";
      if (
        elements.some(
          (candidate) =>
            (candidate.type === "frame" || candidate.type === "group") &&
            (
              candidate.semantic as { memberIds?: readonly string[] }
            ).memberIds?.includes(element.id) &&
            context.isLocked?.(candidate.id),
        )
      )
        return "locked: Containing frame or group is locked.";
    }
    return "";
  };
  const state = freehandUiState(props.editor);
  const [notice, setNotice] = createSignal("");
  const update = (patch: Partial<SketchSemantic>) => {
    if (!disabled())
      props.editor.apply([
        {
          type: "updateSemantic",
          id: props.element.id,
          semantic: { ...semantic(), ...patch },
        },
      ]);
  };
  const flatten = () => canFlattenSketchToPath(props.editor, props.element.id);
  const run = (action: () => FreehandActionResult<unknown>) => {
    if (disabled()) return;
    const result = action();
    setNotice(result.ok ? "" : `${result.code}: ${result.message}`);
  };
  return (
    <Section title="Freehand write">
      <Field label="Label">
        <TextInput
          label="Label"
          value={semantic().label ?? ""}
          disabled={disabled()}
          onCommit={(label) => update({ label })}
        />
      </Field>
      <Field label="Pad style">
        <SelectInput
          disabled={disabled()}
          label="Pad style"
          value={semantic().padStyle ?? "plain"}
          options={[
            { value: "plain", label: "Plain" },
            { value: "ruled", label: "Ruled" },
            { value: "grid", label: "Grid" },
            { value: "dots", label: "Dots" },
          ]}
          onCommit={(padStyle) =>
            update({ padStyle: padStyle as SketchPadStyle })
          }
        />
      </Field>
      <p>{semantic().strokes.length} strokes</p>
      <Show
        when={
          semantic().strokes.length > MAX_SKETCH_STROKES ||
          semantic().strokes.reduce(
            (n, stroke) => n + stroke.points.length,
            0,
          ) > MAX_SKETCH_POINTS
        }
      >
        <p role="status">
          Exceeds recommended limit (512 strokes / 20,000 points); erase strokes
          or start a new box
        </p>
      </Show>
      <button
        type="button"
        disabled={disabled()}
        onClick={() =>
          state.setActiveSketchId(
            state.activeSketchId() === props.element.id
              ? null
              : props.element.id,
          )
        }
      >
        {state.activeSketchId() === props.element.id
          ? "Finish drawing"
          : "Draw inside"}
      </button>
      <button
        type="button"
        disabled={!!commonReason()}
        title={commonReason()}
        onClick={() =>
          run(() => clearSketchStrokes(props.editor, props.element.id))
        }
      >
        Clear strokes
      </button>
      <button
        type="button"
        disabled={!!explodeReason()}
        title={explodeReason()}
        onClick={() =>
          run(() => convertSketchToFreehand(props.editor, props.element.id))
        }
      >
        Explode to strokes
      </button>
      <button
        type="button"
        disabled={disabled() || !flatten().ok}
        title={(() => {
          const result = flatten();
          return result.ok ? "" : `${result.code}: ${result.message}`;
        })()}
        onClick={() =>
          run(() => flattenSketchToPath(props.editor, props.element.id))
        }
      >
        Flatten to vector path
      </button>
      <Show when={notice()}>
        <p role="status">{notice()}</p>
      </Show>
    </Section>
  );
}
