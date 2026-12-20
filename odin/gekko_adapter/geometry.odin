// Geometry shared by the native paint adapter; editor coordinates remain in world space.
package gekko_adapter

import editor "../editor"
import dg "../../vendor/emaki/odin/diagram"

// Project the current visible connector using the same camera as node painting.
// Reject invalid coordinates instead of submitting partial geometry to the renderer.
connector_points :: proc(e: ^editor.Editor) -> (a, b: [2]f64, ok: bool) {
 if e == nil || e.ticks <= 0 {return {}, {}, false}
 a, b = editor.ports(e)
 scale := f64(e.ticks) / 100
 a = (a + e.offset) * scale
 b = (b + e.offset) * scale
 delta := b - a
 if !dg.is_finite(a.x) || !dg.is_finite(a.y) || !dg.is_finite(b.x) || !dg.is_finite(b.y) ||
    !dg.is_finite(delta.x) || !dg.is_finite(delta.y) {
  return {}, {}, false
 }
 return a, b, true
}

// Project a node's visible box, including an active drag preview.
node_box :: proc(e: ^editor.Editor, id: int) -> (min, max: [2]f64, ok: bool) {
 if e == nil || id < 0 || id >= len(e.document.origins) || e.ticks <= 0 {return {}, {}, false}
 scale := f64(e.ticks) / 100
 min = (editor.visible_origin(e, id) + e.offset) * scale
 max = (editor.visible_origin(e, id) + [2]f64{100, 60} + e.offset) * scale
 if !dg.is_finite(min.x) || !dg.is_finite(min.y) || !dg.is_finite(max.x) || !dg.is_finite(max.y) ||
    max.x <= min.x || max.y <= min.y {
  return {}, {}, false
 }
 return min, max, true
}
