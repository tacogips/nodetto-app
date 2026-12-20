#+test
package main

import "core:math"
import "core:testing"
import ed "../../../odin/editor"
import adapter "../../../odin/gekko_adapter"

check_projection :: proc(t: ^testing.T, e: ^ed.Editor, origin: [2]f64) {
 lo, hi, ok := adapter.node_box(e, 0)
 testing.expect(t, ok && lo == origin && hi == origin + [2]f64{100, 60})
 lo, hi, ok = adapter.node_box(e, 1)
 testing.expect(t, ok && lo == [2]f64{360, 100} && hi == [2]f64{460, 160})
 a, b, valid := adapter.connector_points(e)
 expected_a := origin + [2]f64{100, 30}
 expected_b := [2]f64{360, 130}
 testing.expect(t, valid && a == expected_a && b == expected_b)
 for factor in 1..=2 {
  pixels := [2]int{800 * factor, 600 * factor}
  strips, prepared := adapter.prepare_strips(a, b, {800, 600}, pixels)
  testing.expect(t, prepared && strips.first == int(a.x * f64(factor)) && strips.past == int(b.x * f64(factor)))
  slope := (b.y-a.y)/(b.x-a.x)
  half := 2 * math.sqrt(1+slope*slope)
  for i in strips.first..<strips.past {
   pos, size, visible := adapter.strip_box(strips, i, {800, 600}, pixels)
   x := f64(i)/f64(factor)
   center := a.y + (x + 0.5/f64(factor) - a.x)*slope
   testing.expect(t, visible && math.abs(pos.x-x) < 1e-8 && math.abs(pos.y-(center-half)) < 1e-8 &&
    math.abs(size.x-1/f64(factor)) < 1e-8 && math.abs(size.y-2*half) < 1e-8)
  }
 }
}

@(test)
zoom_clamps_inverse_projection :: proc(t: ^testing.T) {
 e := ed.init(context.allocator, 1000)
 defer ed.destroy(&e)
 testing.expect(t, ed.zoom(&e, {-26, 58}, 200))
 testing.expect(t, ed.zoom(&e, {74, 126}, 1200))
 testing.expect(t, e.ticks == 800 && math.abs(e.offset.x + 59.0/4) < 1e-8 && math.abs(e.offset.y + 305.0/4) < 1e-8)
 testing.expect(t, ed.zoom(&e, {74, 126}, 1))
 testing.expect(t, e.ticks == 10 && math.abs(e.offset.x - 716) < 1e-8 && math.abs(e.offset.y - 1168) < 1e-8)

 // The cursor projects to world (24, 92). Probe all four sides through
 // begin's production inverse projection and rectangular hit test.
 e.document.origins[0] = {24, 92}
 e.document.origins[1] = {1000, 1000}
 testing.expect(t, ed.begin(&e, {74.1, 126.1}))
 ed.cancel(&e)
 testing.expect(t, !ed.begin(&e, {73.9, 126.1}))
 testing.expect(t, !ed.begin(&e, {74.1, 125.9}))
 testing.expect(t, ed.begin(&e, {83.9, 131.9}))
 ed.cancel(&e)
 testing.expect(t, !ed.begin(&e, {84.1, 131.9}))
 testing.expect(t, !ed.begin(&e, {83.9, 132.1}))
}

@(test)
projection_and_backing_scale :: proc(t: ^testing.T) {
 e := ed.init(context.allocator, 1000)
 defer ed.destroy(&e)
 check_projection(t, &e, {80, 100})
 _ = adapter.route(&e, {.Pointer_Down, {90, 110}, 0, false})
 _ = adapter.route(&e, {.Pointer_Move, {130, 140}, 0, false})
 check_projection(t, &e, {120, 130})
 _ = adapter.route(&e, {.Pointer_Up, {150, 150}, 0, false})
 check_projection(t, &e, {140, 140})
 testing.expect(t, adapter.route(&e, {.Undo, {}, 0, false}))
 check_projection(t, &e, {80, 100})
 testing.expect(t, adapter.route(&e, {.Redo, {}, 0, false}))
 check_projection(t, &e, {140, 140})
 testing.expect(t, e.ticks == 100 && e.offset == [2]f64{0, 0})

 _ = adapter.route(&e, {.Pointer_Down, {150, 150}, 0, false})
 _ = adapter.route(&e, {.Pointer_Move, {170, 170}, 0, false})
 testing.expect(t, !adapter.route(&e, {.Pointer_Move, {math.QNAN_F64, 0}, 0, false}))
 check_projection(t, &e, {160, 160})
 _ = adapter.route(&e, {.Pointer_Up, {math.QNAN_F64, 0}, 0, false})
 check_projection(t, &e, {140, 140})
 testing.expect(t, !e.dragging)
 _ = adapter.route(&e, {.Pointer_Down, {150, 150}, 0, false})
 _ = adapter.route(&e, {.Pointer_Up, {-10, -10}, 0, false})
 testing.expect(t, e.document.origins[0] == [2]f64{-20, -20})
 testing.expect(t, adapter.route(&e, {.Undo, {}, 0, false}))
 check_projection(t, &e, {140, 140})
 _ = adapter.route(&e, {.Pointer_Down, {700, 500}, 0, false})
 testing.expect(t, e.selected == -1 && !e.dragging)
 check_projection(t, &e, {140, 140})
}
