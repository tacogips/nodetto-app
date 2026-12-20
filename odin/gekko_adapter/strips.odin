package gekko_adapter

import "core:math"
import dg "../../vendor/emaki/odin/diagram"

// Strip_Range describes the major-axis pixel candidates after whole-band culling.
Strip_Range :: struct {
 first, past: int,
 major: int,
 start, delta: [2]f64,
 half_width: f64,
}

// prepare_strips rejects invalid metrics and over-capacity visible segments.
// A completely offscreen band is culled before the capacity check.
prepare_strips :: proc(a, b, extent: [2]f64, pixels: [2]int) -> (r: Strip_Range, ok: bool) {
 for v in a {if !dg.is_finite(v) {return {}, false}}
 for v in b {if !dg.is_finite(v) {return {}, false}}
 for i in 0..<2 {if !dg.is_finite(extent[i]) || extent[i] <= 0 || pixels[i] <= 0 {return {}, false}}
 d := b-a
 if !dg.is_finite(d.x) || !dg.is_finite(d.y) {return {}, false}
 major := 0
 if abs(d.y) > abs(d.x) {major = 1}
 minor := 1-major
 if d[major] == 0 {return {}, true}
 start, finish := a, b
 if start[major] > finish[major] {start, finish = finish, start}
 delta := finish-start
 slope := delta[minor]/delta[major]
 half := 2*math.sqrt(1+slope*slope)
 if !dg.is_finite(half) {return {}, false}
 lo, hi := max(start[major], 0), min(finish[major], extent[major])
 if lo >= hi {return {}, true}
 n := pixels[major]
 first := int(clamp(math.ceil(lo/extent[major]*f64(n)-0.5), 0, f64(n)))
 past := int(clamp(math.ceil(hi/extent[major]*f64(n)-0.5), 0, f64(n)))
 if first == past {return {}, true}
 c0 := start[minor] + (((f64(first)+0.5)/f64(n)*extent[major]-start[major])/delta[major])*delta[minor]
 c1 := start[minor] + (((f64(past-1)+0.5)/f64(n)*extent[major]-start[major])/delta[major])*delta[minor]
 lower, upper := min(c0,c1)-half, max(c0,c1)+half
 if !dg.is_finite(lower) || !dg.is_finite(upper) {return {}, false}
 if upper <= 0 || lower >= extent[minor] {return {}, true}
 if past-first > 8192 {return {}, false}
 return {first, past, major, start, delta, half}, true
}

// strip_box returns a drawable-clipped rectangle for one prepared candidate.
strip_box :: proc(r: Strip_Range, i: int, extent: [2]f64, pixels: [2]int) -> (pos, size: [2]f64, visible: bool) {
 if i < r.first || i >= r.past {return {}, {}, false}
 major := r.major
 minor := 1-major
 step := extent[major]/f64(pixels[major])
 center := (f64(i)+0.5)*step
 v := r.start[minor] + (center-r.start[major])/r.delta[major]*r.delta[minor]
 lower := max(v-r.half_width, 0)
 upper := min(v+r.half_width, extent[minor])
 if upper <= lower {return {}, {}, false}
 pos[major], size[major] = f64(i)*step, step
 pos[minor], size[minor] = lower, upper-lower
 return pos, size, true
}
