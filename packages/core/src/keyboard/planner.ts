// Keyboard frame planner, run from Editor.apply: keeps key sizes in step with
// their units and the layout pitch, carries keys with a moved layout, keeps
// unit positions across a pitch change, and fits the layout box to its keys.
// See design-docs/specs/design-keyboard-layout.md, section 4.2.

import type { Element, ElementId, KeyboardLayoutSemantic } from "@nodetto/ir";
import { applyCommands, type Command } from "../commands.ts";
import type { Store } from "../store.ts";
import {
  keyPageSize,
  keySemantic,
  keyboardFrame,
  keysByLayout,
  layoutExtent,
  roundPage,
} from "./frame.ts";

function apply(draft: Store, commands: Command[], command: Command): void {
  applyCommands(draft, [command]);
  commands.push(command);
}

function samePosition(left: Element, right: Element): boolean {
  return (
    (left.visual.x ?? 0) === (right.visual.x ?? 0) &&
    (left.visual.y ?? 0) === (right.visual.y ?? 0)
  );
}

/** True when the store holds anything this planner looks after. */
export function hasKeyboardElements(store: Store): boolean {
  return store
    .listElements()
    .some((element) => element.type.startsWith("keyboard."));
}

export function planKeyboardFrames(
  before: Store,
  draft: Store,
  keep?: ReadonlySet<ElementId>,
): Command[] {
  if (!hasKeyboardElements(draft)) return [];
  const commands: Command[] = [];
  const layouts = draft
    .listElements()
    .filter((element) => element.type === "keyboard.layout");
  if (!layouts.length) return [];
  const keyLists = keysByLayout(draft.listElements());
  for (const initialLayout of layouts) {
    const prior = before.get(initialLayout.id);
    const priorSemantic = prior?.semantic as KeyboardLayoutSemantic | undefined;
    const frame = keyboardFrame(initialLayout);
    const priorFrame = prior ? keyboardFrame(prior) : undefined;
    const keys = keyLists.get(initialLayout.id) ?? [];
    const moved =
      prior !== undefined &&
      prior.type === "keyboard.layout" &&
      !samePosition(prior, initialLayout);
    const repitched =
      priorSemantic !== undefined &&
      prior?.type === "keyboard.layout" &&
      (priorSemantic.pitchX !== frame.semantic.pitchX ||
        priorSemantic.pitchY !== frame.semantic.pitchY);
    for (const initialKey of keys) {
      const key = draft.get(initialKey.id) ?? initialKey;
      const priorKey = before.get(key.id);
      const visual: {
        x?: number;
        y?: number;
        width?: number;
        height?: number;
      } = {};
      const keyMoved = priorKey !== undefined && !samePosition(priorKey, key);
      const held = keep?.has(key.id) === true;
      if (
        priorFrame &&
        priorKey &&
        !keyMoved &&
        !held &&
        (moved || repitched)
      ) {
        // Keep the unit position of the top-left corner under the new frame.
        const ux =
          ((priorKey.visual.x ?? 0) - priorFrame.origin.x) / priorFrame.unitX;
        const uy =
          ((priorKey.visual.y ?? 0) - priorFrame.origin.y) / priorFrame.unitY;
        const x = roundPage(frame.origin.x + ux * frame.unitX);
        const y = roundPage(frame.origin.y + uy * frame.unitY);
        if (x !== (key.visual.x ?? 0)) visual.x = x;
        if (y !== (key.visual.y ?? 0)) visual.y = y;
      }
      const size = keyPageSize(keySemantic(key), frame);
      if (size.width !== key.visual.width) visual.width = size.width;
      if (size.height !== key.visual.height) visual.height = size.height;
      if (Object.keys(visual).length)
        apply(draft, commands, { type: "updateVisual", id: key.id, visual });
    }
    const currentKeys = keys.map((key) => draft.get(key.id) ?? key);
    const layout = draft.get(initialLayout.id) ?? initialLayout;
    const extent = layoutExtent(keyboardFrame(layout), currentKeys);
    if (
      extent.width !== layout.visual.width ||
      extent.height !== layout.visual.height
    )
      apply(draft, commands, {
        type: "updateVisual",
        id: layout.id,
        visual: { width: extent.width, height: extent.height },
      });
  }
  return commands;
}
