#+test
package gekko_adapter

import "core:testing"

@(test)
strip_capacity_after_culling :: proc(t: ^testing.T) {
 r, ok := prepare_strips({0, -20}, {8193, -20}, {8193, 100}, {8193, 100})
 testing.expect(t, ok && r.past == r.first)
 _, overflow_ok := prepare_strips({0, 50}, {8193, 50}, {8193, 100}, {8193, 100})
 testing.expect(t, !overflow_ok)
 r, ok = prepare_strips({0, 50}, {8192, 50}, {8192, 100}, {8192, 100})
 testing.expect(t, ok && r.past-r.first == 8192)
 r, ok = prepare_strips({8192, 50}, {0, 50}, {8192, 100}, {8192, 100})
 testing.expect(t, ok && r.past-r.first == 8192)
}

@(test)
strip_culling_edges_and_crossings :: proc(t: ^testing.T) {
 values := [?]f64{-10, -2, 402}
 for minor in values {
  r, ok := prepare_strips({0, minor}, {8193, minor}, {9000, 400}, {9000, 400})
  testing.expect(t, ok && r.first == r.past)
  r, ok = prepare_strips({minor, 0}, {minor, 8193}, {400, 9000}, {400, 9000})
  testing.expect(t, ok && r.first == r.past)
 }
 _, ok := prepare_strips({0, -10}, {8193, 410}, {9000, 400}, {9000, 400})
 testing.expect(t, !ok)
 _, ok = prepare_strips({0, 410}, {8193, -10}, {9000, 400}, {9000, 400})
 testing.expect(t, !ok)
}

@(test)
strip_rejects_invalid_metrics :: proc(t: ^testing.T) {
 _, ok := prepare_strips({0, 0}, {10, 10}, {0, 100}, {100, 100})
 testing.expect(t, !ok)
 _, ok = prepare_strips({0, 0}, {10, 10}, {100, 100}, {0, 100})
 testing.expect(t, !ok)
 r, valid := prepare_strips({5, 5}, {5, 5}, {100, 100}, {100, 100})
 testing.expect(t, valid && r.first == r.past)
}

@(test)
strip_box_clips_and_rejects_outside_candidates :: proc(t: ^testing.T) {
 extent := [2]f64{10, 10}
 pixels := [2]int{10, 10}
 r, ok := prepare_strips({0, 1}, {10, 1}, extent, pixels)
 testing.expect(t, ok)
 pos, size, visible := strip_box(r, 0, extent, pixels)
 testing.expect(t, visible && pos == [2]f64{0, 0} && size == [2]f64{1, 3})
 _, _, visible = strip_box(r, r.past, extent, pixels)
 testing.expect(t, !visible)
}

@(test)
strip_box_clips_upper_edge_on_both_axes :: proc(t: ^testing.T) {
 extent := [2]f64{10, 10}
 pixels := [2]int{10, 10}
 horizontal, ok := prepare_strips({0, 9}, {10, 9}, extent, pixels)
 testing.expect(t, ok)
 pos, size, visible := strip_box(horizontal, 9, extent, pixels)
 testing.expect(t, visible && pos == [2]f64{9, 7} && size == [2]f64{1, 3})
 vertical, vertical_ok := prepare_strips({9, 0}, {9, 10}, extent, pixels)
 testing.expect(t, vertical_ok)
 pos, size, visible = strip_box(vertical, 9, extent, pixels)
 testing.expect(t, visible && pos == [2]f64{7, 9} && size == [2]f64{3, 1})
 _, _, visible = strip_box(vertical, vertical.first-1, extent, pixels)
 testing.expect(t, !visible)
}

@(test)
strip_boxes_are_independent_of_endpoint_order :: proc(t: ^testing.T) {
 extent := [2]f64{20, 20}
 pixels := [2]int{20, 20}
 endpoints := [?][2][2]f64{
  {{1, 2}, {19, 15}},
  {{2, 19}, {15, 1}},
  {{18, 2}, {3, 19}},
 }
 for pair in endpoints {
  forward, ok := prepare_strips(pair[0], pair[1], extent, pixels)
  reverse, reverse_ok := prepare_strips(pair[1], pair[0], extent, pixels)
  testing.expect(t, ok && reverse_ok)
  testing.expect(t, forward.first == reverse.first && forward.past == reverse.past)
  for i in forward.first..<forward.past {
   pos, size, visible := strip_box(forward, i, extent, pixels)
   reverse_pos, reverse_size, reverse_visible := strip_box(reverse, i, extent, pixels)
   testing.expect(t, visible == reverse_visible && pos == reverse_pos && size == reverse_size)
  }
 }
}

@(test)
strip_boxes_respect_fractional_pixel_scale :: proc(t: ^testing.T) {
 extent := [2]f64{10, 10}
 pixels := [2]int{20, 20}
 r, ok := prepare_strips({0, 5}, {10, 5}, extent, pixels)
 testing.expect(t, ok && r.past-r.first == 20)
 pos, size, visible := strip_box(r, 19, extent, pixels)
 testing.expect(t, visible && pos == [2]f64{9.5, 3} && size == [2]f64{0.5, 4})
}

@(test)
strip_capacity_accepts_exact_limit :: proc(t: ^testing.T) {
 extent := [2]f64{8192, 10}
 pixels := [2]int{8192, 10}
 r, ok := prepare_strips({0, 5}, {8192, 5}, extent, pixels)
 testing.expect(t, ok && r.past-r.first == 8192)
 pos, size, visible := strip_box(r, r.past-1, extent, pixels)
 testing.expect(t, visible && pos == [2]f64{8191, 3} && size == [2]f64{1, 4})
}

@(test)
strip_candidates_clip_major_axis_to_drawable :: proc(t: ^testing.T) {
 extent := [2]f64{10, 10}
 pixels := [2]int{10, 10}
 r, ok := prepare_strips({-100, 5}, {100, 5}, extent, pixels)
 testing.expect(t, ok && r.first == 0 && r.past == 10)
 pos, size, visible := strip_box(r, r.first, extent, pixels)
 testing.expect(t, visible && pos == [2]f64{0, 3} && size == [2]f64{1, 4})
 pos, size, visible = strip_box(r, r.past-1, extent, pixels)
 testing.expect(t, visible && pos == [2]f64{9, 3} && size == [2]f64{1, 4})
}

@(test)
vertical_strip_candidates_clip_to_drawable :: proc(t: ^testing.T) {
 extent := [2]f64{10, 10}
 pixels := [2]int{10, 10}
 r, ok := prepare_strips({5, -100}, {5, 100}, extent, pixels)
 testing.expect(t, ok && r.major == 1 && r.first == 0 && r.past == 10)
 pos, size, visible := strip_box(r, r.first, extent, pixels)
 testing.expect(t, visible && pos == [2]f64{3, 0} && size == [2]f64{4, 1})
 pos, size, visible = strip_box(r, r.past-1, extent, pixels)
 testing.expect(t, visible && pos == [2]f64{3, 9} && size == [2]f64{4, 1})
}
