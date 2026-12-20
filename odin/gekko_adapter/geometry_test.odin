#+test
package gekko_adapter

import "core:testing"
import "core:math"
import editor "../editor"

@(test)
projects_live_connector :: proc(t: ^testing.T) {
 e := editor.init()
 defer editor.destroy(&e)
 testing.expect(t, editor.begin(&e, {90, 110}))
 testing.expect(t, editor.move(&e, {130, 140}))
 a, b, ok := connector_points(&e)
 testing.expect(t, ok && a == [2]f64{220, 160} && b == [2]f64{360, 130})
 e.offset = {10, -5}
 e.ticks = 200
 a, b, ok = connector_points(&e)
 testing.expect(t, ok && a == [2]f64{460, 310} && b == [2]f64{740, 250})
 e.offset.x = math.QNAN_F64
 _, _, ok = connector_points(&e)
 testing.expect(t, !ok)
}

@(test)
rejects_invalid_camera :: proc(t: ^testing.T) {
 _, _, ok := connector_points(nil)
 testing.expect(t, !ok)
 e := editor.init()
 defer editor.destroy(&e)
 e.ticks = 0
 _, _, ok = connector_points(&e)
 testing.expect(t, !ok)
 e.ticks = 100
 e.offset.y = math.QNAN_F64
 _, _, ok = connector_points(&e)
 testing.expect(t, !ok)
}

@(test)
projects_node_preview :: proc(t: ^testing.T) {
 e := editor.init()
 defer editor.destroy(&e)
 editor.begin(&e, {90, 110})
 editor.move(&e, {130, 140})
 min, max, ok := node_box(&e, 0)
 testing.expect(t, ok && min == [2]f64{120, 130} && max == [2]f64{220, 190})
 _, _, ok = node_box(&e, 2)
 testing.expect(t, !ok)
}

@(test)
rejects_overflowing_connector_delta :: proc(t: ^testing.T) {
 e := editor.init()
 defer editor.destroy(&e)
 e.document.origins[0] = {-1e308, 0}
 e.document.origins[1] = {1e308, 0}
 _, _, ok := connector_points(&e)
 testing.expect(t, !ok)
}

@(test)
rejects_collapsed_node_projection :: proc(t: ^testing.T) {
 e := editor.init()
 defer editor.destroy(&e)
 e.document.origins[0] = {1e308, 0}
 _, _, ok := node_box(&e, 0)
 testing.expect(t, !ok)
}

@(test)
connector_picking_uses_visible_pixels :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 10)
 defer editor.destroy(&e)
 extent := [2]f64{800, 600}
 pixels := [2]int{800, 600}
 values := [3]f64{130, 132, 136}
 for y in values {
  testing.expect(t, connector_hit(&e, {270, y}, extent, pixels))
 }
 testing.expect(t, !connector_hit(&e, {270, 136.01}, extent, pixels))
 testing.expect(t, !connector_hit(&e, {270, 130}, {}, {}))
 e.document.origins[0] = {360, 100}
 e.ticks = 10
 e.offset = {3240, 1170}
 testing.expect(t, !connector_hit(&e, {365, 134}, extent, pixels))
 testing.expect(t, !connector_hit(&e, {365, 134}, extent, {1600, 1200}))
 e.document.origins[0] = {400, 180}
 e.ticks = 100
 e.offset = {}
 testing.expect(t, connector_hit(&e, {420, 164}, extent, pixels))
 testing.expect(t, !connector_hit(&e, {500.5, 210}, extent, pixels))
}

@(test)
connector_picking_tracks_move_undo_and_camera :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 10)
 defer editor.destroy(&e)
 extent := [2]f64{800, 600}
 pixels := [2]int{1600, 1200}
 testing.expect(t, editor.begin(&e, {90, 110}))
 testing.expect(t, editor.move(&e, {130, 150}))
 a, b, ok := connector_points(&e)
 testing.expect(t, ok && connector_hit(&e, (a+b)/2, extent, pixels))
 testing.expect(t, editor.release(&e, {130, 150}))
 testing.expect(t, editor.undo(&e))
 testing.expect(t, editor.zoom(&e, {250, 150}, 150))
 e.offset += [2]f64{10, 5}
 a, b, ok = connector_points(&e)
 testing.expect(t, ok && connector_hit(&e, (a+b)/2, extent, pixels))
}
