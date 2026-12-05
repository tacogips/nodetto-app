import { paletteDropInsideCanvas } from "./palette-drag.ts";
// The canvas: one CSS-transformed viewport holding four layers.
//
//   0. on pages with connectors, a DOM layer for frames, which are surfaces
//      the connectors must stay visible on (see core backdrops.ts)
//   1. an SVG layer for connectors (drawn under everything else, like ink)
//   2. a DOM layer for box shapes
//   3. an SVG overlay for selection outlines, handles and snap guides
//   4. a DOM slot for whatever the shell mounts in page space (the inline
//      text editor); its children take pointer events
//
// The single transform on the viewport is the camera equation
// `screen = (page + camera) * zoom` spelled as `scale(z) translate(x, y)`,
// which is why child coordinates are page coordinates everywhere below.
//
// Layers 1 and 2 do not take pointer events: picking goes through the core's
// hit test so that the transparent corner of an ellipse misses it. Only the
// handles and the slot layer opt back in.
//
// The layer contents live under ./canvas/: shape, group and connector
// rendering (visual-units), the handle targets the overlay derives from the
// selection (overlay-targets), the overlay components themselves, image
// file drops, and the editor-wide navigation keys.

import type { Box, CadEngine, Editor, Vec, ViewportSize } from "@nodetto/core";
import {
  connectorBackdropIds,
  containerPaintOrder,
  groupOf,
  tableSheetLayout,
} from "@nodetto/core";
import type { Element, ElementId, PageId } from "@nodetto/ir";
import {
  CANVAS_DARK_CLASS,
  canvasModeFor,
  type CanvasBackgroundSetting,
} from "./canvas/canvas-background.ts";
import {
  batch,
  createMemo,
  createEffect,
  untrack,
  createSelector,
  createSignal,
  For,
  type JSX,
  lazy,
  onCleanup,
  onMount,
  Show,
  Suspense,
} from "solid-js";
import { isServer } from "solid-js/web";
import { createTableSheetSelection } from "./table-sheet/selection.ts";
import { resetColumnWidth, tableSheetRegionAt } from "./table-sheet/resize.ts";
import { TableSheetCellEditor } from "./table-sheet/CellEditor.tsx";
import { TableSheetSelectionOverlay } from "./table-sheet/SelectionOverlay.tsx";
import { createEditorSignals } from "./adapter.ts";
import type { CadViewportProps } from "./cad/CadViewport.tsx";
import { CadViewport } from "./cad-ui.tsx";
import type { Camera3d } from "./cad/camera3d.ts";
import { FreehandInput } from "./FreehandInput.tsx";
import { installRasterMaskSampler } from "./raster-mask-sampler.ts";
import {
  createInteraction,
  type EditRegion,
  SLOT_LAYER_CLASS,
  type SnapSettings,
} from "./interaction.ts";
import { prototypeViewState, isPrototypeEdge } from "./shortcuts.ts";
import { insideSlot, isEditableTarget } from "./interaction/events.ts";
import { PrototypeViewLayer } from "./PrototypeViewLayer.tsx";
import { FlowsPanel } from "./FlowsPanel.tsx";
import { ConnectorMarkers } from "./shapes/ConnectorView.tsx";
import { BreadboardOverlay } from "./BreadboardOverlay.tsx";
import { PcbOverlay } from "./PcbOverlay.tsx";
import { PcbLayersPanel } from "./PcbLayersPanel.tsx";
import { pcbHiddenLayers } from "./pcb-state.ts";
import type { ToolKind } from "./tools.ts";
import { ConnectorEditHandles } from "./canvas/ConnectorEditHandles.tsx";
import { EditHandles } from "./canvas/EditHandles.tsx";
import { GRID_SPACING, isConnector } from "./canvas/geometry.ts";
import { createImageDrop, ImageDropStatus } from "./canvas/image-drop.tsx";
import { listenForNavigationKeys } from "./canvas/navigation-keys.ts";
import { createCulling } from "./canvas/culling.ts";
import {
  computeErdRelationFocus,
  isErdFocusPage,
} from "./canvas/erd-relation-focus.ts";
import { createOverlayTargets } from "./canvas/overlay-targets.ts";
import { SlideAreaOverlay } from "./canvas/SlideAreaOverlay.tsx";
import { SelectionOutlines } from "./canvas/SelectionOutlines.tsx";
import { TransformHandles } from "./canvas/TransformHandles.tsx";
import { createVisualUnitRenderer } from "./canvas/visual-units.tsx";

const CanvasRulers = lazy(() => import("./CanvasRulers.tsx"));

/** Row text is 12px: under a quarter zoom it renders below three pixels. */
const LOW_DETAIL_ZOOM = 0.25;

export interface NodettoCanvasProps {
  readonly editor: Editor;
  readonly cadEngine?: CadEngine;
  readonly onCadCameraChange?: (pageId: PageId, camera: Camera3d) => void;
  readonly createCadRenderer?: CadViewportProps["createRenderer"];
  readonly onCadImportPicker?: CadViewportProps["onImportPicker"];
  readonly onCadViewControls?: CadViewportProps["onViewControls"];
  readonly tool: ToolKind;
  readonly onToolChange?: (tool: ToolKind) => void;
  readonly shapeDrop?: { readonly tool: ToolKind; readonly client: Vec };
  /** Fires as the marquee rectangle changes; `null` when the drag ends. */
  readonly onMarquee?: (rect: Box | null) => void;
  /** Review tool callback; point is already transformed into page space. */
  readonly onCommentPlace?: (point: Vec) => void;
  /** Snapping switches for drags (design 6). */
  readonly snap: SnapSettings;
  /** False hides the dotted background. */
  readonly showGrid: boolean;
  /** Omitted means automatic visibility based on slide size. */
  readonly showSlideArea?: boolean;
  readonly showRulers?: boolean;
  /** When true on ERD pages, hovering a table or relation dims unrelated elements. */
  readonly erdRelationFocus?: boolean;
  /** Resolved light/dark canvas per page kind; omitted keeps every page light. */
  readonly canvasBackground?: CanvasBackgroundSetting;
  /** Double-click, Enter/F2, or a freshly placed text element. */
  readonly onEditRequest?: (id: ElementId, region: EditRegion) => void;
  /** Right-click or Shift+F10; `hit` is the group-resolved element. */
  readonly onContextMenu?: (
    at: { readonly screen: Vec; readonly page: Vec },
    hit: ElementId | null,
  ) => void;
  /** Reported on mount and whenever the canvas element changes size. */
  readonly onViewportResize?: (size: ViewportSize) => void;
  /** Rendered in page space above the overlay; receives pointer events. */
  readonly children?: JSX.Element;
}

export function NodettoCanvas(props: NodettoCanvasProps): JSX.Element {
  const activeCadPage = () => {
    const { currentPageId, store, documentOpenRevision } = props.editor;
    return store.getPage(currentPageId)?.kind === "cad3d"
      ? { id: currentPageId, documentOpenRevision }
      : undefined;
  };
  const [cadPage, setCadPage] = createSignal(activeCadPage(), {
    equals: (before, after) =>
      before?.id === after?.id &&
      before?.documentOpenRevision === after?.documentOpenRevision,
  });
  const cameras = new Map<PageId, Camera3d>();
  let openRevision = props.editor.documentOpenRevision;
  onCleanup(
    props.editor.subscribe(() => {
      if (openRevision !== props.editor.documentOpenRevision) {
        openRevision = props.editor.documentOpenRevision;
        cameras.clear();
      }
      setCadPage(activeCadPage());
    }),
  );

  // The app retains the last palette drop. Switching back to 2D must not
  // place it a second time, or place one that arrived while on a CAD page.
  let lastDrop: NodettoCanvasProps["shapeDrop"];
  const takeDrop = () => {
    const drop = props.shapeDrop;
    if (drop === lastDrop) return undefined;
    lastDrop = drop;
    return drop;
  };
  createEffect(() => {
    if (cadPage()) takeDrop();
  });

  return (
    <Show
      when={cadPage()}
      keyed
      fallback={<DiagramCanvas {...props} takeDrop={takeDrop} />}
    >
      {({ id }) => (
        <CadViewport
          editor={props.editor}
          engine={props.cadEngine}
          pageId={id}
          canvasMode={canvasModeFor("cad3d", props.canvasBackground)}
          showGrid={props.showGrid}
          tool={props.tool}
          onToolChange={props.onToolChange}
          onImportPicker={props.onCadImportPicker}
          onViewControls={props.onCadViewControls}
          createRenderer={props.createCadRenderer}
          initialCamera={cameras.get(id)}
          onCameraChange={(camera) => {
            cameras.set(id, camera);
            props.onCadCameraChange?.(id, camera);
          }}
          onViewportResize={props.onViewportResize}
        />
      )}
    </Show>
  );
}

function DiagramCanvas(
  props: NodettoCanvasProps & {
    takeDrop: () => NodettoCanvasProps["shapeDrop"];
  },
): JSX.Element {
  const signals = createEditorSignals(props.editor);
  const prototype = prototypeViewState(props.editor);
  const [probeRevision, setProbeRevision] = createSignal(0);
  onCleanup(
    props.editor.onBreadboardProbeChange(() =>
      setProbeRevision((value) => value + 1),
    ),
  );
  const readOnly = () => {
    signals.rev();
    return props.editor.readOnly;
  };
  let container: HTMLDivElement | undefined;
  const [viewport, setViewport] = createSignal<ViewportSize>({
    width: 0,
    height: 0,
  });
  // A server render never measures; it draws the whole page.
  const [measured, setMeasured] = createSignal(isServer);
  const tableSheetSelection = createTableSheetSelection();
  createEffect(() => {
    signals.rev();
    signals.selection();
    tableSheetSelection.reconcile(props.editor);
  });
  const imageDrop = createImageDrop(props, () => container);

  const interaction = createInteraction(props.editor, {
    tool: () => props.tool,
    setTool: (tool) => props.onToolChange?.(tool),
    container: () => container,
    scheduleDragFrame: (callback) => {
      const frame = requestAnimationFrame(() => batch(callback));
      return () => cancelAnimationFrame(frame);
    },
    onMarquee: (rect) => props.onMarquee?.(rect),
    onCommentPlace: (point) => props.onCommentPlace?.(point),
    snap: () => props.snap,
    viewport,
    tableSheetSelection,
    onTableSheetDoubleClick: (id, point) => {
      const element = props.editor.store.get(id);
      if (element?.type !== "table.sheet") return false;
      const region = tableSheetRegionAt(
        tableSheetLayout(element),
        point,
        props.editor.camera.get().z,
      );
      if (region?.kind === "column-border")
        resetColumnWidth(props.editor, id, region.columnId);
      else if (region?.kind === "cell") {
        props.editor.selection.set([id]);
        tableSheetSelection.activate(id, region);
        tableSheetSelection.startEditing();
      }
      return true;
    },
    onEditRequest: (id, region) => props.onEditRequest?.(id, region),
    onContextMenu: (at, hit) => props.onContextMenu?.(at, hit),
  });

  createEffect(() => {
    const drop = props.takeDrop();
    const bounds = container?.getBoundingClientRect();
    if (!drop || !bounds || !container) return;
    const hit = document.elementFromPoint(drop.client.x, drop.client.y);
    const uncovered =
      hit?.closest(".nodetto-canvas") === container &&
      !hit?.closest(`.${SLOT_LAYER_CLASS}`);
    if (!paletteDropInsideCanvas(bounds, drop.client, uncovered)) return;
    untrack(() =>
      interaction.placeTool(
        drop.tool,
        props.editor.camera.screenToPage({
          x: drop.client.x - bounds.left,
          y: drop.client.y - bounds.top,
        }),
      ),
    );
    container?.focus();
  });

  onMount(() => {
    onCleanup(installRasterMaskSampler(props.editor));
    const element = container;
    if (!element) {
      setMeasured(true);
      return;
    }
    element.focus();
    onCleanup(listenForNavigationKeys(element, interaction));
    const report = (): void => {
      const rect = element.getBoundingClientRect();
      const size = { width: rect.width, height: rect.height };
      batch(() => {
        setViewport(size);
        setMeasured(true);
      });
      props.onViewportResize?.(size);
    };
    report();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(report);
      observer.observe(element);
      onCleanup(() => observer.disconnect());
    }
  });
  // A nudge batch still waiting on its timer must not outlive the canvas.
  onCleanup(() => interaction.dispose());

  const cameraZoom = signals.zoom;
  const isBreadboardPage = createMemo(() => {
    signals.rev();
    return (
      props.editor.store.getPage(props.editor.currentPageId)?.kind ===
      "breadboard"
    );
  });
  const isPcbPage = createMemo(() => {
    signals.rev();
    return (
      props.editor.store.getPage(props.editor.currentPageId)?.kind === "pcb"
    );
  });
  const canvasMode = createMemo(() => {
    signals.rev();
    return canvasModeFor(
      props.editor.store.getPage(props.editor.currentPageId)?.kind,
      props.canvasBackground,
    );
  });
  const context = createMemo(() => {
    signals.rev();
    return props.editor.createShapeContext(cameraZoom());
  });

  const elements = createMemo<readonly Element[]>(() => {
    signals.rev();
    return props.editor.store
      .getPageElements(props.editor.currentPageId)
      .filter(
        (element) =>
          !context().isHidden?.(element.id) &&
          !context().isMaskSource?.(element.id),
      );
  });

  // Frames painted beneath the connector layer (see core backdrops.ts).
  const backdropIds = createMemo(() =>
    connectorBackdropIds(
      elements(),
      (id) => groupOf(props.editor.store, id) !== null,
    ),
  );

  const paintElements = createMemo(() =>
    containerPaintOrder(elements(), context(), backdropIds()),
  );

  const connectors = createMemo(() =>
    paintElements().filter(
      (element) =>
        isConnector(element) &&
        !isPrototypeEdge(element) &&
        !groupOf(props.editor.store, element.id),
    ),
  );

  const backdropRoots = createMemo(() =>
    paintElements().filter((element) => backdropIds().has(element.id)),
  );

  const visualRoots = createMemo(() =>
    paintElements().filter(
      (element) =>
        !isConnector(element) &&
        !groupOf(props.editor.store, element.id) &&
        !backdropIds().has(element.id),
    ),
  );

  // Only what can paint in or near the view is mounted (see culling.ts).
  const culling = createCulling({
    editor: () => props.editor,
    camera: signals.camera,
    viewport,
    scene: signals.scene,
    measured,
  });
  /** The ids of `list` to mount; the same array while they do not change. */
  const mounted = (list: () => readonly Element[]) =>
    createMemo<readonly ElementId[]>((previous) => {
      const drawing = context();
      const next: ElementId[] = [];
      for (const element of list())
        if (culling.mounts(element, drawing)) next.push(element.id);
      return previous.length === next.length &&
        next.every((id, index) => id === previous[index])
        ? previous
        : next;
    }, []);
  const backdropRootIds = mounted(backdropRoots);
  const connectorIds = mounted(connectors);
  const visualRootIds = mounted(visualRoots);
  createEffect(() => {
    const all = elements();
    culling.retain(all.length, (id) => props.editor.store.has(id));
  });
  // Below this zoom a table's rows are a few unreadable pixels each; its
  // header and outline are drawn alone.
  const lowDetail = createMemo(() => cameraZoom() < LOW_DETAIL_ZOOM);

  const isSelected = createSelector(signals.selection, (id: ElementId, ids) =>
    ids.has(id),
  );

  const zoom = cameraZoom;
  const targets = createOverlayTargets({
    props,
    signals,
    readOnly,
    context,
    zoom,
    interaction,
  });
  const [erdHoveredId, setErdHoveredId] = createSignal<ElementId | null>(null);
  const erdFocusAvailable = createMemo(() => {
    signals.rev();
    const pageKind = props.editor.store.getPage(
      props.editor.currentPageId,
    )?.kind;
    return isErdFocusPage(pageKind, elements());
  });
  createEffect(() => {
    signals.rev();
    if (!props.erdRelationFocus || !erdFocusAvailable()) {
      setErdHoveredId(null);
    }
  });
  const erdRelationFocus = createMemo(() => {
    if (!props.erdRelationFocus || !erdFocusAvailable()) return null;
    return computeErdRelationFocus(elements(), erdHoveredId());
  });
  const updateErdHover = (event: PointerEvent): void => {
    if (
      !props.erdRelationFocus ||
      !erdFocusAvailable() ||
      !container ||
      interaction.panning() ||
      interaction.marquee() !== null ||
      interaction.pending() !== null
    ) {
      if (erdHoveredId() !== null) setErdHoveredId(null);
      return;
    }
    const rect = container.getBoundingClientRect();
    const pagePoint = props.editor.camera.screenToPage({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    });
    const hit = props.editor.hitTest(pagePoint, context());
    setErdHoveredId(hit);
  };

  const { renderStableVisualUnit, renderConnector } = createVisualUnitRenderer({
    props,
    rev: signals.rev,
    context,
    isSelected,
    scene: signals.scene,
    lowDetail,
    erdRelationFocus,
  });

  return (
    <div
      ref={container}
      class="nodetto-canvas"
      classList={{
        [`nodetto-tool-${props.tool.replace(":", "-")}`]: true,
        [CANVAS_DARK_CLASS]: canvasMode() === "dark",
        "nodetto-grid-hidden": !props.showGrid,
        "nodetto-space-pan": interaction.temporaryHand(),
        "nodetto-panning": interaction.panning(),
        "nodetto-connecting": interaction.pending() !== null,
        "nodetto-image-drop-active": imageDrop.active(),
        "nodetto-erd-relation-focus-active": erdRelationFocus() !== null,
      }}
      tabindex="0"
      style={{
        "background-size": `${(props.snap.gridSize ?? GRID_SPACING) * signals.camera().z}px ${
          (props.snap.gridSize ?? GRID_SPACING) * signals.camera().z
        }px`,
        "background-position": `${signals.camera().x * signals.camera().z}px ${
          signals.camera().y * signals.camera().z
        }px`,
      }}
      onPointerDown={interaction.onPointerDown}
      onPointerMove={(event) => {
        interaction.onPointerMove(event);
        updateErdHover(event);
      }}
      onPointerLeave={() => setErdHoveredId(null)}
      onPointerUp={interaction.onPointerUp}
      onPointerCancel={interaction.onPointerCancel}
      onWheel={interaction.onWheel}
      onKeyDown={(event) => {
        if (
          !event.defaultPrevented &&
          !event.isComposing &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !prototype.presenting() &&
          !isEditableTarget(event.target) &&
          !insideSlot(event.target) &&
          (event.key === "PageDown" || event.key === "PageUp")
        ) {
          if (
            props.editor.goToPageFrame(
              event.key === "PageDown" ? "next" : "previous",
              viewport(),
            )
          )
            event.preventDefault();
          return;
        }
        interaction.onKeyDown(event);
      }}
      onKeyUp={interaction.onKeyUp}
      onDblClick={interaction.onDoubleClick}
      onContextMenu={interaction.onContextMenu}
      onBlur={() => {
        setErdHoveredId(null);
        interaction.onBlur();
      }}
      onDragEnter={(event) => imageDrop.onDragEnter(event)}
      onDragOver={(event) => imageDrop.onDragOver(event)}
      onDragLeave={(event) => imageDrop.onDragLeave(event)}
      onDrop={(event) => imageDrop.onDrop(event)}
    >
      <div
        class="nodetto-viewport"
        style={{
          transform: `scale(${signals.camera().z}) translate(${
            signals.camera().x
          }px, ${signals.camera().y}px)`,
        }}
      >
        <Show when={backdropRoots().length > 0}>
          <div class="nodetto-layer nodetto-shape-layer nodetto-backdrop-layer">
            <For each={backdropRootIds()}>
              {(id) => renderStableVisualUnit(id)}
            </For>
          </div>
        </Show>

        <svg class="nodetto-layer nodetto-connector-layer">
          <title>Connectors</title>
          <ConnectorMarkers />
          <For each={connectorIds()}>{(id) => renderConnector(id)}</For>
          <Show when={interaction.pending()}>
            {(pending) => (
              <line
                class="nodetto-pending-connection"
                x1={pending().from.x}
                y1={pending().from.y}
                x2={pending().to.x}
                y2={pending().to.y}
              />
            )}
          </Show>
        </svg>

        <div class="nodetto-layer nodetto-shape-layer">
          <For each={visualRootIds()}>{(id) => renderStableVisualUnit(id)}</For>
        </div>

        <svg class="nodetto-layer nodetto-overlay-layer">
          <title>Selection</title>
          <SlideAreaOverlay
            editor={props.editor}
            revision={signals.rev}
            zoom={cameraZoom}
            show={() => props.showSlideArea}
          />
          <Show when={isBreadboardPage()}>
            <BreadboardOverlay
              editor={props.editor}
              revision={signals.rev}
              selection={signals.selection}
              hover={interaction.breadboardHover}
              probeRevision={probeRevision}
              wireDraft={interaction.wireDraft}
              startWirePoint={interaction.startBreadboardWirePoint}
            />
          </Show>
          <Show when={isPcbPage()}>
            <PcbOverlay
              editor={props.editor}
              revision={signals.rev}
              highlightedNet={interaction.pcbHover}
              hidden={() => pcbHiddenLayers(props.editor.currentPageId)}
              draft={interaction.pcbDraft}
            />
          </Show>
          <Show when={prototype.view()}>
            <PrototypeViewLayer
              editor={props.editor}
              revision={signals.rev}
              onSelect={(id) => props.editor.selection.set([id])}
            />
          </Show>
          <SelectionOutlines
            marquee={interaction.marquee}
            selectionBoxes={targets.selectionBoxes}
            hoverBox={targets.hoverBox}
            guides={interaction.guides}
            selectionResizeTarget={targets.selectionResizeTarget}
          />
          <TransformHandles
            resizeTarget={targets.resizeTarget}
            selectionResizeTarget={targets.selectionResizeTarget}
            rotateTarget={targets.rotateTarget}
            zoom={zoom}
            interaction={interaction}
          />
          <ConnectorEditHandles
            editor={props.editor}
            connectionTargets={targets.connectionTargets}
            connectorHandles={targets.connectorHandles}
            zoom={zoom}
            interaction={interaction}
          />
          <EditHandles
            editor={props.editor}
            tool={props.tool}
            single={targets.single}
            cropTarget={targets.cropTarget}
            gradientTarget={targets.gradientTarget}
            zoom={zoom}
            container={() => container}
          />
        </svg>

        <div class={`nodetto-layer ${SLOT_LAYER_CLASS}`}>
          <TableSheetSelectionOverlay
            editor={props.editor}
            selection={tableSheetSelection}
          />
          <Show when={tableSheetSelection.state()?.editing}>
            <TableSheetCellEditor
              editor={props.editor}
              selection={tableSheetSelection}
              onDone={() => container?.focus()}
            />
          </Show>
          {props.children}
        </div>
      </div>
      <Show when={prototype.view()}>
        <FlowsPanel
          editor={props.editor}
          revision={signals.rev()}
          viewport={viewport}
          onPresent={(flow) => {
            prototype.setFlow(flow);
            prototype.setPresenting(true);
          }}
        />
      </Show>
      <Show when={isPcbPage()}>
        <PcbLayersPanel editor={props.editor} revision={signals.rev} />
      </Show>
      <Show when={!readOnly() && props.tool === "draw.freehand"}>
        <FreehandInput editor={props.editor} />
      </Show>
      <Show when={props.showRulers !== false}>
        <Suspense>
          <CanvasRulers
            editor={props.editor}
            viewport={viewport()}
            container={() => container}
          />
        </Suspense>
      </Show>
      <ImageDropStatus drop={imageDrop} />
    </div>
  );
}
