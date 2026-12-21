#+test
package gekko_adapter

import "core:testing"

covers_left_half :: proc(user: rawptr, point: [2]f64) -> bool {return point.x < 100}

// Drawable ratios 1 and 2 and a non-integer ratio must agree with the logical geometry.
@(test)
brush_overlap_matches_pick_across_drawable_ratios :: proc(t: ^testing.T) {
 extent := [2]f64{400, 300}
 ratios := [3]int{1, 2, 3}
 for ratio in ratios {
  pixels := [2]int{400 * ratio, 300 * ratio}
  s, ok := prepare_page_strips({20, 100}, {380, 100}, extent, pixels)
  testing.expect(t, ok)
  if !ok {continue}
  // A point on the route picks it; a point well off the route does not.
  testing.expect(t, page_strips_overlap(s, {200, 100, 200, 100}, extent, pixels))
  testing.expect(t, !page_strips_overlap(s, {200, 200, 200, 200}, extent, pixels))
  // Rectangles use closed overlap and also respect disjoint ranges.
  testing.expect(t, page_strips_overlap(s, {150, 90, 250, 110}, extent, pixels))
  testing.expect(t, !page_strips_overlap(s, {150, 120, 250, 140}, extent, pixels))
  testing.expect(t, !page_strips_overlap(s, {0, 90, 10, 110}, extent, pixels))
  // The overlap center decides whether a node hides this part of the route.
  testing.expect(t, !page_strips_overlap(s, {30, 90, 60, 110}, extent, pixels, nil, covers_left_half))
  testing.expect(t, page_strips_overlap(s, {150, 90, 250, 110}, extent, pixels, nil, covers_left_half))
 }
 // Invalid metrics never hit anything.
 empty := Page_Strips{}
 testing.expect(t, !page_strips_overlap(empty, {0, 0, 10, 10}, extent, {400, 300}))
 s, ok := prepare_page_strips({20, 100}, {380, 100}, extent, {400, 300})
 testing.expect(t, ok)
 nan := 0.0
 nan = nan / nan
 testing.expect(t, !page_strips_overlap(s, {nan, 0, 10, 10}, extent, {400, 300}))
}
