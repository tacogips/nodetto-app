import { Portal } from "solid-js/web";
import { paletteDragPreview } from "./palette-drag.ts";
import { ShapeView } from "./shapes/ShapeView.tsx";
import {
  findInsertionParent,
  insertKitComponent,
  planAttachToFrame,
  type Editor,
  type Vec,
} from "@nodetto/core";
import type { FrameSemantic } from "@nodetto/ir";
import { IconPicker } from "./IconPicker.tsx";
import { Icon } from "./Icon.tsx";
import { For, Show, createSignal, type JSX, onCleanup } from "solid-js";
import { createEditorSignals } from "./adapter.ts";
import type { CadViewControls } from "./cad/CadViewport.tsx";
import {
  PALETTE_ICONS,
  type ShapePaletteItem,
  shapePaletteGroups,
} from "./shape-palette.ts";
import {
  type ActionContext,
  type ActionId,
  actionTitle,
  getAction,
  runAction,
} from "./shortcuts.ts";
import {
  creationFor,
  canUseTool,
  isConnectorTool,
  isFreehandTool,
  Tool,
  type ToolKind,
} from "./tools.ts";
import type { WorkspaceId } from "./workspaces.ts";
import { searchPaletteShapes } from "./shape-search.ts";
import { ToolbarIcon } from "./ToolbarIcon.tsx";
import "./ShapePalette.css";

function insertionLocation(editor: Editor, point: Vec) {
  const page = editor.currentPageId;
  const parentId = findInsertionParent(
    editor.store,
    page,
    { ...point, width: 0, height: 0 },
    editor.createShapeContext(),
  );
  const frame = parentId ? editor.store.get(parentId) : undefined;
  const safe = frame ? (frame.semantic as FrameSemantic).safeArea : undefined;
  return {
    page,
    parentId,
    x: frame ? (frame.visual.x ?? 0) + (safe?.left ?? 0) : point.x,
    y: frame ? (frame.visual.y ?? 0) + (safe?.top ?? 0) : point.y,
  };
}

export function insertPaletteKit(editor: Editor, id: string, point: Vec) {
  if (!editor.canCreateOn(editor.currentPageId, "frame")) return "";
  const location = insertionLocation(editor, point);
  editor.beginBatch();
  try {
    const instance = insertKitComponent(editor, id, location);
    editor.endBatch();
    editor.selection.set([instance]);
    return instance;
  } catch (error) {
    editor.abortBatch();
    throw error;
  }
}

export function insertPaletteIcon(editor: Editor, name: string, point: Vec) {
  if (!editor.canCreateOn(editor.currentPageId, "ui.icon")) return null;
  const location = insertionLocation(editor, point);
  editor.beginBatch();
  try {
    const id = editor.createElement("ui.icon", {
      page: location.page,
      semantic: { icon: name },
      visual: {
        x: location.x,
        y: location.y,
        width: 24,
        height: 24,
        style: { stroke: "#000000" },
      },
    });
    if (location.parentId)
      editor.apply(planAttachToFrame(editor.store, location.parentId, id));
    editor.endBatch();
    editor.selection.set([id]);
    return id;
  } catch (error) {
    editor.abortBatch();
    throw error;
  }
}

export function ShapePalette(props: {
  readonly editor: Editor;
  readonly workspace: WorkspaceId;
  readonly tool: ToolKind;
  readonly onToolChange: (tool: ToolKind) => void;
  readonly context: ActionContext;
  readonly onShapeDrop?: (tool: ToolKind, client: Vec) => void;
  readonly onImportStl?: () => void;
  readonly cadViewControls?: CadViewControls;
}): JSX.Element {
  let drag:
    | {
        id: number;
        tool: ToolKind;
        x: number;
        y: number;
        moved: boolean;
        target: HTMLButtonElement;
        page: string;
        documentRevision: number;
      }
    | undefined;
  let suppressClick = false;
  const [preview, setPreview] = createSignal<
    | (NonNullable<ReturnType<typeof paletteDragPreview>> & { client: Vec })
    | null
  >(null);
  const cancelDrag = () => {
    const ended = drag;
    drag = undefined;
    setPreview(null);
    if (ended) {
      suppressClick = ended.moved;
      if (ended.target.hasPointerCapture(ended.id))
        ended.target.releasePointerCapture(ended.id);
    }
  };
  const currentDrag = () =>
    drag &&
    !props.editor.readOnly &&
    drag.page === props.editor.currentPageId &&
    drag.documentRevision === props.editor.documentOpenRevision;
  window.addEventListener("blur", cancelDrag);
  const cancelKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      suppressClick = drag?.moved ?? false;
      cancelDrag();
    }
  };
  const move = (event: PointerEvent) => {
    if (drag?.id !== event.pointerId) return;
    if (!currentDrag()) {
      cancelDrag();
      return;
    }
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 4)
      drag.moved = true;
    if (drag.moved) {
      const model = preview() ?? paletteDragPreview(props.editor, drag.tool);
      if (model)
        setPreview({
          ...model,
          client: { x: event.clientX, y: event.clientY },
        });
    }
  };
  const end = (event: PointerEvent) => {
    if (drag?.id !== event.pointerId) return;
    const ended = drag;
    const valid = currentDrag();
    cancelDrag();
    if (ended.moved && valid)
      props.onShapeDrop?.(ended.tool, { x: event.clientX, y: event.clientY });
  };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", end, true);
  const cancelPointer = (event: PointerEvent) => {
    if (drag?.id === event.pointerId) cancelDrag();
  };
  window.addEventListener("pointercancel", cancelPointer, true);
  window.addEventListener("keydown", cancelKey, true);
  onCleanup(() => {
    window.removeEventListener("blur", cancelDrag);
    window.removeEventListener("keydown", cancelKey, true);
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", end, true);
    window.removeEventListener("pointercancel", cancelPointer, true);
    cancelDrag();
  });
  const [iconPicker, setIconPicker] = createSignal(false);
  const centre = () =>
    props.editor.camera.screenToPage({
      x: props.context.viewport.width / 2,
      y: props.context.viewport.height / 2,
    });
  const [query, setQuery] = createSignal("");
  const results = () => searchPaletteShapes(query(), props.workspace);
  const signals = createEditorSignals(props.editor);
  const readOnly = () => {
    signals.rev();
    return props.editor.readOnly;
  };
  const enabled = (id: ActionId): boolean => {
    signals.rev();
    signals.selection();
    return !readOnly() && getAction(id).enabled(props.context);
  };
  const tiles = (items: readonly ShapePaletteItem[]) => (
    <div class="nodetto-shape-grid">
      <For each={items}>
        {(item) => (
          <button
            type="button"
            class="nodetto-shape-tile"
            aria-label={
              "toolbarIcon" in item
                ? item.label
                : `Draw ${item.label.toLowerCase()}`
            }
            aria-pressed={!item.action && props.tool === item.tool}
            title={
              "toolbarIcon" in item
                ? item.label
                : item.tool === Tool.Relation
                  ? "Relation — connect columns to document a join path; no database constraint or DDL"
                  : item.tool === Tool.ForeignKey
                    ? "Foreign key — connect columns with an enforced database constraint included in DDL"
                    : item.tool === Tool.View
                      ? "View — a saved database query"
                      : item.tool === Tool.MaterializedView
                        ? "Materialized view — stored query results"
                        : item.tool === Tool.Function
                          ? "Function — a callable routine that returns a value"
                          : item.tool === Tool.Procedure
                            ? "Procedure — a callable sequence of database operations"
                            : isFreehandTool(item.tool)
                              ? `${item.label} — ${item.tool === Tool.FreehandEraser ? "drag across strokes to erase (E)" : `drag on the canvas (${item.tool === Tool.Freehand ? "P" : item.tool === Tool.FreehandMarker ? "M" : "K"})`}`
                              : isConnectorTool(item.tool)
                                ? `${item.label} — drag from one shape to another`
                                : item.tool === Tool.Port
                                  ? "Port — click a component boundary"
                                  : `${item.label} — select, then click the canvas`
            }
            on:pointerdown={(event) => {
              if (
                item.action ||
                event.button !== 0 ||
                props.workspace === "cad3d" ||
                !creationFor(item.tool) ||
                readOnly()
              )
                return;
              event.preventDefault();
              suppressClick = false;
              drag = {
                id: event.pointerId,
                tool: item.tool,
                x: event.clientX,
                y: event.clientY,
                moved: false,
                target: event.currentTarget,
                page: props.editor.currentPageId,
                documentRevision: props.editor.documentOpenRevision,
              };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onLostPointerCapture={(event) => {
              if (drag?.id === event.pointerId) cancelDrag();
            }}
            onDragStart={(event) => event.preventDefault()}
            disabled={
              item.action ? readOnly() : !canUseTool(item.tool, readOnly())
            }
            onClick={() => {
              if (suppressClick) {
                suppressClick = false;
                return;
              }
              if (item.action === "add-page-frame") {
                runAction(getAction("addPageFrame"), props.context);
                return;
              }
              if (item.action === "ios-kit" && item.kitId) {
                insertPaletteKit(props.editor, item.kitId, centre());
                return;
              }
              if (item.action === "icon-picker") {
                setIconPicker(true);
                return;
              }
              if (canUseTool(item.tool, props.editor.readOnly))
                props.onToolChange(item.tool);
            }}
          >
            {"toolbarIcon" in item ? (
              <ToolbarIcon name={item.toolbarIcon} class="" />
            ) : (
              <svg viewBox="0 0 32 32" aria-hidden="true">
                <path d={PALETTE_ICONS[item.icon]} />
              </svg>
            )}
            <span>{item.label}</span>
          </button>
        )}
      </For>
    </div>
  );
  const action = (id: ActionId, label: string) => (
    <button
      type="button"
      class="nodetto-palette-action"
      title={actionTitle(getAction(id))}
      disabled={!enabled(id)}
      onClick={() => runAction(getAction(id), props.context)}
    >
      {label}
    </button>
  );
  const cadViewButton = (id: "zoomIn" | "zoomOut" | "fit", label: string) => (
    <button
      type="button"
      class="nodetto-palette-action"
      aria-label={label}
      disabled={
        !props.cadViewControls ||
        (id === "fit" && !props.cadViewControls.canFit())
      }
      onClick={() => props.cadViewControls?.[id]()}
    >
      <Icon name={id} />
      {label}
    </button>
  );
  return (
    <section
      class="nodetto-shape-palette"
      aria-label="Shape palette"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          props.onToolChange(Tool.Select);
        }
      }}
    >
      <Show when={!readOnly() && preview()}>
        {(model) => (
          <Portal>
            <div
              class="nodetto-palette-drag-preview"
              aria-hidden="true"
              style={{
                width: `${model().box.width}px`,
                height: `${model().box.height}px`,
                transform: `translate3d(${model().client.x - (model().box.width * signals.camera().z) / 2}px, ${model().client.y - (model().box.height * signals.camera().z) / 2}px, 0) scale(${signals.camera().z})`,
              }}
            >
              <ShapeView
                element={model().element}
                box={model().box}
                selected={false}
              />
            </div>
          </Portal>
        )}
      </Show>
      <Show when={props.workspace === "cad3d"}>
        <div class="nodetto-cad-tools" role="group" aria-label="CAD tools">
          <button
            type="button"
            class="nodetto-palette-action"
            aria-label="Select"
            aria-pressed={props.tool === Tool.Select}
            onClick={() => props.onToolChange(Tool.Select)}
          >
            <ToolbarIcon name="cadSelect" class="" />
            Select
          </button>
          <button
            type="button"
            class="nodetto-palette-action"
            aria-label="Measure"
            aria-pressed={props.tool === Tool.CadMeasure}
            onClick={() => props.onToolChange(Tool.CadMeasure)}
          >
            <ToolbarIcon name="cadMeasure" class="" />
            Measure
          </button>
          {cadViewButton("zoomIn", "Zoom in")}
          {cadViewButton("zoomOut", "Zoom out")}
          {cadViewButton("fit", "Fit model")}
        </div>
      </Show>
      <input
        type="search"
        class="nodetto-palette-search"
        placeholder="Search shapes"
        aria-label="Search shapes"
        title={
          props.workspace === "cad3d"
            ? "Search CAD tools by name or ID"
            : "Search every shape by name, shape ID or category, such as actor or uml"
        }
        value={query()}
        onInput={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && query()) {
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
          }
        }}
      />
      <Show
        when={query().trim()}
        fallback={
          <For each={shapePaletteGroups(props.workspace)}>
            {(group, index) => (
              <details class="nodetto-palette-section" open={index() === 0}>
                <summary>{group.label}</summary>
                {tiles(group.items)}
              </details>
            )}
          </For>
        }
      >
        <Show
          when={results().length}
          fallback={
            <p class="nodetto-palette-empty" role="status">
              No shapes match.
            </p>
          }
        >
          <section class="nodetto-palette-results" aria-label="Matching shapes">
            {tiles(results())}
          </section>
        </Show>
      </Show>
      <Show when={iconPicker()}>
        <IconPicker
          onClose={() => setIconPicker(false)}
          onPick={(name) => {
            insertPaletteIcon(props.editor, name, centre());
            setIconPicker(false);
          }}
        />
      </Show>
      <Show when={props.workspace === "cad3d" && props.onImportStl}>
        <div class="nodetto-palette-actions">
          <button
            type="button"
            class="nodetto-palette-action"
            disabled={readOnly()}
            onClick={() => props.onImportStl?.()}
          >
            Import STL...
          </button>
        </div>
      </Show>
      <Show when={props.workspace !== "cad3d"}>
        <div class="nodetto-palette-actions" role="group" aria-label="Grouping">
          {action("frameSelection", "Frame selection")}
          {action("group", "Group")}
          {action("ungroup", "Ungroup")}
        </div>
      </Show>
    </section>
  );
}
