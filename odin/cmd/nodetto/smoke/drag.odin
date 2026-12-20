#+build darwin
package smoke


import editor "../../../editor"
import "core:fmt"
import "core:math"
import window "../../../../vendor/gekko/window"

// Sample locations are specified independently in logical coordinates and then
// projected into the captured drawable using its actual backing dimensions.
drag_arm :: proc(d: ^Driver, name: string, points: []Sample) -> bool {
 m := d.observation.metrics
 if m.width <= 0 || m.height <= 0 {return false}
 for s, i in points {
  d.samples[i] = s
  if d.control == "blank-scene" {d.samples[i].bgra = {20, 20, 20, 255}}
  d.samples[i].x = int(math.floor(f64(s.x) * f64(m.pixel_w) / m.width))
  d.samples[i].y = int(math.floor(f64(s.y) * f64(m.pixel_h) / m.height))
 }
 return arm(&d.observation, name, d.samples[:len(points)])
}

drag_event :: proc(d: ^Driver, kind: window.Pointer_Kind, x, y: f64) -> bool {
 workspace_sample(d, "pointer-before")
 before := d.hooks.pointers
 if !mouse(d.window, kind, x, y) {
  fmt.eprintln("input failure: could not construct or route mouse event", kind, x, y)
  return false
 }
 workspace_sample(d, "pointer-after")
 p := d.hooks.pointer
 fmt.println("smoke decoded pointer:", p.kind, p.x, p.y, p.modifiers)
 ok := !d.workspace_failed && d.hooks.pointers == before + 1 && p.kind == kind && p.modifiers == {} && math.abs(p.x - x) < 1e-9 && math.abs(p.y - y) < 1e-9
 if !ok {
  fmt.eprintln("input failure: pointer delivery", kind, x, y, "callbacks:", before, d.hooks.pointers, "observed:", p.kind, p.x, p.y)
 }
 return ok
}

drag_step :: proc(d: ^Driver) -> bool {
 e := &d.app.editor
 o := &d.observation
 blue := [4]u8{204, 128, 77, 255}
 clear := [4]u8{20, 20, 20, 255}
 white := [4]u8{230, 230, 230, 255}
 if d.phase >= 0 && !check_state(d) {return false}
 if d.phase >= -3 && d.phase <= -1 {
  if o.origins != ([2][2]f64{{80, 100}, {360, 100}}) || o.revision != 0 || e.revision != 0 || e.history.count != 0 || e.history.cursor != 0 || o.dragging {return false}
 }
 switch d.phase {
 case -4:
  if d.control == "blank-scene" || d.control == "disconnected-down" {d.phase = 0; if !drag_arm(d, "initial", []Sample{{100, 120, blue, 3}, {380, 120, blue, 3}, {290, 130, white, 3}}) {return false}; window.request_display(d.window); return true}
  if !drag_arm(d, "edge-before", []Sample{{270, 130, white, 3}, {100, 120, blue, 3}, {380, 120, blue, 3}, {40, 40, clear, 3}}) {return false}
  window.request_display(d.window)
 case -3:
  if o.selected != -1 || o.dragging {return false}
  if !drag_arm(d, "edge-selected", []Sample{{270, 130, {51, 179, 255, 255}, 3}, {100, 120, blue, 3}, {380, 120, blue, 3}, {40, 40, clear, 3}}) || !drag_event(d, .Down, 270, 130) || !drag_event(d, .Up, 270, 130) {return false}
  window.request_display(d.window)
 case -2:
  if o.selected != editor.EDGE_SELECTION || o.dragging || e.history.count != 0 {return false}
  if !drag_arm(d, "edge-cleared", []Sample{{270, 130, white, 3}, {100, 120, blue, 3}, {380, 120, blue, 3}, {40, 40, clear, 3}}) || !drag_event(d, .Down, 40, 40) || !drag_event(d, .Up, 40, 40) {return false}
  window.request_display(d.window)
 case -1:
  if o.selected != -1 || o.dragging || e.history.count != 0 {return false}
  if !drag_arm(d, "initial", []Sample{{100, 120, blue, 3}, {380, 120, blue, 3}, {290, 130, white, 3}}) {return false}
  window.request_display(d.window)
 case 0:
  fmt.println("smoke history limit:", e.history.limit)
  if o.origins != ([2][2]f64{{80, 100}, {360, 100}}) || o.selected != -1 || o.dragging || e.history.count != 0 || e.history.cursor != 0 || e.history.limit != 3 || e.ticks != 100 || e.offset != ([2]f64{0, 0}) {return false}
  if !drag_arm(d, "selected", []Sample{{80, 110, {255, 255, 255, 255}, 3}, {100, 120, blue, 3}, {380, 120, blue, 3}}) {return false}
  if !drag_event(d, .Down, 90, 110) {return false}
  if d.control == "disconnected-down" {
   if e.dragging || e.selected != -1 || e.history.count != 0 {return false}
   fmt.println("control state: selected:", e.selected, "dragging:", e.dragging, "history:", e.history.count)
   fmt.println("control: disconnected-down input routing")
   d.control_passed = true
  }
 case 1:
  if !o.dragging || o.selected != 0 || e.preview != ([2]f64{80, 100}) || e.history.count != 0 {return false}
  if !drag_arm(d, "preview", []Sample{{90, 110, clear, 3}, {140, 150, blue, 3}, {380, 120, blue, 3}, {290, 145, white, 3}, {290, 155, clear, 3}}) {return false}
  if !drag_event(d, .Drag, 130, 140) {return false}
 case 2:
  if d.control == "blank-scene" {
   if !o.dragging || o.origins[0] != ([2]f64{80, 100}) || e.preview != ([2]f64{120, 130}) {return false}
   fmt.println("control: blank-scene pixel mismatch")
   d.control_passed = true
   break
  }
  if !o.dragging || o.selected != 0 || o.origins[0] != ([2]f64{80, 100}) || e.preview != ([2]f64{120, 130}) || e.history.count != 0 {return false}
  if !undo_frame(d, "a-noop-release", false) || !drag_event(d, .Up, 90, 110) {return false}
 case 3:
  if o.dragging || o.selected != 0 || o.origins[0] != ([2]f64{80, 100}) || e.history.count != 0 || e.history.cursor != 0 {return false}
  if !undo_frame(d, "a-cancel-down", false) || !drag_event(d, .Down, 90, 110) {return false}
  window.request_display(d.window)
 case 4:
  if !o.dragging || o.selected != 0 || e.history.count != 0 {return false}
  if !drag_arm(d, "a-cancel-preview", []Sample{{90, 110, clear, 3}, {140, 150, blue, 3}, {380, 120, blue, 3}, {290, 145, white, 3}, {290, 155, clear, 3}}) || !drag_event(d, .Drag, 130, 140) {return false}
 case 5:
  if !o.dragging || e.preview != ([2]f64{120, 130}) || e.history.count != 0 {return false}
  before := d.hooks.focuses
  if !undo_frame(d, "a-focus-loss", false) || !responder(d.window, false) || !bool(d.window.native_state.window->isKeyWindow()) || d.window.native_state.window->firstResponder() == d.window.native_state.view || d.hooks.focuses != before + 1 || d.hooks.focused || e.focused || e.dragging {return false}
  focus_evidence(d, "a-focus-loss", before)
  workspace_sample(d, "a-focus-loss")
  if d.workspace_failed {return false}
 case 6:
  if o.dragging || o.selected != 0 || o.origins[0] != ([2]f64{80, 100}) || e.history.count != 0 || e.history.cursor != 0 {return false}
  if !undo_frame(d, "a-stale-up", false) || !drag_event(d, .Up, 150, 150) {return false}
  window.request_display(d.window)
 case 7:
  if o.dragging || o.selected != 0 || o.origins[0] != ([2]f64{80, 100}) || e.history.count != 0 || e.history.cursor != 0 {return false}
  before := d.hooks.focuses
  if !window.request_focus(d.window) {return false}
  if !e.focused || !d.hooks.focused || d.hooks.focuses != before + 1 || !bool(d.window.native_state.window->isKeyWindow()) || d.window.native_state.window->firstResponder() != d.window.native_state.view {return false}
  focus_evidence(d, "a-refocus", before)
  workspace_sample(d, "a-refocus")
  if d.workspace_failed {return false}
  if !undo_frame(d, "a-refocused-up", false) || !drag_event(d, .Up, 150, 150) {return false}
  window.request_display(d.window)
 case 8:
  if o.dragging || o.selected != 0 || o.origins[0] != ([2]f64{80, 100}) || e.history.count != 0 || e.history.cursor != 0 {return false}
  if !undo_frame(d, "a-repeat-down", false) || !drag_event(d, .Down, 90, 110) {return false}
  window.request_display(d.window)
 case 9:
  if !o.dragging || o.selected != 0 || e.history.count != 0 {return false}
  if !drag_arm(d, "a-repeat-preview", []Sample{{90, 110, clear, 3}, {140, 150, blue, 3}, {380, 120, blue, 3}, {290, 145, white, 3}}) || !drag_event(d, .Drag, 130, 140) {return false}
 case 10:
  if !o.dragging || e.preview != ([2]f64{120, 130}) || e.history.count != 0 {return false}
  if !drag_arm(d, "release", []Sample{{90, 110, clear, 3}, {160, 160, blue, 3}, {380, 120, blue, 3}, {300, 150, white, 3}}) || !drag_event(d, .Up, 150, 150) {return false}
 case 11:
  if o.dragging || o.selected != 0 || o.origins != ([2][2]f64{{140, 140}, {360, 100}}) || e.history.count != 1 || e.history.cursor != 1 {return false}
  entry := editor.entry_at(&e.history, 0)
  if entry.before.origins[0] != ([2]f64{80, 100}) || entry.after != e.document {return false}
  if !undo_begin(d) {return false}
  d.phase = 11
 case 12, 13, 14, 15, 16, 17, 18, 19, 20:
  d.phase -= 8
  if !undo_step(d) {return false}
  d.phase += 8
  if d.option_frame_pending {return true}
 case 21, 22, 23, 24, 25:
  d.phase -= 8
  if !branch_step(d) {return false}
  d.phase += 8
 }
 d.phase += 1
 return true
}
