#+build darwin
package smoke

import "core:fmt"
import "core:math"
import editor "../../../editor"

Expected_State :: struct {
 committed, visible: [2][2]f64,
 selected: int,
 dragging: bool,
 ticks: int,
 offset: [2]f64,
 count, cursor: int,
}

check_state :: proc(d: ^Driver) -> bool {
 e := &d.app.editor
 o := &d.observation
 x := Expected_State{committed = {{80, 100}, {360, 100}}, visible = {{80, 100}, {360, 100}}, selected = 0, ticks = 100}
 switch d.phase {
 case 0: x.selected = -1
 case 1, 4, 9: x.dragging = true
 case 2, 5, 10: x.dragging = true; x.visible[0] = {120, 130}
 case 11: x.committed[0] = {140, 140}; x.visible = x.committed; x.count = 1; x.cursor = 1
 case 12, 14: x.count = 1
 case 20: x.count = 1; x.selected = 1
 case 13: x.count = 1; x.dragging = true
 case 15: x.count = 1; x.selected = 1; x.dragging = true
 case 16: x.count = 1; x.selected = 1; x.dragging = true; x.visible[1] = {400, 130}
 case 17, 18: x.count = 1; x.selected = 1
 case 19: x.count = 1; x.cursor = 1; x.selected = 1; x.committed[0] = {140, 140}; x.visible = x.committed
 case 21, 22, 23, 24, 25:
  x.count = 1; x.selected = 1; x.ticks = 120; x.offset = {-20, -137.0 / 6.0}
  if d.phase == 22 || d.phase == 23 {x.dragging = true}
  if d.phase == 23 {x.visible[1] = {400, 140}}
  if d.phase >= 24 {x.committed[1] = {400, 140}; x.visible = x.committed; x.cursor = 1}
 }
 ok := true
 for i in 0..<2 {
  actual_visible := editor.visible_origin(e, i)
  for j in 0..<2 {
   if math.abs(o.origins[i][j] - x.committed[i][j]) > 0.02 || math.abs(e.document.origins[i][j] - x.committed[i][j]) > 0.02 {fmt.eprintln("checkpoint", o.name, "committed", i, j, "expected", x.committed[i][j], "observed", o.origins[i][j], e.document.origins[i][j]); ok = false}
   if math.abs(o.visible[i][j] - x.visible[i][j]) > 0.02 || math.abs(actual_visible[j] - x.visible[i][j]) > 0.02 {fmt.eprintln("checkpoint", o.name, "visible", i, j, "expected", x.visible[i][j], "observed", o.visible[i][j], actual_visible[j]); ok = false}
   if math.abs(o.offset[j] - x.offset[j]) > 0.2 || math.abs(e.offset[j] - x.offset[j]) > 0.2 {fmt.eprintln("checkpoint", o.name, "offset", j, "expected", x.offset[j], "observed", o.offset[j], e.offset[j]); ok = false}
  }
 }
 a, b := editor.ports(e)
 expected_a := x.visible[0] + [2]f64{100, 30}
 expected_b := x.visible[1] + [2]f64{0, 30}
 for j in 0..<2 {
  if math.abs(a[j] - expected_a[j]) > 0.02 || math.abs(b[j] - expected_b[j]) > 0.02 {fmt.eprintln("checkpoint", o.name, "ports expected", expected_a, expected_b, "observed", a, b); ok = false}
 }
 if o.selected != x.selected || e.selected != x.selected {fmt.eprintln("checkpoint", o.name, "selected expected", x.selected, "observed", o.selected, e.selected); ok = false}
 if o.dragging != x.dragging || e.dragging != x.dragging {fmt.eprintln("checkpoint", o.name, "dragging expected", x.dragging, "observed", o.dragging, e.dragging); ok = false}
 if o.ticks != x.ticks || e.ticks != x.ticks {fmt.eprintln("checkpoint", o.name, "ticks expected", x.ticks, "observed", o.ticks, e.ticks); ok = false}
 if e.history.count != x.count {fmt.eprintln("checkpoint", o.name, "history count expected", x.count, "observed", e.history.count); ok = false}
 if e.history.cursor != x.cursor {fmt.eprintln("checkpoint", o.name, "history cursor expected", x.cursor, "observed", e.history.cursor); ok = false}
 if x.count == 1 && e.history.count == 1 {
  entry := editor.entry_at(&e.history, 0)
  before := ([2][2]f64{{80, 100}, {360, 100}})
  after := ([2][2]f64{{140, 140}, {360, 100}})
  if d.phase >= 24 {after = {{80, 100}, {400, 140}}}
  history_matches := true
  for i in 0..<2 {
   for j in 0..<2 {
    if math.abs(entry.before.origins[i][j] - before[i][j]) > 0.02 || math.abs(entry.after.origins[i][j] - after[i][j]) > 0.02 {history_matches = false}
   }
  }
  if !history_matches {
   fmt.eprintln("checkpoint", o.name, "incorrect history pair", entry.before.origins, entry.after.origins)
   ok = false
  }
 }
 return ok
}
