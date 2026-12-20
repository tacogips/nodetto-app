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
