// Inspector section for keyboard layouts and keys: layout switch, pitch,
// grid and mirror; key label, size, matrix position and role; plus the
// stagger, assign-matrix and detach-mirror operations.

import { assignMatrix, detachMirror, staggerColumn } from "@nodetto/core";
import {
  KEYBOARD_MIRROR_MODES,
  KEYBOARD_SWITCH_PITCH,
  KEYBOARD_SWITCHES,
  type Element,
  type KeyboardSwitch,
} from "@nodetto/ir";
import { createSignal, For, type JSX, Show } from "solid-js";
import { createEditorSignals } from "../adapter.ts";
import { Field, NumberInput, Section, TextInput } from "./controls.tsx";
import type { ElementSectionProps } from "./SimpleSections.tsx";

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function numberOf(value: unknown, key: string): number | null {
  const field = record(value)[key];
  return typeof field === "number" && Number.isFinite(field) ? field : null;
}

export function KeyboardSection(props: ElementSectionProps): JSX.Element {
  const signals = createEditorSignals(props.editor);
  const current = (): Element => {
    signals.rev();
    return props.editor.store.get(props.element.id) ?? props.element;
  };
  const semantic = () => record(current().semantic);
  const isLayout = () => current().type === "keyboard.layout";
  const [error, setError] = createSignal<string | null>(null);
  const write = (patch: Readonly<Record<string, unknown>>): void => {
    const next: Record<string, unknown> = { ...semantic(), ...patch };
    for (const [key, value] of Object.entries(patch))
      if (value === undefined) delete next[key];
    props.editor.apply([
      { type: "updateSemantic", id: current().id, semantic: next },
    ]);
  };
  const run = (
    plan: (document: ReturnType<typeof props.editor.getSnapshot>) => unknown,
  ): void => {
    try {
      const commands = plan(props.editor.getSnapshot());
      if (Array.isArray(commands) && commands.length)
        props.editor.apply(commands);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const select = (
    key: string,
    label: string,
    choices: readonly string[],
    onPick: (value: string) => void,
  ): JSX.Element => (
    <Field label={label}>
      <select
        class="nodetto-select"
        aria-label={label}
        value={String(semantic()[key] ?? "")}
        on:change={(event) => onPick(event.currentTarget.value)}
      >
        <For each={choices}>
          {(value) => (
            <option value={value} selected={value === (semantic()[key] ?? "")}>
              {value === "" ? "none" : value}
            </option>
          )}
        </For>
      </select>
    </Field>
  );
  const number = (
    key: string,
    label: string,
    options: { min?: number; max?: number; step?: number; optional?: boolean },
  ): JSX.Element => (
    <Field label={label}>
      <NumberInput
        label={label}
        value={numberOf(semantic(), key)}
        {...(options.min === undefined ? {} : { min: options.min })}
        {...(options.max === undefined ? {} : { max: options.max })}
        step={options.step ?? 1}
        onCommit={(value) => write({ [key]: value })}
      />
    </Field>
  );
  const [staggerColumnIndex, setStaggerColumnIndex] = createSignal(0);
  const [staggerOffset, setStaggerOffset] = createSignal(-0.25);
  return (
    <Section title={isLayout() ? "Keyboard layout" : "Key"}>
      <Show
        when={isLayout()}
        fallback={
          <>
            <Field label="Label">
              <TextInput
                label="Label"
                value={String(semantic()["label"] ?? "")}
                onCommit={(value) => write({ label: value })}
              />
            </Field>
            {number("width", "Width (u)", { min: 0.25, step: 0.25 })}
            {number("height", "Height (u)", { min: 0.25, step: 0.25 })}
            {number("row", "Row", { min: 0 })}
            {number("column", "Column", { min: 0 })}
            {select("role", "Role", ["", "thumb"], (value) =>
              write({ role: value === "" ? undefined : value }),
            )}
          </>
        }
      >
        <Field label="Name">
          <TextInput
            label="Name"
            value={String(semantic()["name"] ?? "")}
            onCommit={(value) => write({ name: value })}
          />
        </Field>
        {select("switch", "Switch", KEYBOARD_SWITCHES, (value) => {
          const pitch = KEYBOARD_SWITCH_PITCH[value as KeyboardSwitch];
          if (pitch) write({ switch: value, pitchX: pitch.x, pitchY: pitch.y });
        })}
        {number("pitchX", "Pitch X (mm)", { min: 1, step: 0.05 })}
        {number("pitchY", "Pitch Y (mm)", { min: 1, step: 0.05 })}
        {number("grid", "Grid (u)", { min: 0.05, max: 1, step: 0.05 })}
        {select("mirror", "Mirror", KEYBOARD_MIRROR_MODES, (value) =>
          write({ mirror: value }),
        )}
        {number("mirrorGap", "Mirror gap (mm)", { min: 0, step: 1 })}
        <Field label="Stagger column">
          <NumberInput
            label="Stagger column"
            value={staggerColumnIndex()}
            min={0}
            step={1}
            onCommit={(value) => setStaggerColumnIndex(Math.round(value))}
          />
        </Field>
        <Field label="Offset (u)">
          <NumberInput
            label="Stagger offset"
            value={staggerOffset()}
            step={0.25}
            onCommit={setStaggerOffset}
          />
        </Field>
        <div
          class="nodetto-keyboard-actions"
          role="group"
          aria-label="Layout operations"
        >
          <button
            type="button"
            onClick={() =>
              run((document) =>
                staggerColumn(
                  document,
                  current().id,
                  staggerColumnIndex(),
                  staggerOffset(),
                ),
              )
            }
          >
            Stagger column
          </button>
          <button
            type="button"
            onClick={() =>
              run((document) => assignMatrix(document, current().id))
            }
          >
            Assign matrix
          </button>
          <button
            type="button"
            disabled={semantic()["mirror"] !== "linked"}
            onClick={() =>
              run((document) => detachMirror(document, current().id))
            }
          >
            Detach mirror
          </button>
        </div>
        <Show when={error()}>
          {(message) => <p class="nodetto-inspector-error">{message()}</p>}
        </Show>
      </Show>
    </Section>
  );
}
