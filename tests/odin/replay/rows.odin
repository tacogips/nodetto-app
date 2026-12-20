package main

import "core:math"
import q "../../../vendor/gekko/vendor/raven/quint-odin"
import typed "./typed"

Replay_Point :: struct {x, y: f64}
Replay_Logical_Point :: struct {x, y: i64}
Replay_Document :: struct {a, b: Replay_Point}
Replay_Pair :: struct {before, after: Replay_Document}
Replay_Fraction :: struct {value: f64}
Replay_Input :: struct {kind: string, x, y: i64, valid: bool, zoom, limit: i64, deny, edge: bool}
Replay_Gesture :: struct {active: bool, node: i64, down, origin: Replay_Point, logical_down: Replay_Logical_Point}
Replay_Camera :: struct {ticks: i64, x, y: Replay_Fraction}
Replay_Pairs :: struct {items: [1000]Replay_Pair, count: int}
Replay_Row :: struct {
 input: Replay_Input,
 doc, visible, previous: Replay_Document,
 pairs, previous_pairs: Replay_Pairs,
 cursor, capacity, limit, selection, previous_cursor, previous_capacity: i64,
 focus: bool,
 gesture: Replay_Gesture,
 camera: Replay_Camera,
 port, port_b: Replay_Point,
 status: string,
 redraw: bool,
 attempts: i64,
 anchor_x, anchor_y: Replay_Fraction,
}

row_int :: proc(r: q.Record, key: string, out: ^i64) -> bool {
 n, err := typed.decode_i64(q.field_value(r, key), context.allocator); if err != nil {return false}; out^ = n; return true
}
row_bool :: proc(r: q.Record, key: string, out: ^bool) -> bool {
 b, err := typed.decode_bool(q.field_value(r, key), context.allocator); if err != nil {return false}; out^ = b; return true
}
row_string :: proc(r: q.Record, key: string, out: ^string) -> bool {
 v, err := typed.decode_string(q.field_value(r, key), context.allocator); if err != nil {return false}; out^ = v; return true
}
row_object :: proc(r: q.Record, key: string) -> (q.Record, bool) {
 v, err := q.expect_record(q.field_value(r, key)); return v, err == nil
}
row_point :: proc(r: q.Record, key: string, out: ^Replay_Point) -> bool {
 v, ok := row_object(r, key); if !ok || q.require_exact_fields(v, {"x", "y"}) != nil {return false}
 x, y: Replay_Fraction
 if !row_fraction(v, "x", &x) || !row_fraction(v, "y", &y) {return false}
 out^ = {x.value, y.value}; return true
}
row_logical_point :: proc(r: q.Record, key: string, out: ^Replay_Logical_Point) -> bool {
 v, err := typed.decode_LogicalPoint(q.field_value(r, key), context.allocator); if err != nil {return false}
 out^ = {v.x, v.y}; return true
}
row_document :: proc(r: q.Record, key: string, out: ^Replay_Document) -> bool {
 v, ok := row_object(r, key); if !ok || q.require_exact_fields(v, {"a", "b"}) != nil {return false}
 return row_point(v, "a", &out.a) && row_point(v, "b", &out.b)
}
row_big_int :: proc(r: q.Record, key: string) -> (string, bool) {
 v, err := q.expect_big(q.field_value(r, key)); return string(v), err == nil
}
fraction_mantissa :: proc(s: string) -> (f64, int) {
 n := min(len(s), 17)
 m: f64
 for i in 0..<n {m = m * 10 + f64(s[i] - '0')}
 for _ in 1..<n {m /= 10}
 return m, len(s)
}
row_fraction :: proc(r: q.Record, key: string, out: ^Replay_Fraction) -> bool {
 o, ok := row_object(r, key); if !ok {return false}
 if q.require_exact_fields(o, {"n", "d"}) != nil {return false}
 n, n_ok := row_big_int(o, "n"); d, d_ok := row_big_int(o, "d")
 if !n_ok || !d_ok || d == "0" || d[0] == '-' {return false}
 negative := n[0] == '-'; if negative {n = n[1:]}
 if n == "0" {out.value = 0; return true}
 nm, nd := fraction_mantissa(n); dm, dd := fraction_mantissa(d)
 exponent := nd - dd
 if exponent > 308 || exponent < -324 {return false}
 result := nm / dm * math.pow(10, f64(exponent))
 if negative {result = -result}
 if math.is_nan(result) || math.is_inf(result, 0) {return false}
 out.value = result
 return true
}
row_pairs :: proc(r: q.Record, key: string, out: ^Replay_Pairs) -> bool {
 list, err := q.expect_list(q.field_value(r, key)); if err != nil || len(list) > len(out.items) {return false}
 out.count = len(list)
 for item, i in list {
  pair, e := q.expect_record(item); if e != nil || q.require_exact_fields(pair, {"before", "after"}) != nil {return false}
  if !row_document(pair, "before", &out.items[i].before) || !row_document(pair, "after", &out.items[i].after) {return false}
 }
 return true
}
decode_row :: proc(r: q.Record, out: ^Replay_Row) -> bool {
 action, action_err := typed.decode_action(r, context.allocator); if action_err != nil {return false}
 input, ok := row_object(r, "input"); if !ok {return false}
 _ = action
 gesture, g_ok := row_object(r, "gesture"); if !g_ok {return false}
 camera, c_ok := row_object(r, "camera"); if !c_ok || q.require_exact_fields(camera, {"ticks", "x", "y"}) != nil {return false}
 if q.require_exact_fields(gesture, {"active", "node", "down", "logicalDown", "origin"}) != nil {return false}
 return row_string(input, "kind", &out.input.kind) && row_int(input, "x", &out.input.x) &&
  row_int(input, "y", &out.input.y) && row_bool(input, "valid", &out.input.valid) &&
  row_int(input, "zoom", &out.input.zoom) && row_int(input, "limit", &out.input.limit) && row_bool(input, "deny", &out.input.deny) && row_bool(input, "edge", &out.input.edge) &&
  row_document(r, "doc", &out.doc) && row_document(r, "visible", &out.visible) && row_document(r, "previous", &out.previous) &&
  row_pairs(r, "pairs", &out.pairs) && row_pairs(r, "previousPairs", &out.previous_pairs) &&
  row_int(r, "cursor", &out.cursor) && row_int(r, "capacity", &out.capacity) && row_int(r, "limit", &out.limit) &&
  row_int(r, "previousCursor", &out.previous_cursor) && row_int(r, "previousCapacity", &out.previous_capacity) &&
  row_bool(r, "focus", &out.focus) && row_int(r, "selection", &out.selection) &&
  row_bool(gesture, "active", &out.gesture.active) && row_int(gesture, "node", &out.gesture.node) &&
  row_point(gesture, "down", &out.gesture.down) && row_logical_point(gesture, "logicalDown", &out.gesture.logical_down) && row_point(gesture, "origin", &out.gesture.origin) &&
  row_int(camera, "ticks", &out.camera.ticks) && row_fraction(camera, "x", &out.camera.x) && row_fraction(camera, "y", &out.camera.y) &&
  row_point(r, "port", &out.port) && row_point(r, "portB", &out.port_b) &&
  row_string(r, "status", &out.status) && row_bool(r, "redraw", &out.redraw) && row_int(r, "attempts", &out.attempts) &&
  row_fraction(r, "anchorX", &out.anchor_x) && row_fraction(r, "anchorY", &out.anchor_y)
}
