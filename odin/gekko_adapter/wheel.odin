package gekko_adapter

import "core:math"
import editor "../editor"
import viewport "../viewport"
import dg "../../vendor/emaki/odin/diagram"

// Convert Gekko's signed line or precise wheel delta into camera ticks.
wheel_ticks :: proc(ticks: int, dy: f64, precise: bool) -> (int, bool) {
 if ticks <= 0 || !dg.is_finite(dy) || dy == 0 {return 0, false}
 delta := dy
 if !precise {delta *= 16}
 delta = clamp(delta, -4096, 4096)
 requested := f64(ticks) * math.exp(0.0015 * delta)
 return int(math.round(clamp(requested, 0, 400000))), true
}

// Fractional target belongs to one host and is committed only after checked zoom.
Wheel_State :: struct {
 active: bool,
 target: f64,
 precise: bool,
 ticks: int,
 offset: [2]f64,
}

wheel_apply :: proc(s: ^Wheel_State, e: ^editor.Editor, point: [2]f64, dy: f64, precise: bool) -> bool {
 if !dg.is_finite(dy) || !dg.is_finite(point.x) || !dg.is_finite(point.y) || !e.focused || e.dragging {
  s^ = {}; return false
 }
 if dy == 0 {return false}
 target := f64(e.ticks)
 if s.active && s.ticks == e.ticks && s.offset == e.offset && s.precise == precise {target = s.target}
 delta := dy
 if !precise {delta *= 16}
 delta = clamp(delta, -4096, 4096)
 target = clamp(target * math.exp(0.0015 * delta), f64(viewport.MIN_TICKS), f64(viewport.MAX_TICKS))
 old_ticks, old_offset := e.ticks, e.offset
 if !editor.zoom(e, point, int(math.round(target))) {s^ = {}; return false}
 s^ = {true, target, precise, e.ticks, e.offset}
 return e.ticks != old_ticks || e.offset != old_offset
}
