package page_test

import "core:testing"
import adapter "../../../odin/gekko_adapter"

// Exercise enough distinct visible connectors to exceed the old 8198-quad budget.
@(test)
dense_page_strip_bounds_and_pick :: proc(t: ^testing.T) {
 extent := [2]f64{1024, 1024}
 pixels := [2]int{1024, 1024}
 total := 0
 for edge in 0..<40 {
  y := f64(edge)
  strips, ok := adapter.prepare_page_strips({0, y}, {1023, 700+y}, extent, pixels)
  testing.expect(t, ok)
  if !ok {return}
  visible_count := 0
  for i := strips.range.first; i < strips.range.past; i += strips.stride {
   pos, size, visible := adapter.page_strip_box(strips, i, extent, pixels)
   if !visible {continue}
   visible_count += 1
   testing.expect(t, pos.x >= 0 && pos.y >= 0 && pos.x+size.x <= extent.x && pos.y+size.y <= extent.y)
   testing.expect(t, adapter.page_strips_hit(strips, pos+size/2, extent, pixels))
  }
  testing.expect(t, visible_count > 0)
  total += visible_count
 }
 testing.expect(t, total > 8198)
}

@(test)
page_strips_drawable_limit :: proc(t: ^testing.T) {
 extent := [2]f64{16384, 16384}
 pixels := [2]int{16384, 16384}
 strips, ok := adapter.prepare_page_strips({0, 1}, {16384, 8193}, extent, pixels)
 testing.expect(t, ok)
 if !ok {return}
 testing.expect(t, (strips.range.past-strips.range.first+strips.stride-1)/strips.stride <= 256)
 for i := strips.range.first; i < strips.range.past; i += strips.stride {
  pos, size, visible := adapter.page_strip_box(strips, i, extent, pixels)
  if !visible {continue}
  testing.expect(t, pos.x >= 0 && pos.y >= 0 && pos.x+size.x <= extent.x && pos.y+size.y <= extent.y)
  testing.expect(t, adapter.page_strips_hit(strips, pos+size/2, extent, pixels))
 }
 _, invalid := adapter.prepare_page_strips({0, 0}, {1, 1}, extent, {16385, 1})
 testing.expect(t, !invalid)
}
