#+feature dynamic-literals
package main

import "base:runtime"
import "core:math"
import "core:fmt"
import "core:os"
import "core:strconv"
import ed "../../../odin/editor"
import adapter "../../../odin/gekko_adapter"
import q "../../../vendor/gekko/vendor/raven/quint-odin"

Gate :: struct {inner: runtime.Allocator, denied: bool, calls: int}

allocate :: proc(data: rawptr, mode: runtime.Allocator_Mode, size, alignment: int,
                 old: rawptr, old_size: int, loc := #caller_location) -> ([]byte, runtime.Allocator_Error) {
	g := (^Gate)(data)
	#partial switch mode {
	case .Alloc, .Alloc_Non_Zeroed, .Resize, .Resize_Non_Zeroed:
		g.calls += 1
		if g.denied {return nil, .Out_Of_Memory}
	}
	return g.inner.procedure(g.inner.data, mode, size, alignment, old, old_size, loc)
}

State :: struct {
 editor: ed.Editor, gate: Gate, result: ed.Result, ready: bool, grabbed: bool,
 status: string, redraw: bool, previous: ed.Document, previous_pairs: [1000]ed.Entry,
 previous_count, previous_cursor, previous_capacity: int, anchor: [2]f64,
}

apply :: proc(s: ^State, input: Replay_Input, index: int) -> bool {
 if index == 0 {
  if input.kind != "init" || input.limit < 0 || input.limit > ed.MAX_HISTORY_LIMIT || input.zoom != 100 {return false}
  s.gate.inner = context.allocator
  s.editor = ed.init({procedure=allocate, data=&s.gate}, int(input.limit))
  s.ready = true
  s.status = "initialized"
  s.previous = s.editor.document
  return true
 }
 if !s.ready || input.kind == "init" {return false}
 e := &s.editor
 s.previous = e.document
 s.previous_count, s.previous_cursor, s.previous_capacity = e.history.count, e.history.cursor, len(e.history.slots)
 for i in 0..<e.history.count {s.previous_pairs[i] = ed.entry_at(&e.history, i)}
 s.anchor = [2]f64{f64(input.x), f64(input.y)} / (f64(e.ticks) / 100) - e.offset
 s.gate.denied, s.gate.calls = input.deny, 0
 s.result, s.grabbed = {}, false
 s.status, s.redraw = "unchanged", false
 point := [2]f64{f64(input.x), f64(input.y)}
 invalid := [2]f64{math.QNAN_F64, math.QNAN_F64}
 switch input.kind {
 case "down":
  was_dragging := e.dragging
  s.redraw = adapter.route(e, {kind = .Pointer_Down, point = point if input.valid else invalid, edge_hit = input.edge})
  s.grabbed = !was_dragging && e.dragging
  if s.grabbed {s.status = "grabbed"}
 case "move":
  s.redraw = ed.move(e, point if input.valid else invalid)
 case "up":
  s.result = ed.finish(e, point if input.valid else invalid)
 case "undo": s.result = ed.travel(e, .Undo)
 case "redo": s.result = ed.travel(e, .Redo)
 case "blur":
  s.redraw = e.dragging && e.preview != e.original
  ed.blur(e)
 case "focus": ed.focus(e)
 case "zoom":
  s.redraw = ed.zoom(e, point if input.valid else invalid, int(input.zoom))
 case "limit":
  if input.valid {
   old_limit, old_first, old_selection := e.history.limit, e.history.first, e.selected
   accepted := ed.set_history_limit(e, int(input.limit))
   in_range := input.limit >= 0 && input.limit <= ed.MAX_HISTORY_LIMIT
   if accepted != in_range {return false}
   if !in_range {
    if e.history.limit != old_limit || e.history.first != old_first ||
       e.history.count != s.previous_count || e.history.cursor != s.previous_cursor ||
       len(e.history.slots) != s.previous_capacity || e.document != s.previous ||
       e.selected != old_selection {return false}
    for i in 0..<s.previous_count {
     if ed.entry_at(&e.history, i) != s.previous_pairs[i] {return false}
    }
   }
  }
 case: return false
 }
 if input.kind == "up" || input.kind == "undo" || input.kind == "redo" {
  s.redraw = s.result.redraw
  switch s.result.outcome {
  case .No_Change: s.status = "unchanged"
  case .Applied: s.status = "applied"
  case .Invalid_Input: s.status = "invalid"
  case .Out_Of_Memory: s.status = "out_of_memory"
  }
 }
 return true
}

point_equal :: proc(a: [2]f64, b: Replay_Logical_Point) -> bool {
 return !math.is_nan(a.x) && !math.is_inf(a.x, 0) && !math.is_nan(a.y) && !math.is_inf(a.y, 0) && math.abs(a.x - f64(b.x)) <= 1e-8 && math.abs(a.y - f64(b.y)) <= 1e-8
}
world_equal :: proc(a: [2]f64, b: Replay_Point) -> bool {
 return !math.is_nan(a.x) && !math.is_inf(a.x, 0) && !math.is_nan(a.y) && !math.is_inf(a.y, 0) && math.abs(a.x - b.x) <= 1e-8 && math.abs(a.y - b.y) <= 1e-8
}
doc_equal :: proc(a: ed.Document, b: Replay_Document) -> bool {
 return world_equal(a.origins[0], b.a) && world_equal(a.origins[1], b.b)
}
compare :: proc(s: ^State, r: ^Replay_Row) -> string {
 e := &s.editor
 if !doc_equal(s.previous, r.previous) {return "previous"}
 if s.previous_count != r.previous_pairs.count {return "previousPairs.count"}
 for i in 0..<s.previous_count {
  if !doc_equal(s.previous_pairs[i].before, r.previous_pairs.items[i].before) {return "previousPairs.before"}
  if !doc_equal(s.previous_pairs[i].after, r.previous_pairs.items[i].after) {return "previousPairs.after"}
 }
 if s.previous_cursor != int(r.previous_cursor) {return "previousCursor"}
 if s.previous_capacity != int(r.previous_capacity) {return "previousCapacity"}
 if s.status != r.status {return "status"}
 if s.redraw != r.redraw {return "redraw"}
 if math.is_nan(s.anchor.x) || math.is_inf(s.anchor.x, 0) || math.abs(s.anchor.x - r.anchor_x.value) > 1e-8 {return "anchorX"}
 if math.is_nan(s.anchor.y) || math.is_inf(s.anchor.y, 0) || math.abs(s.anchor.y - r.anchor_y.value) > 1e-8 {return "anchorY"}
 if !doc_equal(e.document, r.doc) {return "doc"}
 if !world_equal(ed.visible_origin(e, 0), r.visible.a) {return "visible.a"}
 if !world_equal(ed.visible_origin(e, 1), r.visible.b) {return "visible.b"}
 a, b := ed.ports(e)
 if !world_equal(a, r.port) {return "port"}
 if !world_equal(b, r.port_b) {return "portB"}
 if e.ticks != int(r.camera.ticks) {return "camera.ticks"}
 if math.is_nan(e.offset.x) || math.is_inf(e.offset.x, 0) || math.abs(e.offset.x - r.camera.x.value) > 1e-8 {return "camera.x"}
 if math.is_nan(e.offset.y) || math.is_inf(e.offset.y, 0) || math.abs(e.offset.y - r.camera.y.value) > 1e-8 {return "camera.y"}
 if e.focused != r.focus {return "focus"}
 selection := 3 if e.selected == ed.EDGE_SELECTION else e.selected + 1
 if selection != int(r.selection) {return "selection"}
 if e.dragging != r.gesture.active {return "gesture.active"}
 if e.dragging {
  if e.selected + 1 != int(r.gesture.node) {return "gesture.node"}
  if !point_equal(e.press, r.gesture.logical_down) {return "gesture.logicalDown"}
  if !world_equal(e.original, r.gesture.origin) {return "gesture.origin"}
  down := e.press / (f64(e.ticks)/100) - e.offset
  if !world_equal(down, r.gesture.down) {return "gesture.down"}
 }
 h := &e.history
 if h.count != r.pairs.count {return "pairs.count"}
 for i in 0..<h.count {
  pair := ed.entry_at(h, i)
  if !doc_equal(pair.before, r.pairs.items[i].before) {return "pairs.before"}
  if !doc_equal(pair.after, r.pairs.items[i].after) {return "pairs.after"}
 }
 if h.cursor != int(r.cursor) {return "cursor"}
 if len(h.slots) != int(r.capacity) {return "capacity"}
 if h.limit != int(r.limit) {return "limit"}
 if s.gate.calls != int(r.attempts) {return "attempts"}
 return ""
}

replay :: proc(s: ^State, path: string, expected_count: int) -> bool {
 file, open_err := os.open(path)
 if open_err != nil {return false}
 defer os.close(file)
 size, size_err := os.file_size(file)
 if size_err != nil || size < 0 || size > 16 * 1024 * 1024 {return false}
 // Read at most one byte beyond the budget, even if the file grows after stat.
 buffer := make([]byte, 16 * 1024 * 1024 + 1)
 defer delete(buffer)
 used := 0
 for used < len(buffer) {
  n, err := os.read(file, buffer[used:])
  used += n
  if err == .EOF {break}
  if err != nil || n == 0 {return false}
 }
 if used < int(size) || used > 16 * 1024 * 1024 {return false}
 bytes := buffer[:used]
 trace: q.Trace
 if q.parse_trace(&trace, bytes, context.allocator) != nil {return false}
 defer q.destroy_trace(&trace)
 if expected_count < 1 || expected_count > 10000 || len(trace.states) != expected_count {return false}
 for item, index in trace.states {
  row, err := q.expect_record(item)
  if err != nil {return false}
  decoded: Replay_Row
  if !decode_row(row, &decoded) || !apply(s, decoded.input, index) {fmt.eprintf("%s: step %d: decode or input\n", path, index); return false}
  field := compare(s, &decoded)
  if field != "" {fmt.eprintf("%s: step %d: %s\n", path, index, field); return false}
 }
 return true
}

main :: proc() {
 if len(os.args) != 3 {os.exit(2)}
 expected_count, valid := strconv.parse_int(os.args[1], 10)
 if !valid || expected_count < 1 || expected_count > 10000 {os.exit(2)}
 s: State
 ok := replay(&s, os.args[2], expected_count)
 if s.ready {ed.destroy(&s.editor)}
 if !ok {os.exit(1)}
}
