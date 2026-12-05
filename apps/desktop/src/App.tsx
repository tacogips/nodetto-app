// App shell: file controls, cloud controls, the toolbar, page tabs, the
// canvas with its floating chrome, and the Inspector column.
//
// The tool lives here rather than inside either component because both read
// it and both write it — the canvas resets to "select" after placing a
// shape, so the toolbar's highlight has to follow. The same goes for the
// snapping switches, grid visibility, the viewport size, the inline editing
// target and the context menu: each is read by one component and written by
// another, so the shell owns the signal and hands it both ways.
//
// The shell holds no document state of its own: it mirrors each session's
// state into a signal and calls back in. What it does own is the *mode* —
// one editor can be showing a local file or a cloud room, never both — and
// everything that has two implementations (undo, the title, which controls
// are live) is routed through that discriminator rather than guessed at.
//
// The pieces it composes live in `shell/`: the side panes and their layout,
// the file and status chrome, export handlers, file commands, window input
// and cloud presence.

import {
  canUseTool,
  createDesignTemplate,
  createReviewComment,
  slideList,
  startIndex,
  orderedTopLevelFrames,
  type DesignTemplateId,
  type EditableField,
  type Editor,
  type NewReviewMessage,
  type Vec,
} from "@nodetto/core";
import type { ElementId, PageId } from "@nodetto/ir";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ExportDialog,
  type Camera3d,
  type CadViewControls,
  CopyShapesDialog,
  effectiveShowSlideArea,
  isErdFocusPage,
  Icon,
  type ActionContext,
  ContextMenu,
  BpmnProblemsPanel,
  AppDesignProblemsPanel,
  CompareDialog,
  BreadboardProblemsPanel,
  createEditorSignals,
  NodettoCanvas,
  getAction,
  HelpHint,
  Inspector,
  Layers,
  PageList,
  PageTabs,
  PresentationView,
  ReviewCommentPins,
  runAction,
  SelectionToolbar,
  ShapePalette,
  type SnapSettings,
  TextEditor,
  SnippetTextEditor,
  Toolbar,
  workspaceById,
  readWorkspacePreference,
  writeWorkspacePreference,
  type WorkspaceId,
  type ToolKind,
  ZoomControls,
} from "@nodetto/ui-solid";
import {
  createMemo,
  createEffect,
  createSignal,
  type JSX,
  onCleanup,
  untrack,
  onMount,
  Show,
} from "solid-js";
import { getCadEngine } from "./cad/engine.ts";
import { CloudPanel } from "./cloud/CloudPanel.tsx";
import { PresenceOverlay } from "./cloud/PresenceOverlay.tsx";
import type { CloudSession, CloudSessionState } from "./cloud/session.ts";
import { bindCloudFileOwnership } from "./cloud/file-ownership.ts";
import { type CloudSettings, defaultCloudSettings } from "./cloud/settings.ts";
import type { ExportBackend } from "./file/backend.ts";
import { type LaunchBackend, watchOpenRequests } from "./file/launch.ts";
import { watchNativeFileMenu } from "./file/native-menu.ts";
import { loadSaveMode, storeSaveMode } from "./file/save-mode.ts";
import type { DocumentSession, SessionState } from "./file/session.ts";
import { SettingsDialog } from "./settings/SettingsDialog.tsx";
import {
  applyTheme,
  resolveCanvasMode,
  resolveTheme,
  SYSTEM_DARK_QUERY,
  watchSystemTheme,
} from "./settings/appearance.ts";
import type { CliInstaller } from "./settings/cli-install.ts";
import {
  loadEditorPreferences,
  storeEditorPreferences,
} from "./settings/preferences.ts";
import { createDocumentCommands } from "./shell/document-commands.ts";
import { DocumentBanners, DocumentStatus } from "./shell/DocumentStatus.tsx";
import { createExportHandlers } from "./shell/export-handlers.ts";
import { watchCompactFooter } from "./shell/footer-width.ts";
import { FileActions } from "./shell/FileActions.tsx";
import { createPaneLayout } from "./shell/pane-layout.ts";
import { createPresencePublisher } from "./shell/presence.ts";
import { PaneDivider, SidePane } from "./shell/SidePanes.tsx";
import {
  enterPresentationFullscreen,
  watchFullscreenExit,
  type PresentationFullscreenSession,
} from "./shell/presentation-fullscreen.ts";
import { watchWindowInput } from "./shell/window-input.ts";
import { followPageWorkspace, selectWorkspacePage } from "./shell/workspace.ts";
import { cadCreationAllowed, workspaceForPage } from "./page-workspace.ts";
import { TemplateDialog } from "./TemplateDialog.tsx";
import "./square-chrome.css";
import "./pane.css";

export { exportBaseName } from "./shell/export-handlers.ts";

/** How long the CAD kernel worker outlives the last visit to a CAD page. */
const CAD_ENGINE_IDLE_MS = 60_000;

export interface AppProps {
  readonly editor: Editor;
  readonly session: DocumentSession;
  /** Omitted by the local-only desktop client. */
  readonly cloud?: CloudSession;
  /** False outside Tauri: there is no filesystem to reach. */
  readonly filesAvailable: boolean;
  readonly readonlyMode?: boolean;
  /** Save dialog and writer for exports; falls back to a download. */
  readonly exportBackend: ExportBackend;
  /** Documents the OS asked to open; omitted by shells without a host OS. */
  readonly launchBackend?: LaunchBackend;
  /** Installs the bundled nodetto-cli from Settings; desktop only. */
  readonly cliInstaller?: CliInstaller;
  readonly cloudSettings?: CloudSettings;
  readonly onCloudSettingsChange?: (settings: CloudSettings) => void;
  /** Opaque account lifecycle signal for invalidating cloud list pages. */
  readonly cloudRefreshToken?: unknown;
  /** Hosted shells can add account controls without coupling to public cloud code. */
  readonly headerContent?: JSX.Element;
  /** Hosted shells can mount workspace navigation above the shared Layers pane. */
  readonly navigationContent?: JSX.Element;
}

/** Which document the editor is showing. File mode is the default. */
export type DocumentMode =
  | { readonly kind: "file" }
  | { readonly kind: "cloud" };

/** The inline text editor's target (design editor-ux 3.3). */
export interface EditingTarget {
  readonly id: ElementId;
  readonly field: EditableField;
}

/** Which element (and row) the Inspector should scroll to and highlight. */
export interface InspectorFocus {
  readonly id: ElementId;
  readonly row?: number;
}

export function App(props: AppProps): JSX.Element {
  const preferenceStorage = () => {
    try {
      return window.localStorage;
    } catch {
      return undefined;
    }
  };
  // Pages remember their own mode; the preference is the mode for pages
  // that never chose one.
  const [defaultWorkspace, setDefaultWorkspace] = createSignal<WorkspaceId>(
    workspaceForPage(undefined, readWorkspacePreference(preferenceStorage())),
  );
  const [workspace, setWorkspaceSignal] = createSignal<WorkspaceId>(
    defaultWorkspace(),
  );
  const simpleWorkspace = () => !workspaceById(workspace()).design;
  const setWorkspace = (id: WorkspaceId) => {
    if (id === workspace()) return;
    setActiveTool("select");
    setContextMenu(null);
    setWorkspaceSignal(id);
  };
  const changeWorkspace = (id: WorkspaceId) => {
    if (id === "cad3d" && !cadAllowed()) return;
    selectWorkspacePage(props.editor, id);
    setWorkspace(id);
  };
  const changeDefaultWorkspace = (id: WorkspaceId) => {
    setDefaultWorkspace(id);
    writeWorkspacePreference(preferenceStorage(), id);
  };
  const editorSignals = createEditorSignals(props.editor);
  const [tool, setTool] = createSignal<ToolKind>("select");
  // A narrow viewer footer folds the zoom controls into a menu button.
  const [compactFooter, setCompactFooter] = createSignal(false);
  let footerHost: HTMLDivElement | undefined;
  onMount(() => {
    if (footerHost) onCleanup(watchCompactFooter(footerHost, setCompactFooter));
  });
  const [pendingComment, setPendingComment] = createSignal<{
    readonly input: NewReviewMessage;
    readonly target: ElementId | undefined;
    readonly onPlaced: () => void;
  } | null>(null);
  props.session.setSaveMode(
    props.readonlyMode ? "manual" : loadSaveMode(preferenceStorage()),
  );
  const [file, setFile] = createSignal<SessionState>(props.session.state());
  const [cloud, setCloud] = createSignal<CloudSessionState | undefined>(
    props.cloud?.state(),
  );
  const [settings, setSettings] = createSignal<CloudSettings>(
    props.cloudSettings ?? defaultCloudSettings(),
  );
  const [cloudPanelExpanded, setCloudPanelExpanded] = createSignal(false);

  // Editor chrome state (design editor-ux 3.3, 3.5, 3.6, 4).
  const preferences = loadEditorPreferences(preferenceStorage());
  const cadCameras = new Map<PageId, Camera3d>();
  let cadCamerasRevision = props.editor.documentOpenRevision;
  onCleanup(
    props.editor.subscribe(() => {
      if (cadCamerasRevision === props.editor.documentOpenRevision) return;
      cadCamerasRevision = props.editor.documentOpenRevision;
      cadCameras.clear();
    }),
  );
  const [theme, setTheme] = createSignal(preferences.theme);
  const [canvasBackground, setCanvasBackground] = createSignal(
    preferences.canvasBackground,
  );
  const [pcbCanvasBackground, setPcbCanvasBackground] = createSignal(
    preferences.pcbCanvasBackground,
  );
  const media = window.matchMedia?.(SYSTEM_DARK_QUERY);
  const [systemDark, setSystemDark] = createSignal(media?.matches ?? false);
  if (media) onCleanup(watchSystemTheme(media, setSystemDark));
  const resolvedTheme = createMemo(() => resolveTheme(theme(), systemDark()));
  createEffect(() => applyTheme(document.documentElement, resolvedTheme()));
  createEffect(() => {
    const selectedTheme = theme();
    if (!isTauri()) return;
    void getCurrentWindow()
      .setTheme(selectedTheme === "system" ? null : selectedTheme)
      .then(() => {
        if (media) setSystemDark(media.matches);
      })
      .catch(() => {
        // CSS appearance remains applied when the host API rejects.
      });
  });
  props.session.setAutosaveDelayMs(preferences.autosaveDelayMs);
  const [autosaveDelayMs, setAutosaveDelayMs] = createSignal(
    preferences.autosaveDelayMs,
  );
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [snap, setSnap] = createSignal<SnapSettings>(preferences.snap);
  const effectiveSnap = (): SnapSettings => ({
    ...snap(),
    gridSize:
      snap().gridSize ??
      (workspace() === "app" || workspace() === "web" ? 8 : 24),
  });
  const changeEffectiveSnap = (next: SnapSettings) => {
    if (
      snap().gridSize === undefined &&
      next.gridSize === effectiveSnap().gridSize
    ) {
      const { gridSize: _gridSize, ...implicit } = next;
      setSnap(implicit);
    } else setSnap(next);
  };
  const [showGrid, setShowGrid] = createSignal(preferences.showGrid);
  const [showSlideArea, setShowSlideArea] = createSignal(
    preferences.showSlideArea,
  );
  const effectiveSlideArea = () => {
    editorSignals.rev();
    return effectiveShowSlideArea(
      showSlideArea(),
      props.editor.store.getMeta().slideSize,
    );
  };
  const [showRulers, setShowRulers] = createSignal(preferences.showRulers);
  const changeShowRulers = setShowRulers;
  const [erdRelationFocus, setErdRelationFocus] = createSignal(
    preferences.erdRelationFocus === true,
  );
  const [viewport, setViewport] = createSignal({ width: 0, height: 0 });
  const [editing, setEditing] = createSignal<EditingTarget | null>(null);
  const [contextMenu, setContextMenu] = createSignal<{
    readonly at: Vec;
  } | null>(null);
  const [inspectorFocus, setInspectorFocus] = createSignal<
    InspectorFocus | undefined
  >(undefined);
  const [shapeDrop, setShapeDrop] = createSignal<{
    tool: ToolKind;
    client: Vec;
  }>();
  const [commentRequest, setCommentRequest] = createSignal(0);
  const [compareArtboards, setCompareArtboards] = createSignal<
    readonly ElementId[] | null
  >(null);
  const [exportRequest, setExportRequest] = createSignal(0);
  const [exportError, setExportError] = createSignal<string | null>(null);
  const [canvasHost, setCanvasHost] = createSignal<HTMLDivElement>();
  const [pagesListOpen, setPagesListOpen] = createSignal(
    preferences.pagesListOpen,
  );
  const [layersOpen, setLayersOpen] = createSignal(preferences.layersOpen);
  const panes = createPaneLayout({
    leftPaneOpen: preferences.leftPaneOpen,
    rightPaneOpen: preferences.rightPaneOpen,
  });
  createEffect(() =>
    storeEditorPreferences(
      {
        showGrid: showGrid(),
        ...(showSlideArea() === undefined
          ? {}
          : { showSlideArea: showSlideArea() }),
        showRulers: showRulers(),
        erdRelationFocus: erdRelationFocus(),
        pagesListOpen: pagesListOpen(),
        layersOpen: layersOpen(),
        leftPaneOpen: panes.leftPaneOpen(),
        rightPaneOpen: panes.rightPaneOpen(),
        snap: snap(),
        autosaveDelayMs: autosaveDelayMs(),
        theme: theme(),
        canvasBackground: canvasBackground(),
        pcbCanvasBackground: pcbCanvasBackground(),
      },
      preferenceStorage(),
    ),
  );
  let inspectorHost: HTMLDivElement | undefined;
  let fileMenu: HTMLDetailsElement | undefined;
  let settingsButton: HTMLButtonElement | undefined;
  let cloudPanelHost: HTMLDivElement | undefined;
  let documentStatusHost: HTMLDivElement | undefined;
  const [cloudPanelTop, setCloudPanelTop] = createSignal(44);
  const dismissCloudPanel = (): void => {
    setCloudPanelExpanded(false);
    settingsButton?.focus();
  };

  const setActiveTool = (next: ToolKind): void => {
    if (!canUseTool(next, props.editor.readOnly)) return;
    if (next !== "comment") setPendingComment(null);
    setTool(next);
  };
  const beginCommentPlacement = (
    input: NewReviewMessage,
    onPlaced: () => void,
  ): void => {
    const [selected] = props.editor.selection.ids();
    setPendingComment({
      input,
      target: props.editor.selection.size === 1 ? selected : undefined,
      onPlaced,
    });
    setEditing(null);
    setContextMenu(null);
    setTool("comment");
  };
  const placeComment = (point: Vec): void => {
    const pending = pendingComment();
    if (!pending) return;
    const created = createReviewComment(
      props.editor,
      point,
      pending.input,
      pending.target,
    );
    if (created) pending.onPlaced();
  };

  onCleanup(props.session.subscribe(setFile));
  if (props.cloud) {
    onCleanup(bindCloudFileOwnership(props.cloud, props.session));
    onCleanup(props.cloud.subscribe(setCloud));
  }

  /**
   * Ownership is independent of transport status: reconnect permission probes
   * and fresh viewer snapshots must not reactivate local autosave.
   *
   * Not from the moment one is *requested*: `connecting` and `syncing` have
   * not touched the editor yet, and a connect that fails its authorization
   * probe must leave the user's open file exactly as it was.
   */
  const mode = (): DocumentMode =>
    cloud()?.ownsEditor ? { kind: "cloud" } : { kind: "file" };
  const isCloud = (): boolean => mode().kind === "cloud";
  const cadAllowed = (): boolean => cadCreationAllowed(isCloud());
  const isCadPage = (): boolean => {
    editorSignals.rev();
    return (
      props.editor.store.getPage(props.editor.currentPageId)?.kind === "cad3d"
    );
  };
  const cadPageActive = createMemo(isCadPage);
  let openCadImport: (() => void) | undefined;
  const [cadViewControls, setCadViewControls] = createSignal<CadViewControls>();
  const [cadEngine, setCadEngine] =
    createSignal<ReturnType<typeof getCadEngine>>();
  // Keep the kernel worker for a while after leaving a CAD page: going back
  // and forth between a board and its enclosure must not restart the worker
  // and rebuild the whole history each time.
  let cadEngineIdle: ReturnType<typeof setTimeout> | undefined;
  const releaseCadEngine = (): void => {
    clearTimeout(cadEngineIdle);
    cadEngineIdle = undefined;
    const engine = untrack(cadEngine);
    setCadEngine(undefined);
    engine?.dispose();
  };
  createEffect(() => {
    if (cadPageActive()) {
      clearTimeout(cadEngineIdle);
      cadEngineIdle = undefined;
      if (!untrack(cadEngine)) setCadEngine(getCadEngine());
    } else if (untrack(cadEngine) && cadEngineIdle === undefined) {
      cadEngineIdle = setTimeout(releaseCadEngine, CAD_ENGINE_IDLE_MS);
    }
  });
  onCleanup(releaseCadEngine);
  let wasViewer = false;
  createEffect(() => {
    const viewer = cloud()?.role === "viewer";
    if (viewer === wasViewer) return;
    wasViewer = viewer;
    if (!viewer) return;
    setActiveTool("select");
    setEditing(null);
    setContextMenu(null);
  });

  const updateSettings = (next: CloudSettings): void => {
    setSettings(next);
    props.onCloudSettingsChange?.(next);
  };

  // A link whose page is missing still opens its file; say so on the page it
  // landed on until the user moves to another page.
  const [pageNotice, setPageNotice] = createSignal<{
    readonly message: string;
    readonly pageId: string;
  } | null>(null);
  createEffect(() => {
    editorSignals.rev();
    if (pageNotice()?.pageId !== props.editor.currentPageId)
      setPageNotice(null);
  });
  const { mayDiscard, newDocument, open, reload, openRecent, openRequest } =
    createDocumentCommands(props, file, viewport, (message) =>
      setPageNotice(
        message === null
          ? null
          : { message, pageId: props.editor.currentPageId },
      ),
    );

  const [templatesOpen, setTemplatesOpen] = createSignal(false);
  const openTemplates = () => {
    if (!isCloud() && !isCadPage()) setTemplatesOpen(true);
  };
  const useTemplate = async (id: DesignTemplateId) => {
    if (isCloud() || isCadPage() || !mayDiscard()) return;
    const document = createDesignTemplate(id);
    if (await props.session.importDocument(document, document.title)) {
      changeWorkspace(id === "web-workspace" ? "web" : "app");
      setTemplatesOpen(false);
      const first = document.elements.find(
        (element) => element.type === "frame",
      );
      if (first) props.editor.selection.set([first.id]);
      props.editor.zoomToSelection(viewport());
    }
  };

  const isBpmnPage = (): boolean => {
    editorSignals.rev();
    return (
      props.editor.store.getPage(props.editor.currentPageId)?.kind === "bpmn"
    );
  };

  const isBreadboardPage = (): boolean => {
    editorSignals.rev();
    return (
      props.editor.store.getPage(props.editor.currentPageId)?.kind ===
      "breadboard"
    );
  };

  const isErdFocusAvailable = (): boolean => {
    editorSignals.rev();
    const pageId = props.editor.currentPageId;
    return isErdFocusPage(
      props.editor.store.getPage(pageId)?.kind,
      props.editor.store.getPageElements(pageId),
    );
  };

  followPageWorkspace(props, editorSignals.rev, defaultWorkspace, setWorkspace);

  onMount(() => {
    const launch = props.launchBackend;
    if (!launch) return;
    // A file opened from the OS must never be loaded into a cloud room's
    // document: hold it until the editor is back in file mode.
    const requests = watchOpenRequests(launch, openRequest, () => !isCloud());
    onCleanup(() => requests.stop());
    createEffect(() => {
      if (!isCloud()) requests.flush();
    });
  });

  // ------------------------------------------------------------ editing

  /** Start the inline editor on `id` when it has a text field. */
  const requestEdit = (id: ElementId): void => {
    if (props.editor.readOnly) return;
    const field = props.editor.editableField(id);
    if (field !== null) {
      setContextMenu(null);
      setEditing({ id, field });
    }
  };

  const focusInspector = (focus: InspectorFocus | undefined): void => {
    setInspectorFocus(focus);
    panes.restorePane("right");
    queueMicrotask(() => inspectorHost?.focus());
  };

  onCleanup(panes.releaseDrag);
  onMount(() => {
    const header = documentStatusHost;
    if (!header) return;
    const positionCloud = (): void => {
      setCloudPanelTop(header.getBoundingClientRect().bottom + 4);
    };
    const observer = new ResizeObserver(positionCloud);
    observer.observe(header);
    window.addEventListener("resize", positionCloud);
    positionCloud();
    onCleanup(() => {
      observer.disconnect();
      window.removeEventListener("resize", positionCloud);
    });
  });
  onMount(() => {
    const stop = panes.observeEditorBody();
    if (stop) onCleanup(stop);
  });

  // A focus hint is about one element; once that element leaves the
  // selection the Inspector is showing something else and the hint is stale.
  onCleanup(
    props.editor.selection.subscribe((ids) => {
      const focus = inspectorFocus();
      if (focus && !ids.has(focus.id)) {
        setInspectorFocus(undefined);
      }
    }),
  );

  // ------------------------------------------------------------- export

  /** Reveal format-specific settings before choosing a save destination. */
  const openExport = () => {
    setExportRequest((value) => value + 1);
  };
  const exportHandlers = createExportHandlers(props, setExportError, {
    createCadEngine: getCadEngine,
  });

  /** Everything the shared action table needs from the shell. */
  const actionContext = (): ActionContext => ({
    editor: props.editor,
    viewport: viewport(),
    requestEdit,
    requestComment: () => {
      setActiveTool("select");
      setEditing(null);
      setContextMenu(null);
      panes.restorePane("left");
      setCommentRequest((value) => value + 1);
    },
    exportSvg: openExport,
  });

  onMount(() => {
    const stop = watchNativeFileMenu({
      canEdit: () => props.filesAvailable && !isCloud() && !settingsOpen(),
      newDocument,
      newFromTemplate: openTemplates,
      open,
      save: () => {
        if (!props.readonlyMode) void props.session.save();
      },
      reload,
      saveAs: () => {
        if (!props.readonlyMode) void props.session.saveAs();
      },
      exportDocument: () => {
        if (settingsOpen()) return;
        runAction(getAction("exportSvg"), actionContext());
      },
    });
    onCleanup(stop);
  });

  const [copyShapesTarget, setCopyShapesTarget] = createSignal<PageId | null>(
    null,
  );
  const openCopyShapes = (target: PageId) => {
    if (fileMenu) fileMenu.open = false;
    setCloudPanelExpanded(false);
    setContextMenu(null);
    setCopyShapesTarget(target);
  };
  const copyShapesDisabled = () => {
    editorSignals.rev();
    return props.editor.readOnly || props.editor.store.listPages().length < 2;
  };
  const [presenting, setPresenting] = createSignal(false);
  const [presentFrom, setPresentFrom] = createSignal<PageId | null>(null);
  const presentDisabled = () => {
    editorSignals.rev();
    return slideList(props.editor.store.listPages()).length === 0;
  };
  let fullscreen: PresentationFullscreenSession | undefined;
  let removeFullscreenWatcher: (() => void) | undefined;
  let presentationGeneration = 0;
  const exitPresentation = (page: PageId) => {
    if (!presenting()) return;
    setPresenting(false);
    presentationGeneration++;
    removeFullscreenWatcher?.();
    removeFullscreenWatcher = undefined;
    const session = fullscreen;
    fullscreen = undefined;
    void session?.restore();
    props.editor.setCurrentPage(page);
  };
  const startPresentation = (from: "first" | "current") => {
    if (presenting()) return;
    const pages = props.editor.store.listPages();
    const page = from === "current" ? props.editor.currentPageId : null;
    if (
      startIndex(
        pages.map((p) => p.id),
        slideList(pages),
        page,
      ) === null
    )
      return;
    if (fileMenu) fileMenu.open = false;
    setCloudPanelExpanded(false);
    setContextMenu(null);
    setPresentFrom(page);
    setPresenting(true);
    const generation = ++presentationGeneration;
    void enterPresentationFullscreen().then((session) => {
      if (generation !== presentationGeneration || !presenting()) {
        void session.restore();
        return;
      }
      fullscreen = session;
      if (session.mode === "dom") {
        removeFullscreenWatcher = watchFullscreenExit(document, () => {
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
          if (presenting())
            window.dispatchEvent(
              new KeyboardEvent("keydown", { key: "Escape" }),
            );
        });
        if (!document.fullscreenElement) {
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
          if (presenting())
            window.dispatchEvent(
              new KeyboardEvent("keydown", { key: "Escape" }),
            );
        }
      }
    });
  };
  onCleanup(() => {
    presentationGeneration++;
    removeFullscreenWatcher?.();
    void fullscreen?.restore();
  });

  // ----------------------------------------------------------- keyboard

  onMount(() => {
    onCleanup(
      watchWindowInput(props, {
        settingsOpen,
        presenting,
        startPresentation,
        isCloud,
        exportDocument: () =>
          runAction(getAction("exportSvg"), actionContext()),
        save: () => {
          if (!props.readonlyMode) void props.session.save();
        },
        cloudPanelExpanded,
        collapseCloudPanel: () => setCloudPanelExpanded(false),
        cloudPanelHost: () => cloudPanelHost,
        settingsButton: () => settingsButton,
        fileMenu: () => fileMenu,
      }),
    );
  });

  // ----------------------------------------------------------- presence

  const presence = createPresencePublisher(props, isCloud, canvasHost);

  return (
    <div
      class="app-shell"
      data-nodetto-editor=""
      classList={{ "app-cloud-mode": isCloud() }}
    >
      <Show when={templatesOpen()}>
        <TemplateDialog
          onChoose={(id) => void useTemplate(id)}
          onClose={() => setTemplatesOpen(false)}
        />
      </Show>
      <Show when={compareArtboards()}>
        {(ids) => (
          <CompareDialog
            editor={props.editor}
            artboardIds={ids()}
            save={
              props.exportBackend.available
                ? exportHandlers.saveArtwork
                : undefined
            }
            onClose={() => setCompareArtboards(null)}
          />
        )}
      </Show>
      <Show when={exportRequest() > 0}>
        <ExportDialog
          editor={props.editor}
          saveArtwork={
            props.exportBackend.available
              ? exportHandlers.saveArtwork
              : undefined
          }
          saveHtmlBundle={
            props.exportBackend.available
              ? exportHandlers.saveArtwork
              : undefined
          }
          onCompare={() => {
            const ids = orderedTopLevelFrames(
              props.editor.store,
              props.editor.currentPageId,
              props.editor.createShapeContext(),
            );
            setExportRequest(0);
            setCompareArtboards(ids);
          }}
          exportDocumentPdf={exportHandlers.exportDocumentPdf}
          exportDocumentMarkdown={exportHandlers.exportDocumentMarkdown}
          exportDocumentBundle={exportHandlers.exportDocumentBundle}
          exportBpmn={exportHandlers.exportBpmn}
          exportBreadboard={exportHandlers.exportBreadboard}
          exportGerber={exportHandlers.exportGerber}
          exportPcb={exportHandlers.exportPcbGerber}
          exportStl={exportHandlers.exportStl}
          cadCurrentView={() => cadCameras.get(props.editor.currentPageId)}
          captureCadImage={
            props.exportBackend.captureSolid
              ? exportHandlers.captureCadImage
              : undefined
          }
          canvasMode={resolveCanvasMode(canvasBackground(), resolvedTheme())}
          error={exportError()}
          onClose={() => setExportRequest(0)}
        />
      </Show>
      <Show when={props.cloud}>
        {(activeCloud) => (
          <div
            ref={cloudPanelHost}
            style={{ "--app-cloud-top": `${cloudPanelTop()}px` }}
          >
            <CloudPanel
              editor={props.editor}
              session={activeCloud()}
              state={cloud() ?? activeCloud().state()}
              settings={settings()}
              onSettingsChange={updateSettings}
              refreshToken={props.cloudRefreshToken}
              expanded={cloudPanelExpanded()}
              onExpandedChange={(expanded) => {
                if (expanded) setCloudPanelExpanded(true);
                else dismissCloudPanel();
              }}
              renderToggle={false}
              // Opening a room replaces what is on the canvas, exactly like opening
              // a file does, so it asks the same question first.
              mayDiscard={mayDiscard}
            />
          </div>
        )}
      </Show>
      <DocumentBanners
        file={file()}
        isCloud={isCloud()}
        problemsPanelOpen={
          isBpmnPage() ||
          isBreadboardPage() ||
          workspace() === "app" ||
          workspace() === "web"
        }
        error={
          cloud()?.error ??
          file().error ??
          exportError() ??
          pageNotice()?.message
        }
        onResolveConflict={(choice) =>
          void props.session.resolveConflict(choice)
        }
      />
      <Show when={settingsOpen()}>
        <SettingsDialog
          theme={theme()}
          onThemeChange={setTheme}
          canvasBackground={canvasBackground()}
          onCanvasBackgroundChange={setCanvasBackground}
          pcbCanvasBackground={pcbCanvasBackground()}
          onPcbCanvasBackgroundChange={setPcbCanvasBackground}
          workspace={defaultWorkspace()}
          onWorkspaceChange={changeDefaultWorkspace}
          showGrid={showGrid()}
          onShowGridChange={setShowGrid}
          showRulers={showRulers()}
          onShowRulersChange={changeShowRulers}
          leftPaneOpen={panes.leftPaneOpen()}
          rightPaneOpen={panes.rightPaneOpen()}
          onPaneChange={(side, open) => {
            if (open) panes.restorePane(side);
            else panes.hidePane(side);
          }}
          snap={snap()}
          onSnapChange={setSnap}
          filesAvailable={props.filesAvailable && !props.readonlyMode}
          saveMode={file().saveMode}
          onSaveModeChange={(mode) => {
            if (props.readonlyMode) return;
            props.session.setSaveMode(mode);
            storeSaveMode(mode, preferenceStorage());
          }}
          autosaveDelayMs={autosaveDelayMs()}
          onAutosaveDelayChange={(delay) => {
            props.session.setAutosaveDelayMs(delay);
            setAutosaveDelayMs(delay);
          }}
          filePath={file().filePath}
          cloud={props.cloud ? settings() : undefined}
          onCloudChange={updateSettings}
          cliInstaller={props.cliInstaller}
          onOpenCloud={() => {
            setSettingsOpen(false);
            setCloudPanelExpanded(true);
            queueMicrotask(() =>
              cloudPanelHost
                ?.querySelector<HTMLElement>("input, button")
                ?.focus(),
            );
          }}
          onClose={() => {
            setSettingsOpen(false);
            queueMicrotask(() => settingsButton?.focus());
          }}
        />
      </Show>
      <Toolbar
        workspace={workspace()}
        hiddenWorkspaces={cadAllowed() ? undefined : ["cad3d"]}
        onWorkspaceChange={changeWorkspace}
        editor={props.editor}
        tool={tool()}
        onToolChange={setActiveTool}
        context={actionContext()}
        leadingContent={
          <FileActions
            readonlyMode={props.readonlyMode}
            filesAvailable={props.filesAvailable}
            isCloud={isCloud()}
            file={file()}
            onNew={newDocument}
            onNewFromTemplate={openTemplates}
            templateDisabled={isCadPage()}
            onOpen={open}
            onReload={reload}
            onExport={openExport}
            onPresent={startPresentation}
            presentDisabled={presentDisabled()}
            copyShapesDisabled={copyShapesDisabled()}
            onCopyShapes={() => openCopyShapes(props.editor.currentPageId)}
            onSave={() => {
              if (!props.readonlyMode) void props.session.save();
            }}
            onSaveAs={() => {
              if (!props.readonlyMode) void props.session.saveAs();
            }}
            onOpenRecent={openRecent}
            onOpenSettings={() => setSettingsOpen(true)}
            menuRef={(menu) => {
              fileMenu = menu;
            }}
            settingsButtonRef={(button) => {
              settingsButton = button;
            }}
          />
        }
        toolsContent={
          <Show
            when={
              workspace() === "bpmn" && isBpmnPage() && props.filesAvailable
            }
          >
            <button
              type="button"
              class="app-file-button app-header-icon"
              aria-label="Import BPMN"
              title="Import BPMN"
              disabled={isCloud()}
              onClick={open}
            >
              <Icon name="import" />
            </button>
          </Show>
        }
        utilitiesContent={
          <>
            <button
              type="button"
              class="app-file-button"
              title="Present (F5)"
              disabled={presentDisabled()}
              onClick={() => startPresentation("first")}
            >
              Present
            </button>
            <div class="app-header-slot">{props.headerContent}</div>
            <HelpHint text="Double-click to edit text; right-click for the menu; Ctrl/Cmd + wheel to zoom; Shift + 1 to fit; Ctrl/Cmd + Z to undo; Ctrl/Cmd + S to save." />
          </>
        }
      />
      <div class="app-editor-body" ref={panes.setEditorBody}>
        <SidePane
          layout={panes}
          side="left"
          label="Shapes and layers"
          restoreText="Show Shapes & layers"
        >
          <div class="app-pane-navigation">{props.navigationContent}</div>
          <ShapePalette
            editor={props.editor}
            workspace={workspace()}
            tool={tool()}
            onToolChange={setActiveTool}
            context={actionContext()}
            onShapeDrop={(tool, client) => setShapeDrop({ tool, client })}
            cadViewControls={cadViewControls()}
            onImportStl={cadPageActive() ? () => openCadImport?.() : undefined}
          />
          <Layers
            simple={simpleWorkspace()}
            editor={props.editor}
            viewport={viewport()}
            commentAuthor={settings().userName}
            commentRequest={commentRequest()}
            commentPlacementActive={
              tool() === "comment" && pendingComment() !== null
            }
            onPlaceComment={beginCommentPlacement}
            onCancelCommentPlacement={() => setActiveTool("select")}
            layersOpen={layersOpen()}
            onLayersOpenChange={setLayersOpen}
          />
          <PageList
            editor={props.editor}
            cadAllowed={cadAllowed()}
            open={pagesListOpen()}
            onOpenChange={setPagesListOpen}
            onCopyShapesFrom={openCopyShapes}
          />
        </SidePane>
        <PaneDivider layout={panes} side="left" label="Shapes and layers" />
        <div class="app-viewer-column">
          <div class="app-viewer-heading" style={panes.viewerMargins()}>
            <DocumentStatus
              readonlyMode={props.readonlyMode}
              isCloud={isCloud()}
              file={file()}
              cloud={cloud()}
              onUndo={() => props.cloud?.undo()}
              onRedo={() => props.cloud?.redo()}
              hostRef={(element) => {
                documentStatusHost = element;
              }}
            />
          </div>
          <div
            class="app-canvas-host"
            ref={setCanvasHost}
            onPointerMove={presence.onCanvasPointerMove}
            onPointerLeave={presence.onCanvasPointerLeave}
          >
            <NodettoCanvas
              cadEngine={cadEngine()}
              onCadCameraChange={(pageId, camera) => {
                cadCameras.set(pageId, camera);
              }}
              onCadImportPicker={(open) => {
                openCadImport = open;
              }}
              onCadViewControls={setCadViewControls}
              canvasBackground={{
                diagram: resolveCanvasMode(canvasBackground(), resolvedTheme()),
                pcb: resolveCanvasMode(pcbCanvasBackground(), resolvedTheme()),
              }}
              shapeDrop={shapeDrop()}
              editor={props.editor}
              tool={tool()}
              onToolChange={setActiveTool}
              onMarquee={presence.onMarquee}
              onCommentPlace={placeComment}
              snap={effectiveSnap()}
              showGrid={showGrid()}
              showSlideArea={showSlideArea()}
              showRulers={showRulers()}
              erdRelationFocus={erdRelationFocus()}
              onEditRequest={(id, region) => {
                if (region === "title" || region === "body") {
                  requestEdit(id);
                } else {
                  focusInspector({ id, row: region.row });
                }
              }}
              onContextMenu={(at, hit) => {
                // The menu acts on the selection. The canvas already selects
                // the hit before reporting it; this guard keeps that true if
                // the gesture layer ever stops doing so.
                if (hit !== null && !props.editor.selection.has(hit)) {
                  props.editor.selection.set([hit]);
                }
                setEditing(null);
                setContextMenu({ at: at.screen });
              }}
              onViewportResize={setViewport}
            >
              <ReviewCommentPins
                editor={props.editor}
                author={settings().userName}
              />
              <Show when={editing()} keyed>
                {(target) => (
                  <Show
                    when={
                      (target.field === "code" ||
                        target.field === "markdown") &&
                      props.editor.store.get(target.id)
                    }
                    fallback={
                      <TextEditor
                        editor={props.editor}
                        target={target}
                        onDone={() => setEditing(null)}
                      />
                    }
                  >
                    {(element) => {
                      const box = props.editor.registry
                        .getOrFallback(element().type)
                        .getBounds(
                          element(),
                          props.editor.createShapeContext(),
                        );
                      return box ? (
                        <SnippetTextEditor
                          editor={props.editor}
                          id={target.id}
                          box={box}
                          mono={target.field === "code"}
                          wrap={
                            target.field === "markdown" ||
                            (element().semantic as { wrap?: boolean }).wrap ===
                              true
                          }
                          onClose={() => setEditing(null)}
                        />
                      ) : null;
                    }}
                  </Show>
                )}
              </Show>
            </NodettoCanvas>
            <Show when={isCloud()}>
              <PresenceOverlay
                editor={props.editor}
                peers={cloud()?.peers ?? []}
              />
            </Show>
            <Show when={editing() === null}>
              <SelectionToolbar
                simple={simpleWorkspace()}
                context={actionContext()}
                host={canvasHost()}
                onMore={() => {
                  const [first] = props.editor.selection.ids();
                  focusInspector(
                    first === undefined ? undefined : { id: first },
                  );
                }}
              />
            </Show>
            <Show when={contextMenu()}>
              {(menu) => (
                <ContextMenu
                  simple={simpleWorkspace()}
                  context={actionContext()}
                  at={menu().at}
                  host={canvasHost()}
                  onCompare={(id) => setCompareArtboards([id])}
                  onClose={() => setContextMenu(null)}
                />
              )}
            </Show>
          </div>
          <div
            class="app-viewer-footer"
            style={panes.viewerMargins()}
            ref={footerHost}
          >
            <PageTabs
              editor={props.editor}
              cadAllowed={cadAllowed()}
              placement="bottom"
              onCopyShapesFrom={openCopyShapes}
            />
            <ZoomControls
              context={actionContext()}
              snap={effectiveSnap()}
              showGrid={showGrid()}
              showRulers={showRulers()}
              onSnapChange={changeEffectiveSnap}
              onShowGridChange={setShowGrid}
              showSlideArea={effectiveSlideArea()}
              onShowSlideAreaChange={() =>
                setShowSlideArea(!effectiveSlideArea())
              }
              onShowRulersChange={changeShowRulers}
              erdRelationFocus={erdRelationFocus()}
              onErdRelationFocusChange={
                isErdFocusAvailable() ? setErdRelationFocus : undefined
              }
              compact={compactFooter()}
            />
          </div>
        </div>
        <PaneDivider layout={panes} side="right" label="Properties" />
        <SidePane
          layout={panes}
          side="right"
          label="Properties"
          restoreText="Show Properties"
        >
          <div class="app-inspector" tabIndex={-1} ref={inspectorHost}>
            <Inspector
              editor={props.editor}
              focus={inspectorFocus()}
              simple={simpleWorkspace()}
              viewport={viewport}
            />
          </div>
          <Show when={workspace() === "app" || workspace() === "web"}>
            <AppDesignProblemsPanel editor={props.editor} viewport={viewport} />
          </Show>
          <Show when={isBpmnPage()}>
            <BpmnProblemsPanel
              editor={props.editor}
              viewport={viewport}
              importWarnings={file().importWarnings}
            />
          </Show>
          <Show when={isBreadboardPage()}>
            <BreadboardProblemsPanel
              editor={props.editor}
              viewport={viewport}
              importWarnings={file().importWarnings}
            />
          </Show>
        </SidePane>
      </div>
      <Show when={copyShapesTarget()}>
        {(target) => (
          <CopyShapesDialog
            editor={props.editor}
            targetId={target()}
            onClose={() => setCopyShapesTarget(null)}
          />
        )}
      </Show>
      <Show when={presenting()}>
        <PresentationView
          editor={props.editor}
          from={presentFrom()}
          onExit={exitPresentation}
        />
      </Show>
    </div>
  );
}
