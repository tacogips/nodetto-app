import {
  boxCenter,
  type Editor,
  FreehandEraserGesture,
  type FreehandEraserPreview,
  FreehandGesture,
  type FreehandGestureOptions,
  pressureStrokeOutline,
  rotatePoint,
} from "@nodetto/core";
import type { ElementId, FreehandBrush, FreehandPoint } from "@nodetto/ir";
import {
  createMemo,
  createSignal,
  For,
  type JSX,
  onCleanup,
  Show,
} from "solid-js";
import { freehandUiState } from "./freehand-state.ts";
import { isFreehandTool, Tool, type ToolKind } from "./tools.ts";

export function FreehandInput(props: {
  editor: Editor;
  tool: ToolKind;
  onToolChange?: (tool: ToolKind) => void;
  canvasMode: "light" | "dark";
  temporaryHand: boolean;
  onFocusCanvas?: () => void;
}): JSX.Element {
  const state = freehandUiState(props.editor);
  const [points, setPoints] = createSignal<readonly FreehandPoint[]>([]);
  const [eraserPreview, setEraserPreview] =
    createSignal<FreehandEraserPreview | null>(null);
  let options: FreehandGestureOptions = {
    brush: "pen",
    ...state.presets().pen,
  };
  let targetSketchId: ElementId | undefined;
  let pointer: number | null = null;
  const gesture = new FreehandGesture(props.editor, setPoints, () => options);
  const eraser = new FreehandEraserGesture(
    props.editor,
    setEraserPreview,
    () => ({
      ...state.eraser(),
      targetSketchId,
    }),
  );
  const cancel = (): boolean => {
    const canceled = gesture.cancel() || eraser.cancel();
    if (canceled) pointer = null;
    return canceled;
  };
  const cancelOnEscape = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && cancel()) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const cancelOnBlur = (): void => {
    cancel();
  };
  window.addEventListener("keydown", cancelOnEscape, true);
  window.addEventListener("blur", cancelOnBlur);
  onCleanup(() => {
    window.removeEventListener("keydown", cancelOnEscape, true);
    window.removeEventListener("blur", cancelOnBlur);
    gesture.dispose();
    eraser.dispose();
  });
  const sample = (event: PointerEvent): FreehandPoint => {
    const bounds = (
      event.currentTarget as SVGSVGElement
    ).getBoundingClientRect();
    return {
      ...props.editor.camera.screenToPage({
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
      }),
      pressure:
        event.pointerType === "mouse" && event.pressure === 0
          ? 0.5
          : event.pressure,
    };
  };
  const contains = (id: ElementId, point: FreehandPoint): boolean => {
    const element = props.editor.store.get(id);
    const box = props.editor.getBounds(id);
    const context = props.editor.createShapeContext();
    if (
      !element ||
      element.type !== "draw.sketch" ||
      !box ||
      context.isLocked?.(id) ||
      context.isHidden?.(id)
    )
      return false;
    const p = rotatePoint(
      point,
      boxCenter(box),
      -(element.visual.rotation ?? 0),
    );
    return (
      p.x >= box.x &&
      p.x <= box.x + box.width &&
      p.y >= box.y &&
      p.y <= box.y + box.height
    );
  };
  const preview = createMemo(() =>
    pressureStrokeOutline(
      points().map((point) => ({
        ...props.editor.camera.pageToScreen(point),
        pressure: point.pressure,
      })),
      false,
      options.width * props.editor.camera.get().z,
      0.25,
    ),
  );
  return (
    <svg
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        "touch-action": "none",
        cursor: "crosshair",
        "pointer-events": props.temporaryHand ? "none" : "auto",
      }}
      onPointerDown={(event) => {
        if (!gesture.active && !eraser.active) pointer = null;
        if (event.button !== 0 || props.temporaryHand || pointer !== null)
          return;
        const point = sample(event);
        const active = state.activeSketchId();
        if (active && !contains(active, point)) {
          props.onFocusCanvas?.();
          event.stopPropagation();
          state.setActiveSketchId(null);
          const page = props.editor.store.getPage(props.editor.currentPageId);
          if (page?.kind !== "freehand" && page?.mode !== "freehand")
            props.onToolChange?.(Tool.Select);
          return;
        }
        if (!active && !isFreehandTool(props.tool)) return;
        const selected = [...props.editor.selection.ids()].find((id) =>
          contains(id, point),
        );
        targetSketchId =
          active ?? (props.tool === Tool.FreehandEraser ? undefined : selected);
        const brush: FreehandBrush =
          props.tool === Tool.FreehandMarker
            ? "marker"
            : props.tool === Tool.FreehandHighlighter
              ? "highlighter"
              : "pen";
        options = { brush, ...state.presets()[brush], targetSketchId };
        const started =
          props.tool === Tool.FreehandEraser
            ? eraser.start(event.pointerId, point)
            : gesture.start(event.pointerId, point);
        if (!started) return;
        pointer = event.pointerId;
        props.onFocusCanvas?.();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (pointer !== event.pointerId || (!gesture.active && !eraser.active))
          return;
        event.stopPropagation();
        const point = sample(event);
        gesture.move(event.pointerId, point);
        eraser.move(event.pointerId, point);
      }}
      onPointerUp={(event) => {
        if (pointer !== event.pointerId) return;
        event.stopPropagation();
        const point = sample(event);
        gesture.finish(event.pointerId, point);
        eraser.finish(event.pointerId, point);
        pointer = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={(event) => {
        if (pointer === event.pointerId) {
          event.stopPropagation();
          cancel();
        }
      }}
      onLostPointerCapture={(event) => {
        if (pointer === event.pointerId) cancel();
      }}
    >
      <title>Freehand drawing surface</title>
      <path
        d={preview()?.path ?? ""}
        fill={
          options.color ??
          (props.canvasMode === "dark"
            ? "var(--nodetto-canvas-crop-line, #f8fafc)"
            : "var(--nodetto-ink, #1d2a2e)")
        }
        fill-rule="evenodd"
        opacity={options.opacity}
        style={{ "mix-blend-mode": options.blendMode ?? "normal" }}
      />
      <Show when={eraserPreview()}>
        {(preview) => {
          const cursor = () =>
            props.editor.camera.pageToScreen(preview().cursor);
          return (
            <>
              <For each={[...preview().stagedElements.keys()]}>
                {(id) => {
                  const box = props.editor.getBounds(id);
                  if (!box) return null;
                  const at = props.editor.camera.pageToScreen({
                    x: box.x,
                    y: box.y,
                  });
                  const zoom = props.editor.camera.get().z;
                  return (
                    <rect
                      x={at.x}
                      y={at.y}
                      width={box.width * zoom}
                      height={box.height * zoom}
                      fill="var(--nodetto-canvas-overlay)"
                      opacity="0.2"
                    />
                  );
                }}
              </For>
              <polyline
                points={preview()
                  .trail.map((p) => {
                    const s = props.editor.camera.pageToScreen(p);
                    return `${s.x},${s.y}`;
                  })
                  .join(" ")}
                fill="none"
                stroke="var(--nodetto-canvas-overlay)"
              />
              <circle
                cx={cursor().x}
                cy={cursor().y}
                r={preview().radius * props.editor.camera.get().z}
                fill="none"
                stroke="var(--nodetto-canvas-overlay)"
              />
            </>
          );
        }}
      </Show>
    </svg>
  );
}
