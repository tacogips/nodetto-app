package gekko_adapter

import "core:math"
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
