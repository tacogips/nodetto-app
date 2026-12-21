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
 return prepare_strip_range(a, b, extent, pixels, 8192)
}

prepare_strip_range :: proc(a, b, extent: [2]f64, pixels: [2]int, limit: int) -> (r: Strip_Range, ok: bool) {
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
 if past-first > limit {return {}, false}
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

// Loaded pages group visible samples into at most 256 clipped envelopes.
Page_Strips :: struct { range: Strip_Range, stride: int }

prepare_page_strips :: proc(a, b, extent: [2]f64, pixels: [2]int) -> (Page_Strips, bool) {
 for n in pixels {if n < 1 || n > 16384 {return {}, false}}
 r, ok := prepare_strip_range(a, b, extent, pixels, 16384)
 if !ok {return {}, false}
 count := r.past-r.first
 stride := max(1, (count+255)/256)
 if r.delta[1-r.major] == 0 && count > 0 {stride = count}
 return {r, stride}, true
}

page_strip_box :: proc(s: Page_Strips, first: int, extent: [2]f64, pixels: [2]int) -> (pos, size: [2]f64, visible: bool) {
 if s.stride <= 0 || first < s.range.first || first >= s.range.past {return {}, {}, false}
 last := min(first+s.stride, s.range.past)
 lo := [2]f64{extent.x, extent.y}
 hi: [2]f64
 found := false
 for i in first..<last {
  p, z, ok := strip_box(s.range, i, extent, pixels)
  if !ok {continue}
  for axis in 0..<2 {lo[axis] = min(lo[axis], p[axis]); hi[axis] = max(hi[axis], p[axis]+z[axis])}
  found = true
 }
 if !found {return {}, {}, false}
 return lo, hi-lo, true
}

// Overlap of a query rectangle (x0, y0, x1, y1) with the painted strip boxes.
// A degenerate query is a point and follows the half-open picking rule. A
// rectangle uses the closed overlap and skips boxes whose overlap center is
// covered by a node, so only the exposed route can be brushed.
page_strips_overlap :: proc(s: Page_Strips, query: [4]f64, extent: [2]f64, pixels: [2]int, user: rawptr = nil, covered: proc(user: rawptr, point: [2]f64) -> bool = nil) -> bool {
 if s.stride <= 0 {return false}
 for v in query {if !dg.is_finite(v) {return false}}
 if query[0] == query[2] && query[1] == query[3] {return page_strips_hit(s, {query[0], query[1]}, extent, pixels)}
 for i := s.range.first; i < s.range.past; i += s.stride {
  p, z, visible := page_strip_box(s, i, extent, pixels)
  if !visible {continue}
  box := dg.World_Rect{p.x, p.y, p.x+z.x, p.y+z.y}
  if !dg.rect_intersects(box, dg.World_Rect{query[0], query[1], query[2], query[3]}) {continue}
  center := [2]f64{(max(box.min_x, query[0]) + min(box.max_x, query[2])) / 2, (max(box.min_y, query[1]) + min(box.max_y, query[3])) / 2}
  if covered != nil && covered(user, center) {continue}
  return true
 }
 return false
}

// The same rectangles used for painting are used for picking.
page_strips_hit :: proc(s: Page_Strips, point, extent: [2]f64, pixels: [2]int) -> bool {
 if s.stride <= 0 {return false}
 for i := s.range.first; i < s.range.past; i += s.stride {
  p, z, visible := page_strip_box(s, i, extent, pixels)
  if visible && point.x >= p.x && point.y >= p.y && point.x < p.x+z.x && point.y < p.y+z.y {return true}
 }
 return false
}
