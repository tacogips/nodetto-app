package main

import "core:encoding/json"
import "core:fmt"
import "core:os"
import "core:slice"
import "core:strings"
import dg "../../../../vendor/emaki/odin/diagram"
import hc "../../../../vendor/emaki/odin/history_cursor"
import document "../../../../odin/document"
import editor "../../../../odin/editor"

// Replay of Quint/ITF traces through the production page controller. Only the
// inputs of each action reach the controller; every field the model predicts is
// compared with the controller state afterwards.

OPAQUE :: `{"kind":"element","id":"o","page":"p","type":"future","data":{"x":1,"y":2}}`
SOURCE :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" +
 `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" +
 `{"kind":"page","id":"q","name":"Q","pageKind":"freeform"}` + "\n" +
 `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":10,"height":10}}` + "\n" +
 `{"kind":"element","id":"b","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":20,"y":0,"width":10,"height":10}}` + "\n" +
 `{"kind":"element","id":"c","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":40,"y":0,"width":10,"height":10}}` + "\n" +
 `{"kind":"element","id":"d","page":"q","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":10,"height":10}}` + "\n" +
 `{"kind":"element","id":"e","page":"p","type":"edge.generic","semantic":{"from":"a","to":"c"}}` + "\n" +
 OPAQUE

Row :: json.Object

// The route is the band of half-width 1 around the horizontal line between the
// node centers. This mirrors the model; the host geometry is checked natively.
route_probe :: proc(user: rawptr, scene: dg.Diagram_Doc, edge: document.Connector, query: [4]f64) -> bool {
 c := (^editor.Page_Controller)(user)
 scale := f64(c.ticks) / 100
 from, to: [2]f64
 for el in scene.elements {
  if el.id == edge.from_id {from = {el.x + el.w/2, el.y + el.h/2}}
  if el.id == edge.to_id {to = {el.x + el.w/2, el.y + el.h/2}}
 }
 x0, x1 := query[0]/scale - c.offset.x, query[2]/scale - c.offset.x
 y0, y1 := query[1]/scale - c.offset.y, query[3]/scale - c.offset.y
 return x0 <= max(from.x, to.x) && x1 >= min(from.x, to.x) && y0 <= from.y + 1 && y1 >= from.y - 1
}

Session :: struct {
 c: editor.Page_Controller,
 live: bool,
}

mismatch :: proc(name: string, step: int, field: string, want, got: $T) -> bool {
 if want != got {fmt.eprintf("%s step %d: mismatch %s: expected %v, actual %v\n", name, step, field, want, got); return false}
 return true
}

as_int :: proc(v: json.Value) -> (i64, bool) {
 n, ok := v.(i64)
 return n, ok
}

get_int :: proc(row: Row, key: string) -> (i64, bool) {return as_int(row[key])}

start :: proc(s: ^Session, limit, zoom: i64) -> bool {
 if s.live {editor.page_destroy(&s.c)}
 c, ok := editor.page_init(transmute([]byte)string(SOURCE), "p")
 if !ok {return false}
 s.c, s.live = c, true
 s.c.ticks = int(zoom)
 s.c.history_limit = int(limit)
 s.c.probe_user = &s.c
 s.c.edge_probe = route_probe
 return true
}

apply :: proc(s: ^Session, action: Row) -> (result: string, ok: bool) {
 op, op_ok := action["op"].(string)
 if !op_ok {return}
 c := &s.c
 yes :: proc(v: bool) -> string {return "ok" if v else "rejected"}
 switch op {
 case "init":
  limit, lok := get_int(action, "limit"); zoom, zok := get_int(action, "zoom")
  if !lok || !zok || !start(s, limit, zoom) {return}
  return "init", true
 case "down", "drag", "up":
  x, xok := get_int(action, "x"); y, yok := get_int(action, "y")
  if !xok || !yok {return}
  point := [2]f64{f64(x), f64(y)}
  switch op {
  case "down":
   shift, _ := action["shift"].(bool)
   gate := c.focused && c.gesture == .None
   editor.page_begin(c, point, shift)
   return yes(gate), true
  case "drag": return yes(editor.page_move(c, point)), true
  case:
   accepted := editor.page_release(c, point)
   c.fail_reserve = false
   return yes(accepted), true
  }
 case "blur": editor.page_blur(c); return "ok", true
 case "focus": editor.page_focus(c); return "ok", true
 case "escape": return yes(editor.page_escape(c)), true
 case "selectall": return yes(editor.page_select_all(c)), true
 case "undo": return yes(editor.page_undo(c)), true
 case "redo": return yes(editor.page_redo(c)), true
 case "failnext": c.fail_reserve = true; return "ok", true
 }
 return
}

node_x :: proc(c: ^editor.Page_Controller, id: string) -> (f64, bool) {
 for n in c.content.snapshot.nodes {
  if n.id == id {
   if n.origin.y != 0 {return 0, false}
   return n.origin.x, true
  }
 }
 return 0, false
}

gesture_name :: proc(g: editor.Gesture) -> string {
 switch g {
 case .None: return "none"
 case .Press: return "press"
 case .Move: return "move"
 case .Brush: return "brush"
 }
 return ""
}

compare_doc :: proc(name: string, step: int, label: string, want: json.Value, c: ^editor.Page_Controller) -> bool {
 row, ok := want.(Row)
 if !ok {fmt.eprintf("%s step %d: mismatch %s: expected object\n", name, step, label); return false}
 ids := [4]string{"a", "b", "c", "d"}
 for id in ids {
  expected, eok := get_int(row, id)
  actual, aok := node_x(c, id)
  if !eok || !aok {fmt.eprintf("%s step %d: mismatch %s.%s: missing coordinate\n", name, step, label, id); return false}
  if !mismatch(name, step, fmt.tprintf("%s.%s", label, id), f64(expected), actual) {return false}
 }
 return true
}

compare :: proc(name: string, step: int, expected: Row, s: ^Session, result: string) -> bool {
 c := &s.c
 want_result, rok := expected["result"].(string)
 if !rok || !mismatch(name, step, "result", want_result, result) {return false}
 // Membership as a sorted list of stable IDs.
 got := make([dynamic]string, context.temp_allocator)
 for id in c.selection {append(&got, id)}
 slice.sort(got[:])
 want_list, lok := expected["sel"].(json.Array)
 if !lok {return false}
 if !mismatch(name, step, "sel.count", len(want_list), len(got)) {return false}
 for item, i in want_list {
  id, iok := item.(string)
  if !iok || !mismatch(name, step, fmt.tprintf("sel[%d]", i), id, got[i]) {return false}
 }
 gesture, gok := expected["gesture"].(string)
 if !gok || !mismatch(name, step, "gesture", gesture, gesture_name(c.gesture)) {return false}
 latched, lat_ok := expected["latched"].(bool)
 focused, fok := expected["focused"].(bool)
 if !lat_ok || !fok || !mismatch(name, step, "latched", latched, c.latched) || !mismatch(name, step, "focused", focused, c.focused) {return false}
 cursor, cok := get_int(expected, "cursor"); count, nok := get_int(expected, "count")
 if !cok || !nok || !mismatch(name, step, "cursor", int(cursor), c.history_cursor) || !mismatch(name, step, "count", int(count), c.history_count) {return false}
 // Committed document positions, including the node on the other page.
 if !compare_doc(name, step, "doc", expected["doc"], c) {return false}
 // The visible scene shows the live preview; routes follow the same scene.
 scene, sok := editor.page_scene(c)
 if !sok {return false}
 prev, pok := expected["prev"].(Row)
 if !pok {return false}
 centers: [2]f64
 for el in scene.elements {
  want, wok := get_int(prev, el.id)
  if !wok || !mismatch(name, step, fmt.tprintf("prev.%s", el.id), f64(want), el.x) || !mismatch(name, step, fmt.tprintf("prev.%s.y", el.id), 0.0, el.y) {return false}
  if el.id == "a" {centers[0] = el.x + el.w/2}
  if el.id == "c" {centers[1] = el.x + el.w/2}
 }
 if !mismatch(name, step, "scene.count", 3, len(scene.elements)) || !mismatch(name, step, "scene.edges", 1, len(scene.connectors)) {return false}
 route, rtok := expected["route"].(json.Array)
 if !rtok || len(route) != 2 {return false}
 for i in 0..<2 {
  want, wok := as_int(route[i])
  if !wok || !mismatch(name, step, fmt.tprintf("route[%d]", i), f64(want), centers[i]) {return false}
 }
 // Brush rectangle, present only while a latched brush is live.
 rect, active := editor.page_brush(c)
 brush, has_brush := expected["brush"].(json.Array)
 if !mismatch(name, step, "brush.active", has_brush, active) {return false}
 if has_brush {
  if len(brush) != 4 {return false}
  for i in 0..<4 {
   want, wok := as_int(brush[i])
   if !wok || !mismatch(name, step, fmt.tprintf("brush[%d]", i), f64(want), rect[i]) {return false}
  }
 }
 // History stack contents, oldest first.
 entries, eok := expected["hist"].(json.Array)
 if !eok || !mismatch(name, step, "hist.count", len(entries), c.history_count) {return false}
 for entry, i in entries {
  row, rowok := entry.(Row)
  if !rowok {return false}
  batch := &c.history[hc.slot(len(c.history), c.history_first, i)]
  for field in ([2]string{"before", "after"}) {
   doc, dok := row[field].(Row)
   if !dok {return false}
   seen := 0
   for item in batch.items {
    want, wok := get_int(doc, item.node_id)
    got := item.before_origin.x if field == "before" else item.after_origin.x
    if !wok || !mismatch(name, step, fmt.tprintf("hist[%d].%s.%s", i, field, item.node_id), f64(want), got) {return false}
    seen += 1
   }
   // Every changed ID is stored and nothing else: the entry is the whole batch.
   changed := 0
   for id in ([3]string{"a", "b", "c"}) {
    a, aok := get_int(row["before"].(Row), id); b, bok := get_int(row["after"].(Row), id)
    if aok && bok && a != b {changed += 1}
   }
   if !mismatch(name, step, fmt.tprintf("hist[%d].items", i), changed, seen) {return false}
  }
 }
 if !strings.contains(string(c.content.snapshot.bytes), OPAQUE) {fmt.eprintf("%s step %d: mismatch opaque record not preserved\n", name, step); return false}
 return true
}

main :: proc() {
 if len(os.args) != 2 {fmt.eprintln("usage: replay interchange.json"); os.exit(2)}
 data, err := os.read_entire_file(os.args[1], context.allocator)
 if err != nil {fmt.eprintln(err); os.exit(1)}
 defer delete(data)
 root, parse_err := json.parse(data, .JSON, true)
 if parse_err != nil {fmt.eprintln(parse_err); os.exit(1)}
 defer json.destroy_value(root)
 obj, ok := root.(Row)
 if !ok {os.exit(1)}
 traces, valid := obj["traces"].(json.Array)
 if !valid || len(traces) == 0 {os.exit(1)}
 total := 0
 for item in traces {
  trace, tok := item.(Row)
  if !tok {os.exit(1)}
  name, named := trace["name"].(string)
  steps, has := trace["steps"].(json.Array)
  if !named || !has || len(steps) == 0 {os.exit(1)}
  session: Session
  for step_item, index in steps {
   step, step_ok := step_item.(Row)
   if !step_ok {os.exit(1)}
   action, aok := step["action"].(Row); expected, eok := step["expected"].(Row)
   if !aok || !eok {os.exit(1)}
   op, op_ok := action["op"].(string)
   if !op_ok || (index == 0 && op != "init") || (index > 0 && op == "init") {os.exit(1)}
   result, applied := apply(&session, action)
   if !applied {fmt.eprintf("%s step %d: malformed action\n", name, index); os.exit(1)}
   if !compare(name, index, expected, &session, result) {os.exit(1)}
   total += 1
   free_all(context.temp_allocator)
  }
  if session.live {editor.page_destroy(&session.c)}
 }
 fmt.printf("Replayed %d traces, %d steps\n", len(traces), total)
}
