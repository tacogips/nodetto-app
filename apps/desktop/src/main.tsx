// Desktop entry point.
//
// Starts with an empty untitled document, wires the document session to
// the host filesystem, and mounts the Solid app. Explicit file-open requests
// are handled by the launch backend.
//
// The packaged desktop client owns local files only. Cloud sessions are supplied
// by the separately hosted web entry point, never by this application.

import { isTauri } from "@tauri-apps/api/core";
import { createSignal, Show } from "solid-js";
import { createDefaultRegistry, Editor } from "@nodetto/core";
import { render } from "solid-js/web";
import { App } from "./App.tsx";
import {
  createExportBackend,
  createFileBackend,
  createUnavailableBackend,
  createUnavailableExportBackend,
} from "./file/backend.ts";
import {
  createLaunchBackend,
  createUnavailableLaunchBackend,
} from "./file/launch.ts";
import { installCloseGuard } from "./file/close.ts";
import {
  createServeFileBackend,
  createServeLaunchBackend,
  detectServeMode,
  type ServePickerController,
} from "./file/serve-backend.ts";
import {
  WorkspaceFileDialog,
  type WorkspaceFilePickerMode,
} from "./shell/WorkspaceFileDialog.tsx";
import { DocumentSession } from "./file/session.ts";
import {
  applyTheme,
  resolveTheme,
  SYSTEM_DARK_QUERY,
} from "./settings/appearance.ts";
import { createCliInstaller } from "./settings/cli-install.ts";
import { loadEditorPreferences } from "./settings/preferences.ts";
import { installFileDropGuard } from "./shell/file-drop-guard.ts";
import { installNativeContextMenuGuard } from "./shell/native-context-menu.ts";
import "./style.css";
import "./inspector.css";

const root = document.querySelector<HTMLElement>("#app");
if (!root) {
  throw new Error("Missing #app root element");
}

const editor = new Editor({ registry: createDefaultRegistry() });

if (isTauri()) {
  const backend = createFileBackend();
  const session = new DocumentSession({ editor, backend });
  // Exports share the dialog and atomic-write commands but not the session:
  // an export never changes which file is open.
  const exportBackend = createExportBackend();

  // The native window waits for writes before closing, including Cmd/Ctrl+Q.
  void installCloseGuard(session).catch((error) => {
    console.error("Could not install document close guard", error);
  });

  // The webview's own menu offers Reload, which would drop the open document.
  installNativeContextMenuGuard(window);
  installFileDropGuard(window);

  try {
    let storage: Storage | undefined;
    try {
      storage = window.localStorage;
    } catch {
      storage = undefined;
    }
    const preferences = loadEditorPreferences(storage);
    const systemDark = window.matchMedia?.(SYSTEM_DARK_QUERY).matches ?? false;
    applyTheme(
      document.documentElement,
      resolveTheme(preferences.theme, systemDark),
    );
  } catch {
    // Rendering must continue if the environment blocks appearance detection.
  }

  render(
    () => (
      <App
        editor={editor}
        session={session}
        filesAvailable={backend.available}
        exportBackend={exportBackend}
        launchBackend={createLaunchBackend()}
        cliInstaller={createCliInstaller()}
      />
    ),
    root,
  );
} else {
  installNativeContextMenuGuard(window);
  installFileDropGuard(window);
  try {
    const preferences = loadEditorPreferences(window.localStorage);
    const systemDark = window.matchMedia?.(SYSTEM_DARK_QUERY).matches ?? false;
    applyTheme(
      document.documentElement,
      resolveTheme(preferences.theme, systemDark),
    );
  } catch {
    // Rendering must continue if the environment blocks appearance detection.
  }
  void startBrowser(root);
}

async function startBrowser(root: HTMLElement) {
  const detection = await detectServeMode();
  let token = detection.active ? detection.token : null;
  if (detection.active && detection.bootstrap.tokenRequired && !token) {
    token = await promptToken();
  }
  if (!detection.active || (detection.bootstrap.tokenRequired && !token)) {
    const backend = createUnavailableBackend();
    const session = new DocumentSession({ editor, backend });
    render(
      () => (
        <App
          editor={editor}
          session={session}
          filesAvailable={false}
          exportBackend={createUnavailableExportBackend()}
          launchBackend={createUnavailableLaunchBackend()}
        />
      ),
      root,
    );
    return;
  }
  const bootstrap = detection.bootstrap;
  type Request = {
    mode: WorkspaceFilePickerMode;
    defaultName?: string;
    resolve: (path: string | null) => void;
  };
  const [request, setRequest] = createSignal<Request | null>(null);
  const pick = (mode: WorkspaceFilePickerMode, defaultName?: string) =>
    new Promise<string | null>((resolve) => {
      const previous = request();
      previous?.resolve(null);
      setRequest({ mode, defaultName, resolve });
    });
  const picker: ServePickerController = {
    pickOpenPath: () => pick("open"),
    pickSavePath: (name) => pick("save", name),
  };
  const backend = createServeFileBackend({
    token,
    readonly: bootstrap.readonly,
    picker,
  });
  const session = new DocumentSession({ editor, backend });
  const finish = (value: string | null) => {
    const current = request();
    setRequest(null);
    current?.resolve(value);
  };
  render(
    () => (
      <>
        <App
          editor={editor}
          session={session}
          filesAvailable={true}
          readonlyMode={bootstrap.readonly}
          exportBackend={createUnavailableExportBackend()}
          launchBackend={createServeLaunchBackend(
            bootstrap.initialFile,
            window.location.search,
          )}
        />
        <Show when={request()} keyed>
          {(current) => (
            <WorkspaceFileDialog
              mode={current.mode}
              defaultName={current.defaultName}
              listFiles={(dir) => backend.listWorkspaceFiles(dir)}
              onSelect={finish}
              onCancel={() => finish(null)}
            />
          )}
        </Show>
      </>
    ),
    root,
  );
}

function promptToken(): Promise<string | null> {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    const form = document.createElement("form");
    form.method = "dialog";
    const label = document.createElement("label");
    label.textContent = "Serve token";
    const input = document.createElement("input");
    input.type = "password";
    label.append(input);
    const submit = document.createElement("button");
    submit.textContent = "Connect";
    submit.value = "connect";
    const cancel = document.createElement("button");
    cancel.textContent = "Cancel";
    cancel.value = "cancel";
    form.append(label, submit, cancel);
    dialog.append(form);
    document.body.append(dialog);
    dialog.addEventListener(
      "close",
      () => {
        const value = dialog.returnValue === "connect" ? input.value : null;
        dialog.remove();
        resolve(value);
      },
      { once: true },
    );
    dialog.showModal();
    input.focus();
  });
}
