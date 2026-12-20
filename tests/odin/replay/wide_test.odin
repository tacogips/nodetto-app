#+feature dynamic-literals

package main

import "core:math"
import "core:testing"
import q "../../../vendor/gekko/vendor/raven/quint-odin"

@(test)
wide_fraction_constants :: proc(t: ^testing.T) {
 cases := [?]struct {n, d: string, expected: f64} {
  {"10000000000000000000000000000000000000000", "20000000000000000000000000000000000000000", 0.5},
  {"-30000000000000000000000000000000000000000", "40000000000000000000000000000000000000000", -0.75},
 }
 for c in cases {
  obj := q.Record{{"n", q.Big_Int(c.n)}, {"d", q.Big_Int(c.d)}}
  row := q.Record{{"x", obj}}
  result: Replay_Fraction
  testing.expect(t, row_fraction(row, "x", &result))
  testing.expect(t, math.abs(result.value - c.expected) < 1e-8)
 }
}

@(test)
wide_world_point :: proc(t: ^testing.T) {
 x := q.Record{{"n", q.Big_Int("12000000000000000000000000000000000000000")}, {"d", q.Big_Int("10000000000000000000000000000000000000000")}}
 y := q.Record{{"n", q.Big_Int("-30000000000000000000000000000000000000000")}, {"d", q.Big_Int("40000000000000000000000000000000000000000")}}
 point := q.Record{{"x", x}, {"y", y}}
 row := q.Record{{"point", point}}
 result: Replay_Point
 testing.expect(t, row_point(row, "point", &result))
 testing.expect(t, math.abs(result.x - 1.2) < 1e-8 && math.abs(result.y + 0.75) < 1e-8)
 testing.expect(t, world_equal([2]f64{1.2, -0.75}, result))
 testing.expect(t, !world_equal([2]f64{1.2 / 24, -0.75 / 24}, result))
}
