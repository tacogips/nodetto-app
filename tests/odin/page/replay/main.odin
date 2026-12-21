package main

import "core:bytes"
import "core:encoding/json"
import "core:fmt"
import "core:os"
import document "../../../../odin/document"
import editor "../../../../odin/editor"
import q "../../../../vendor/gekko/vendor/raven/quint-odin"

check :: proc(name: string, step: int, field: string, want, got: $T) -> bool {
 if want != got {fmt.eprintf("%s step %d: mismatch %s: expected %v, actual %v\n", name, step, field, want, got); return false}
 return true
}
compare_doc :: proc(name: string, step: int, field: string, value: json.Value, doc: ^document.Owned_Document) -> bool {
 row, ok := value.(q.Row); if !ok {fmt.eprintf("%s step %d: mismatch %s: expected object\n", name, step, field); return false}
 if !check(name, step, fmt.tprintf("%s.document_id", field), "d", doc.snapshot.document_id) || !check(name, step, fmt.tprintf("%s.node_count", field), 3, len(doc.snapshot.nodes)) {return false}
 ids := [3]string{"a", "b", "c"}
 for id in ids {
  expected, valid := q.integer(row[id]); if !valid {fmt.eprintf("%s step %d: mismatch %s.%s: expected integer\n", name, step, field, id); return false}
  found := false
  for node in doc.snapshot.nodes {if node.id == id {
   if found || !check(name, step, fmt.tprintf("%s.%s", field, id), f64(expected), node.origin.x) || !check(name, step, fmt.tprintf("%s.%s.y", field, id), f64(0), node.origin.y) || !check(name, step, fmt.tprintf("%s.%s.page", field, id), ("q" if id == "c" else "p"), node.page_id) {return false}
   found = true
  }}
  if !found {fmt.eprintf("%s step %d: mismatch %s.%s: missing ID\n", name, step, field, id); return false}
 }
 return true
}
compare :: proc(name: string, step: int, expected: q.Row, s: ^Session, result: string) -> bool {
 e := &s.controller
 scene, scene_ok := editor.page_scene(e)
 if !scene_ok {fmt.eprintf("%s step %d: mismatch scene: cannot project page\n", name, step); return false}
 doc_map, mapped := expected["doc"].(q.Row)
 if !mapped {fmt.eprintf("%s step %d: mismatch scene.nodes: expected document map\n", name, step); return false}
 // The model's document keys are stable IDs; c belongs to the other page.
 if !check(name, step, "scene.nodes.count", len(doc_map)-1, len(scene.elements)) {return false}
 for id in doc_map {
  if id == "c" {continue}
  matches := 0
  for element in scene.elements {if element.id == id {
   matches += 1
   x, valid := q.integer(doc_map[id]); if !valid {fmt.eprintf("%s step %d: mismatch scene.nodes.%s.x: expected integer\n", name, step, id); return false}
   if editor.page_dragging(e) && editor.page_selected(e, id) {
    preview, preview_ok := q.integer(expected["preview"]); if !preview_ok {return false}; x = preview
   }
   if !check(name, step, fmt.tprintf("scene.nodes.%s.x", id), f64(x), element.x) || !check(name, step, fmt.tprintf("scene.nodes.%s.y", id), f64(0), element.y) {return false}
  }}
  if !check(name, step, fmt.tprintf("scene.nodes.%s", id), 1, matches) {return false}
 }
 if !check(name, step, "scene.connectors.count", 1, len(scene.connectors)) {return false}
 connectors := 0
 for edge in scene.connectors {if edge.id == "ab" {connectors += 1}}
 if !check(name, step, "scene.connectors.ab", 1, connectors) {return false}
 disk, ok := document.source_open(s.directory, "source.jsonl"); if !ok {fmt.eprintf("%s step %d: mismatch disk: cannot open\n", name, step); return false}
 defer document.source_close(&disk)
 if !compare_doc(name, step, "doc", expected["doc"], &e.content) || !compare_doc(name, step, "saved", expected["saved"], &disk.doc) || !compare_doc(name, step, "baseline", expected["baseline"], &s.source.doc) {return false}
 doc_row, dok := expected["doc"].(q.Row); saved_row, saved_ok := expected["baseline"].(q.Row)
 if !dok || !saved_ok {return false}
 dirty := false
 ids := [3]string{"a", "b", "c"}
 for id in ids {
  a, aok := q.integer(doc_row[id]); b, bok := q.integer(saved_row[id])
  if !aok || !bok {fmt.eprintf("%s step %d: mismatch dirty.%s: expected integer\n", name, step, id); return false}
  if a != b {dirty = true}
 }
 if !check(name, step, "dirty", dirty, !bytes.equal(e.content.snapshot.bytes, s.source.doc.snapshot.bytes)) {return false}
 stale, stale_ok := expected["stale"].(bool)
 if !stale_ok || !check(name, step, "stale", stale, !document.source_same_stat(s.source.identity, disk.identity)) {return false}
 keys := [4]string{"cursor", "count", "press", "original"}
 gesture_captured := node_gesture(e)
 for key in keys {
  want, valid := q.integer(expected[key]); if !valid {fmt.eprintf("%s step %d: mismatch %s: expected integer\n", name, step, key); return false}
  // Press and original are meaningful only while a node gesture is live.
  if (key == "press" || key == "original") && !gesture_captured {continue}
  got: i64
  switch key {case "cursor": got = i64(e.history_cursor); case "count": got = i64(e.history_count); case "press": got = i64(e.press.x); case "original": got = i64(e.movers[0].original.x)}
  if !check(name, step, key, want, got) {return false}
 }
 preview, valid := q.integer(expected["preview"]); if !valid {return false}
 if gesture_captured {
  visible := e.movers[0].original.x
  if editor.page_dragging(e) {visible = e.movers[0].preview.x}
  if !check(name, step, "preview", f64(preview), visible) {return false}
 }
 focused, fok := expected["focused"].(bool); captured, cok := expected["captured"].(bool); selected, sok := expected["selected"].(string); want_result, rok := expected["result"].(string)
 if !fok || !cok || !sok || !rok {fmt.eprintf("%s step %d: mismatch state: malformed fields\n", name, step); return false}
 chosen := ""
 if len(e.selection) == 1 {chosen = e.selection[0]} else if len(e.selection) > 1 {chosen = "many"}
 return check(name, step, "focused", focused, e.focused) && check(name, step, "captured", captured, gesture_captured) && check(name, step, "selected", selected, chosen) && check(name, step, "result", want_result, result)
}

// The single-node model treats an empty press as an uncaptured gesture.
node_gesture :: proc(e: ^editor.Page_Controller) -> bool {
 return e.gesture == .Move && len(e.movers) > 0
}
main :: proc() {
 if len(os.args) != 2 {fmt.eprintln("usage: replay interchange.json"); os.exit(2)}
 bytes, err := os.read_entire_file(os.args[1], context.allocator); if err != nil {fmt.eprintln(err); os.exit(1)}
 defer delete(bytes)
 root, parse_err := json.parse(bytes, .JSON, true); if parse_err != nil {fmt.eprintln(parse_err); os.exit(1)}
 defer json.destroy_value(root)
 obj, ok := root.(q.Row); if !ok {os.exit(1)}
 traces, valid := obj["traces"].(json.Array); if !valid || len(traces) == 0 {os.exit(1)}
 for item in traces {
  trace, tok := item.(q.Row); if !tok {os.exit(1)}
  name, named := trace["name"].(string); steps, has := trace["steps"].(json.Array); if !named || !has || len(steps) == 0 {os.exit(1)}
  session, started := session_begin(); if !started {fmt.eprintf("%s: session initialization failed\n", name); os.exit(1)}
  for step_item, index in steps {
   step, valid_step := step_item.(q.Row); if !valid_step {os.exit(1)}
   action, aok := step["action"].(q.Row); expected, eok := step["expected"].(q.Row); if !aok || !eok {os.exit(1)}
   op, ook := action["op"].(string); if !ook || (index == 0 && op != "init") || (index > 0 && op == "init") {os.exit(1)}
   result, applied := session_apply(&session, action); if !applied {fmt.eprintf("%s step %d: malformed action\n", name, index); os.exit(1)}
   if !compare(name, index, expected, &session, result) {os.exit(1)}
  }
  session_close(&session)
 }
 fmt.printf("Replayed %d traces\n", len(traces))
}
