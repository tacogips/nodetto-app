// Geometry shared by the native paint adapter; editor coordinates remain in world space.
package gekko_adapter

import "core:math"
import editor "../editor"
import dg "../../vendor/emaki/odin/diagram"
import paths "../../vendor/gekko/paths"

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

// Require an exposed drawable pixel near the query as well as the path hit.
connector_hit :: proc(e: ^editor.Editor, point, extent: [2]f64, pixels: [2]int) -> bool {
 for v in point {if !dg.is_finite(v) {return false}}
 a, b, ok := connector_points(e)
 if !ok {return false}
 vertices := [2]paths.Point{a, b}
 if !paths.hit_polyline_stroke(vertices[:], point, 6) {return false}
 strips, valid := prepare_strips(a, b, extent, pixels)
 if !valid {return false}
 node_min, node_max: [2][2]f64
 for id in 0..<2 {
  lo, hi, good := node_box(e, id)
  if !good {return false}
  for axis in 0..<2 {
   node_min[id][axis] = f64(f32(lo[axis]))
   node_max[id][axis] = node_min[id][axis] + f64(f32(hi[axis]-lo[axis]))
  }
 }
 major := strips.major
 minor := 1-major
 step := extent[major]/f64(pixels[major])
 first := int(clamp(math.ceil((point[major]-6)/step-0.5), f64(strips.first), f64(strips.past)))
 past := int(clamp(math.floor((point[major]+6)/step-0.5)+1, f64(strips.first), f64(strips.past)))
 for i in first..<past {
  pos, size, visible := strip_box(strips, i, extent, pixels)
  if !visible {continue}
  lo, hi: [2]f64
  for axis in 0..<2 {
   lo[axis] = f64(f32(pos[axis]))
   hi[axis] = lo[axis]+f64(f32(size[axis]))
  }
  minor_step := extent[minor]/f64(pixels[minor])
  low := int(clamp(math.ceil((point[minor]-6)/minor_step-0.5), 0, f64(pixels[minor])))
  high := int(clamp(math.floor((point[minor]+6)/minor_step-0.5)+1, 0, f64(pixels[minor])))
  for j in low..<high {
   c: [2]f64
   c[major], c[minor] = (f64(i)+0.5)*step, (f64(j)+0.5)*minor_step
   if c.x < lo.x || c.x >= hi.x || c.y < lo.y || c.y >= hi.y {continue}
   d := c-point
   if d.x*d.x+d.y*d.y > 36 {continue}
   covered := false
   for id in 0..<2 {
    if c.x >= node_min[id].x && c.x < node_max[id].x && c.y >= node_min[id].y && c.y < node_max[id].y {covered = true}
   }
   if !covered {return true}
  }
 }
 return false
}
