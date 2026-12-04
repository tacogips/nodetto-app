import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import type { JSX } from "solid-js";
import "./WorkspaceFileDialog.css";

export type WorkspaceFileEntry = {
  readonly name: string;
  readonly path: string;
  readonly kind: "dir" | "file";
  readonly size?: number;
  readonly modifiedMs?: number;
};
export type WorkspaceFileListing = {
  readonly dir: string;
  readonly entries: readonly WorkspaceFileEntry[];
};
export type WorkspaceFilePickerMode = "open" | "save";
export type WorkspaceFileDialogProps = {
  readonly mode: WorkspaceFilePickerMode;
  readonly defaultName?: string;
  readonly listFiles: (dir: string) => Promise<WorkspaceFileListing>;
  readonly onSelect: (relPath: string) => void;
  readonly onCancel: () => void;
};

export function parentWorkspaceDir(dir: string): string | null {
  if (!dir) return null;
  const slash = dir.lastIndexOf("/");
  return slash < 0 ? "" : dir.slice(0, slash);
}
export function workspaceBreadcrumbs(
  dir: string,
): readonly { label: string; dir: string }[] {
  const result = [{ label: "Workspace", dir: "" }];
  let path = "";
  for (const part of dir.split("/").filter(Boolean)) {
    path = composeWorkspacePath(path, part);
    result.push({ label: part, dir: path });
  }
  return result;
}
function validSegment(name: string): boolean {
  return (
    name !== "" &&
    name !== "." &&
    name !== ".." &&
    !/[\\/:]/.test(name) &&
    ![...name].some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    )
  );
}
export function validateSaveFileName(
  raw: string,
): { ok: true; name: string } | { ok: false; error: string } {
  const name = raw.trim();
  if (!validSegment(name))
    return { ok: false, error: "Enter a valid file name." };
  return { ok: true, name: name.includes(".") ? name : `${name}.jsonl` };
}
export function composeWorkspacePath(dir: string, fileName: string): string {
  return dir ? `${dir}/${fileName}` : fileName;
}

export function WorkspaceFileDialog(
  props: WorkspaceFileDialogProps,
): JSX.Element {
  let dialog: HTMLDialogElement | undefined;
  let filterInput: HTMLInputElement | undefined;
  let fileNameInput: HTMLInputElement | undefined;
  const [dir, setDir] = createSignal("");
  const [filter, setFilter] = createSignal("");
  const [name, setName] = createSignal(props.defaultName ?? "");
  const [entries, setEntries] = createSignal<readonly WorkspaceFileEntry[]>([]);
  const [selected, setSelected] = createSignal<WorkspaceFileEntry>();
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal("");
  let generation = 0;
  createEffect(() => {
    const current = dir();
    const request = ++generation;
    setLoading(true);
    setError("");
    setEntries([]);
    setSelected(undefined);
    Promise.resolve()
      .then(() => props.listFiles(current))
      .then((listing) => {
        if (request !== generation) return;
        setEntries(listing.entries.filter((entry) => validSegment(entry.name)));
        setLoading(false);
      })
      .catch((reason: unknown) => {
        if (request !== generation) return;
        setError(
          reason instanceof Error ? reason.message : "Could not list files.",
        );
        setLoading(false);
      });
  });
  onMount(() => {
    const previous = document.activeElement;
    dialog?.showModal();
    (props.mode === "save" ? fileNameInput : filterInput)?.focus();
    onCleanup(() => {
      generation++;
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    });
  });
  const visible = createMemo(() =>
    entries()
      .filter((entry) =>
        entry.name.toLowerCase().includes(filter().toLowerCase()),
      )
      .slice()
      .sort((a, b) =>
        a.kind === b.kind
          ? a.name.localeCompare(b.name)
          : a.kind === "dir"
            ? -1
            : 1,
      ),
  );
  const visibleSelected = createMemo(() => {
    const current = selected();
    return current && visible().includes(current) ? current : undefined;
  });
  const validation = createMemo(() => validateSaveFileName(name()));
  const existing = createMemo(() => {
    const value = validation();
    return (
      value.ok &&
      entries().some(
        (entry) => entry.kind === "file" && entry.name === value.name,
      )
    );
  });
  function navigateTo(nextDir: string) {
    setDir(nextDir);
    setFilter("");
  }
  function activate(entry: WorkspaceFileEntry) {
    if (entry.kind === "dir") {
      navigateTo(composeWorkspacePath(dir(), entry.name));
    } else if (props.mode === "open")
      props.onSelect(composeWorkspacePath(dir(), entry.name));
    else setName(entry.name);
  }
  function confirm() {
    if (props.mode === "open") {
      const entry = visibleSelected();
      if (entry) activate(entry);
    } else {
      const value = validation();
      if (value.ok && !loading() && !error())
        props.onSelect(composeWorkspacePath(dir(), value.name));
    }
  }
  return (
    <dialog
      ref={dialog}
      class="workspace-file-dialog"
      aria-labelledby="workspace-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        props.onCancel();
      }}
      on:keydown={(event) => event.stopPropagation()}
      on:keyup={(event) => event.stopPropagation()}
    >
      <header>
        <h2 id="workspace-dialog-title">
          {props.mode === "open" ? "Open file" : "Save As"}
        </h2>
        <button type="button" onClick={props.onCancel}>
          Cancel
        </button>
      </header>
      <nav aria-label="Workspace folders">
        <button
          type="button"
          disabled={dir() === ""}
          onClick={() => {
            const parent = parentWorkspaceDir(dir());
            if (parent !== null) navigateTo(parent);
          }}
        >
          Up
        </button>
        <For each={workspaceBreadcrumbs(dir())}>
          {(crumb) => (
            <button type="button" onClick={() => navigateTo(crumb.dir)}>
              {crumb.label}
            </button>
          )}
        </For>
      </nav>
      <label>
        Filter files
        <input
          ref={filterInput}
          value={filter()}
          onInput={(event) => setFilter(event.currentTarget.value)}
        />
      </label>
      <div class="workspace-file-list" aria-label="Files">
        <Show when={!loading()} fallback={<p>Loading files…</p>}>
          <Show when={!error()} fallback={<p role="alert">{error()}</p>}>
            <Show when={visible().length > 0} fallback={<p>No files found.</p>}>
              <For each={visible()}>
                {(entry) => (
                  <button
                    type="button"
                    classList={{ selected: visibleSelected() === entry }}
                    aria-pressed={visibleSelected() === entry}
                    onClick={() => {
                      setSelected(entry);
                      if (props.mode === "save" && entry.kind === "file")
                        setName(entry.name);
                    }}
                    onDblClick={() => activate(entry)}
                    on:keydown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        activate(entry);
                      }
                    }}
                  >
                    {entry.kind === "dir" ? "Folder: " : "File: "}
                    {entry.name}
                  </button>
                )}
              </For>
            </Show>
          </Show>
        </Show>
      </div>
      <Show when={props.mode === "save"}>
        <label>
          File name
          <input
            ref={fileNameInput}
            value={name()}
            onInput={(event) => setName(event.currentTarget.value)}
            on:keydown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                confirm();
              }
            }}
          />
        </label>
        <Show when={!validation().ok}>
          <p role="alert">Enter a valid file name.</p>
        </Show>
        <Show when={existing()}>
          <p>File already exists and will be overwritten</p>
        </Show>
      </Show>
      <footer>
        <button
          type="button"
          disabled={
            loading() ||
            !!error() ||
            (props.mode === "open" ? !visibleSelected() : !validation().ok)
          }
          onClick={confirm}
        >
          {props.mode === "open" ? "Open" : "Save"}
        </button>
      </footer>
    </dialog>
  );
}
