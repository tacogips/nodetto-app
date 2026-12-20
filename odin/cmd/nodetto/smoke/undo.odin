#+build darwin
package smoke

import "core:fmt"
import editor "../../../editor"
import window "../../../../vendor/gekko/window"

// Each checkpoint is captured and committed before the next input is sent.
undo_frame :: proc(d: ^Driver, name: string, moved: bool) -> bool {
 blue := [4]u8{204, 128, 77, 255}
 clear := [4]u8{20, 20, 20, 255}
 if moved {
  if !drag_arm(d, name, []Sample{{100, 120, clear, 3}, {160, 160, blue, 3}, {380, 120, blue, 3}, {290, 130, clear, 3}, {300, 150, {230, 230, 230, 255}, 3}}) {return false}
 } else {
  if name == "a-noop-release" || name == "a-focus-loss" || name == "a-stale-up" || name == "a-refocused-up" {
   if !drag_arm(d, name, []Sample{{100, 120, blue, 3}, {380, 120, blue, 3}, {80, 110, {255, 255, 255, 255}, 3}, {290, 130, {230, 230, 230, 255}, 3}, {290, 145, clear, 3}, {200, 150, clear, 3}}) {return false}
  } else if name == "focus-loss" || name == "stale-up" {
   if !drag_arm(d, name, []Sample{{100, 120, blue, 3}, {380, 120, blue, 3}, {360, 110, {255, 255, 255, 255}, 3}, {290, 130, {230, 230, 230, 255}, 3}, {290, 145, clear, 3}, {480, 150, clear, 3}}) {return false}
  } else if !drag_arm(d, name, []Sample{{100, 120, blue, 3}, {160, 200, clear, 3}, {380, 120, blue, 3}, {290, 130, {230, 230, 230, 255}, 3}, {300, 150, clear, 3}}) {return false}
 }
 return true
}

undo_key :: proc(d: ^Driver, redo: bool) -> bool {
 before := d.hooks.keys
 flags: u64 = 1 << 20 // AppKit command modifier
 if redo {flags |= 1 << 17} // AppKit shift modifier
 workspace_sample(d, "key-before")
 if !key_down(d.window, 6, "z", flags) {return false}
 workspace_sample(d, "key-after")
 expected := window.Modifiers{.Command}
 if redo {expected += {.Shift}}
 fmt.println("smoke key: code:", d.hooks.key_code, "kind:", d.hooks.key_kind, "command:", .Command in d.hooks.key_modifiers, "shift:", .Shift in d.hooks.key_modifiers, "option:", .Option in d.hooks.key_modifiers, "consumed:", d.hooks.key_consumed)
 return d.hooks.keys == before + 1 && d.hooks.key_code == 6 && d.hooks.key_kind == .Down && d.hooks.key_modifiers == expected && d.hooks.key_consumed && !d.workspace_failed
}

undo_begin :: proc(d: ^Driver) -> bool {
 if !responder(d.window, true) || !d.app.editor.focused {return false}
 if !undo_frame(d, "undo", false) || !undo_key(d, false) {return false}
 return true
}

undo_step :: proc(d: ^Driver) -> bool {
 e := &d.app.editor
 o := &d.observation
 original := ([2][2]f64{{80, 100}, {360, 100}})
 moved := ([2][2]f64{{140, 140}, {360, 100}})
 switch d.phase {
 case 4:
  if o.origins != original || o.dragging || e.history.count != 1 || e.history.cursor != 0 {return false}
  if d.option_frame_pending {
   d.option_frame_pending = false
   if o.origins != original || o.dragging || e.history.count != 1 || e.history.cursor != 0 {return false}
   if !undo_frame(d, "unchanged-down", false) || !drag_event(d, .Down, 100, 120) {return false}
   window.request_display(d.window)
   return true
  }
  before := d.hooks.keys
  selected_before, offset_before, ticks_before := e.selected, e.offset, e.ticks
  pair_before := editor.entry_at(&e.history, 0)
  if !undo_frame(d, "option-z-inert", false) {return false}
  workspace_sample(d, "option-z-before")
  if !key_down(d.window, 6, "z", (1 << 20) | (1 << 19)) {return false}
  workspace_sample(d, "option-z-after")
  fmt.println("smoke key: code:", d.hooks.key_code, "kind:", d.hooks.key_kind, "command:", .Command in d.hooks.key_modifiers, "shift:", .Shift in d.hooks.key_modifiers, "option:", .Option in d.hooks.key_modifiers, "consumed:", d.hooks.key_consumed)
  if d.workspace_failed || d.hooks.keys != before + 1 || d.hooks.key_code != 6 || d.hooks.key_kind != .Down || d.hooks.key_modifiers != (window.Modifiers{.Command, .Option}) || d.hooks.key_consumed || e.document.origins != original || e.history.count != 1 || e.history.cursor != 0 || e.dragging {return false}
  pair_after := editor.entry_at(&e.history, 0)
  if e.selected != selected_before || e.offset != offset_before || e.ticks != ticks_before || pair_after.before.origins != pair_before.before.origins || pair_after.after.origins != pair_before.after.origins {return false}
  d.option_frame_pending = true
  window.request_display(d.window)
 case 5:
  if !o.dragging || o.origins != original || e.history.count != 1 || e.history.cursor != 0 {return false}
  if !undo_frame(d, "unchanged-release", false) || !drag_event(d, .Up, 100, 120) {return false}
  window.request_display(d.window)

 case 6:
  if o.origins != original || o.dragging || e.history.count != 1 || e.history.cursor != 0 {return false}
  if !drag_arm(d, "cancel-down", []Sample{{100, 120, blue_for_undo(), 3}, {360, 110, {255, 255, 255, 255}, 3}, {380, 120, blue_for_undo(), 3}}) || !drag_event(d, .Down, 370, 110) {return false}
  // Re-selecting the selected node starts a drag without requiring a repaint.
  window.request_display(d.window)
 case 7:
  if !o.dragging || o.selected != 1 || o.origins != original || e.history.count != 1 || e.history.cursor != 0 {return false}
  if !drag_arm(d, "cancel-preview", []Sample{{380, 110, {20, 20, 20, 255}, 3}, {420, 150, {204, 128, 77, 255}, 3}}) || !drag_event(d, .Drag, 410, 140) {return false}
 case 8:
  if !o.dragging || o.origins != original || e.preview != ([2]f64{400, 130}) || e.history.cursor != 0 {
   fmt.eprintln("cancel preview state: dragging", o.dragging, "origins", o.origins, "preview", e.preview, "history cursor", e.history.cursor)
   return false
  }
  before := d.hooks.focuses
  if !undo_frame(d, "focus-loss", false) {fmt.eprintln("cancel: cannot arm focus-loss frame"); return false}
  if !responder(d.window, false) || !bool(d.window.native_state.window->isKeyWindow()) || d.window.native_state.window->firstResponder() == d.window.native_state.view {fmt.eprintln("cancel: responder resignation rejected"); return false}
  focus_evidence(d, "focus-loss", before)
  workspace_sample(d, "focus-loss")
  if d.workspace_failed {return false}
  if d.hooks.focuses != before + 1 || d.hooks.focused || e.focused || e.dragging {
   fmt.eprintln("cancel focus: callbacks", before, d.hooks.focuses, "hook focused", d.hooks.focused, "editor focused", e.focused, "dragging", e.dragging)
   return false
  }
 case 9:
  if o.dragging || o.origins != original || e.history.count != 1 || e.history.cursor != 0 {return false}
  if !undo_frame(d, "stale-up", false) || !drag_event(d, .Up, 430, 150) {return false}
  window.request_display(d.window)
 case 10:
  if o.dragging || o.origins != original || e.history.count != 1 || e.history.cursor != 0 {return false}
  before := d.hooks.focuses
  if !responder(d.window, true) || !e.focused || !d.hooks.focused || d.hooks.focuses != before + 1 || !bool(d.window.native_state.window->isKeyWindow()) || d.window.native_state.window->firstResponder() != d.window.native_state.view {return false}
  focus_evidence(d, "refocus", before)
  workspace_sample(d, "refocus")
  if d.workspace_failed {return false}
  if !undo_frame(d, "redo", true) || !undo_key(d, true) {return false}
 case 11:
  if o.origins != moved || o.dragging || e.history.count != 1 || e.history.cursor != 1 {return false}
  if !undo_frame(d, "undo-again", false) || !undo_key(d, false) {return false}
 case 12:
  if o.origins != original || o.dragging || e.history.count != 1 || e.history.cursor != 0 {return false}
  if !zoom_samples(d) || !wheel(d) || d.observation.captured {return false}
  window.request_display(d.window)
 }
 return true
}

blue_for_undo :: proc() -> [4]u8 {return {204, 128, 77, 255}}
