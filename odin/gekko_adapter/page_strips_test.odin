#+test
package gekko_adapter

import "core:testing"

@(test)
page_groups_bound_and_pick :: proc(t: ^testing.T) {
 extent := [2]f64{16384, 16384}
 pixels := [2]int{16384, 16384}
 s, ok := prepare_page_strips({0, 1}, {16384, 8193}, extent, pixels)
 testing.expect(t, ok)
 testing.expect(t, (s.range.past-s.range.first+s.stride-1)/s.stride <= 256)
 p, size, visible := page_strip_box(s, s.range.first, extent, pixels)
 testing.expect(t, visible)
 testing.expect(t, page_strips_hit(s, p+size/2, extent, pixels))
 horizontal, valid := prepare_page_strips({0, 20}, {16384, 20}, extent, pixels)
 testing.expect(t, valid && horizontal.stride == horizontal.range.past-horizontal.range.first)
 _, invalid := prepare_page_strips({0, 0}, {1, 1}, extent, {16385, 1})
 testing.expect(t, !invalid)
}
