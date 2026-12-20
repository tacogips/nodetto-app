#+build darwin
package smoke

import "core:fmt"
import "core:math"
import window "../../../../vendor/gekko/window"

// Project independently chosen world-space interior points into logical view space.
branch_point :: proc(d: ^Driver, x, y: f64) -> [2]f64 {
 e := &d.app.editor
 scale := f64(e.ticks) / 100
 return {(x + e.offset.x) * scale, (y + e.offset.y) * scale}
}

branch_project :: proc(d: ^Driver, name: string, x, y: f64) -> [2]f64 {
 if name == "zoom" {return {(x - 20) * 1.2, (y - 137.0 / 6.0) * 1.2}}
 return branch_point(d, x, y)
}

branch_bgra :: proc(d: ^Driver, name: string, moved: bool) -> bool {
 blue := [4]u8{204, 128, 77, 255}
 clear := [4]u8{20, 20, 20, 255}
 a := branch_project(d, name, 100, 120)
 old_b := branch_project(d, name, 380, 120)
 new_b := branch_project(d, name, 420, 180)
 m := d.observation.metrics
 if m.width <= 0 || m.height <= 0 {return false}
 samples := [3]Sample{{int(math.floor(a.x * f64(m.pixel_w) / m.width)), int(math.floor(a.y * f64(m.pixel_h) / m.height)), blue, 3}, {int(math.floor(old_b.x * f64(m.pixel_w) / m.width)), int(math.floor(old_b.y * f64(m.pixel_h) / m.height)), blue, 3}, {int(math.floor(new_b.x * f64(m.pixel_w) / m.width)), int(math.floor(new_b.y * f64(m.pixel_h) / m.height)), clear, 3}}
 if moved {
  samples[1].bgra = clear
  samples[2].bgra = blue
 }
 copy(d.samples[:], samples[:])
 connector := branch_project(d, name, 290, 130)
 vacated := branch_project(d, name, 290, 150)
 if moved {connector, vacated = vacated, connector}
 d.samples[3] = {int(math.floor(connector.x * f64(m.pixel_w) / m.width)), int(math.floor(connector.y * f64(m.pixel_h) / m.height)), {230, 230, 230, 255}, 3}
 d.samples[4] = {int(math.floor(vacated.x * f64(m.pixel_w) / m.width)), int(math.floor(vacated.y * f64(m.pixel_h) / m.height)), clear, 3}
 return arm(&d.observation, name, d.samples[:5])
}

// Arm the predicted zoom landmarks before delivering input.
zoom_samples :: proc(d: ^Driver) -> bool {
 o := &d.observation
 if !branch_bgra(d, "zoom", false) {return false}
 m := o.metrics
 d.samples[5] = {int(math.floor(380 * f64(m.pixel_w) / m.width)), int(math.floor(120 * f64(m.pixel_h) / m.height)), {20, 20, 20, 255}, 3}
 o.samples = d.samples[:6]
 return true
}

branch_matches :: proc(origins, expected: [2][2]f64) -> bool {
 for i in 0..<2 {
  for j in 0..<2 {
   if math.abs(origins[i][j] - expected[i][j]) > 0.01 {return false}
  }
 }
 return true
}

branch_step :: proc(d: ^Driver) -> bool {
 e := &d.app.editor
 o := &d.observation
 original := [2][2]f64{{80, 100}, {360, 100}}
 moved := [2][2]f64{{80, 100}, {400, 140}}
 switch d.phase {
 case 13:
  if o.origins != original || o.ticks != e.ticks || o.offset != e.offset || e.history.cursor != 0 {return false}
  p := branch_point(d, 370, 110)
  if !branch_bgra(d, "branch-down", false) || !drag_event(d, .Down, p.x, p.y) {return false}
  // B is already selected, so starting its drag need not invalidate the view.
  // Still capture the settled state before sending the next input.
  window.request_display(d.window)
 case 14:
  if !o.dragging || o.selected != 1 {return false}
  p := branch_point(d, 410, 150)
  if !branch_bgra(d, "branch-preview", true) || !drag_event(d, .Drag, p.x, p.y) {return false}
 case 15:
  if !o.dragging || o.origins != original || (math.abs(e.preview.x - 400) > 0.01 || math.abs(e.preview.y - 140) > 0.01) {return false}
  p := branch_point(d, 410, 150)
  if !branch_bgra(d, "branch-release", true) || !drag_event(d, .Up, p.x, p.y) {return false}
 case 16:
  if o.dragging || !branch_matches(o.origins, moved) || e.history.count != 1 || e.history.cursor != 1 {return false}
  if !branch_bgra(d, "branch-exhausted-redo", true) || !undo_key(d, true) {return false}
  window.request_display(d.window)
 case 17:
  if o.dragging || !branch_matches(o.origins, moved) || e.history.count != 1 || e.history.cursor != 1 {return false}
  fmt.println("smoke: zoom, branch edit and exhausted redo passed")
  d.initial_ok = true
 }
 return true
}
