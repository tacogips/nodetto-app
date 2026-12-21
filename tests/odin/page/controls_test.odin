package page_test

import "core:testing"
import document "../../../odin/document"
import editor "../../../odin/editor"

// Hit testing follows the drawn node order when two nodes overlap.
@(test)
page_overlap_selects_topmost_node :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"back","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":10,"height":10}}` + "\n" + `{"kind":"element","id":"front","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":10,"height":10}}`
 e, ok := editor.page_init(transmute([]byte)string(input), "p")
 testing.expect(t, ok)
 if !ok {return}
 defer editor.page_destroy(&e)
 testing.expect(t, editor.page_begin(&e, {5, 5}) && editor.page_selected(&e, "front"))
 testing.expect(t, editor.page_release(&e, {15, 5}))
 testing.expect(t, e.content.snapshot.nodes[0].origin == [2]f64{0, 0})
 testing.expect(t, e.content.snapshot.nodes[1].id == "front" && e.content.snapshot.nodes[1].origin == [2]f64{10, 0})
 testing.expect(t, editor.page_undo(&e) && string(e.content.snapshot.bytes) == input)
}

// A wrong stable ID must be rejected without changing the pristine snapshot.
@(test)
wrong_id_rejects :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":5,"height":5}}`
 data: string = input
 doc, ok := document.parse(transmute([]byte)data)
 testing.expect(t, ok, "step 0: pristine document must parse")
 if !ok {return}
 defer document.destroy(&doc)
 testing.expect(t, string(doc.snapshot.bytes) == input, "step 0: mismatch bytes")
 pristine := document.plan_move(&doc.snapshot, "p", "a", {20, 0})
 testing.expect(t, pristine.diagnostic == .None && pristine.changed && pristine.node_index == 0, "step 0: mismatch pristine move plan")
 candidate, _, accepted := document.candidate_move(&doc, "p", "wrong", {20, 0})
 testing.expect(t, !accepted, "step 1: mismatch wrong-ID candidate acceptance")
 if accepted {document.destroy(&candidate)}
 plan := document.plan_move(&doc.snapshot, "p", "wrong", {20, 0})
 testing.expect(t, plan.diagnostic == .Missing_Target, "step 1: mismatch wrong-ID diagnostic")
 testing.expect(t, string(doc.snapshot.bytes) == input, "step 1: mismatch bytes after rejection")
 testing.expect(t, len(doc.snapshot.nodes) == 1 && doc.snapshot.nodes[0].id == "a", "step 1: mismatch stable ID")
 again := document.plan_move(&doc.snapshot, "p", "a", {20, 0})
 testing.expect(t, again.diagnostic == pristine.diagnostic && again.changed == pristine.changed && again.node_index == pristine.node_index && again.origin == pristine.origin, "step 2: mismatch pristine move plan")
 testing.expect(t, string(doc.snapshot.bytes) == input, "step 2: mismatch bytes")
}

// The controller must restore the exact original bytes when history is undone.
@(test)
page_history_restores_pristine :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":5,"height":5}}`
 data: string = input
 e, ok := editor.page_init(transmute([]byte)data, "p")
 testing.expect(t, ok, "step 0: mismatch document initialization")
 if !ok {return}
 defer editor.page_destroy(&e)
 testing.expect(t, e.history_cursor == 0 && e.history_count == 0 && !editor.page_captured(&e), "step 0: mismatch history or capture")
 testing.expect(t, editor.page_begin(&e, {1, 1}), "step 1: mismatch begin")
 testing.expect(t, editor.page_selected(&e, "a") && editor.page_captured(&e), "step 1: mismatch stable ID or capture")
 testing.expect(t, editor.page_move(&e, {21, 1}), "step 2: mismatch motion")
 testing.expect(t, editor.page_release(&e, {21, 1}), "step 3: mismatch release")
 testing.expect(t, e.history_cursor == 1 && e.history_count == 1 && !editor.page_captured(&e), "step 3: mismatch history or capture")
 testing.expect(t, e.content.snapshot.nodes[0].id == "a" && e.content.snapshot.nodes[0].origin.x == 20, "step 3: mismatch stable ID or origin")
 testing.expect(t, editor.page_undo(&e), "step 4: mismatch undo")
 testing.expect(t, e.history_cursor == 0 && e.history_count == 1, "step 4: mismatch history")
 testing.expect(t, string(e.content.snapshot.bytes) == input, "step 4: mismatch pristine bytes")
}

// A rejected document operation must not disturb the controller's history or capture.
@(test)
page_wrong_id_preserves_controller :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":5,"height":5}}`
 data: string = input
 e, ok := editor.page_init(transmute([]byte)data, "p")
 testing.expect(t, ok, "step 0: mismatch initialization")
 if !ok {return}
 defer editor.page_destroy(&e)
 testing.expect(t, string(e.content.snapshot.bytes) == input, "step 0: mismatch bytes")
 testing.expect(t, e.history_cursor == 0 && e.history_count == 0, "step 0: mismatch history")
 candidate, _, accepted := document.candidate_move(&e.content, "p", "wrong", {20, 0})
 if accepted {document.destroy(&candidate)}
 testing.expect(t, !accepted, "step 1: mismatch wrong-ID acceptance")
 testing.expect(t, string(e.content.snapshot.bytes) == input, "step 1: mismatch bytes")
 testing.expect(t, e.history_cursor == 0 && e.history_count == 0, "step 1: mismatch history")
 testing.expect(t, !editor.page_captured(&e) && editor.page_selection_count(&e) == 0, "step 1: mismatch capture or selected ID")
 testing.expect(t, editor.page_begin(&e, {1, 1}), "step 2: mismatch pristine begin")
 testing.expect(t, editor.page_selected(&e, "a") && editor.page_captured(&e), "step 2: mismatch stable ID or capture")
 testing.expect(t, editor.page_release(&e, {21, 1}), "step 3: mismatch pristine release")
 testing.expect(t, e.history_cursor == 1 && e.history_count == 1, "step 3: mismatch history")
 testing.expect(t, editor.page_undo(&e), "step 4: mismatch undo")
 testing.expect(t, string(e.content.snapshot.bytes) == input, "step 4: mismatch bytes")
}

// Check transformed pointer coordinates and cancellation against the loaded page.
@(test)
page_pointer_pan_zoom_and_blur :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":10,"y":20,"width":30,"height":40}}`
 data: string = input
 e, ok := editor.page_init(transmute([]byte)data, "p")
 testing.expect(t, ok)
 if !ok {return}
 defer editor.page_destroy(&e)
 testing.expect(t, editor.page_pan(&e, {25, 35}))
 testing.expect(t, editor.page_zoom(&e, {50, 60}, 200))
 scale := f64(e.ticks) / 100
 start := ([2]f64{15, 25} + e.offset) * scale
 end := start + [2]f64{20, 30} * scale
 testing.expect(t, editor.page_begin(&e, start))
 testing.expect(t, editor.page_selected(&e, "a"))
 testing.expect(t, editor.page_move(&e, end))
 scene, valid := editor.page_scene(&e)
 testing.expect(t, valid && len(scene.elements) == 1)
 if valid && len(scene.elements) == 1 {testing.expect(t, scene.elements[0].x == 30 && scene.elements[0].y == 50)}
 testing.expect(t, string(e.content.snapshot.bytes) == input)
 editor.page_blur(&e)
 testing.expect(t, !editor.page_captured(&e) && !editor.page_release(&e, end))
 testing.expect(t, string(e.content.snapshot.bytes) == input && e.history_count == 0)
 editor.page_focus(&e)
 testing.expect(t, editor.page_begin(&e, start) && editor.page_release(&e, end))
 testing.expect(t, editor.page_undo(&e) && string(e.content.snapshot.bytes) == input)
 testing.expect(t, editor.page_redo(&e))
 testing.expect(t, e.content.snapshot.nodes[0].origin == [2]f64{30, 50})
}

// Overlapping nodes on different pages must never be selected or moved together.
@(test)
page_selection_is_isolated :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"page","id":"q","name":"Q","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":10,"height":10}}` + "\n" + `{"kind":"element","id":"b","page":"q","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":20,"height":20}}`
 data: string = input
 e, ok := editor.page_init(transmute([]byte)data, "p")
 testing.expect(t, ok)
 if !ok {return}
 defer editor.page_destroy(&e)
 testing.expect(t, editor.page_begin(&e, {5, 5}) && editor.page_selected(&e, "a"))
 testing.expect(t, editor.page_release(&e, {15, 5}))
 for n in e.content.snapshot.nodes {
  if n.id == "a" {testing.expect(t, n.origin == [2]f64{10, 0})}
  if n.id == "b" {testing.expect(t, n.origin == [2]f64{0, 0})}
 }
 testing.expect(t, editor.page_undo(&e) && string(e.content.snapshot.bytes) == input)
}

// Editing through the controller preserves opaque records and connector identity.
@(test)
page_move_preserves_connections_and_unknown_data :: proc(t: ^testing.T) {
 header :: `{"kind":"document","schemaVersion":1,"id":"d","extra":true}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n"
 edge :: `{"kind":"element","id":"edge","page":"p","type":"edge.generic","semantic":{"from":"a","to":"b"}}` + "\n"
 a :: `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":1,"y":2,"width":3,"height":4,"extra":[1,2]}}` + "\n"
 moved :: `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":11,"y":2,"width":3,"height":4,"extra":[1,2]}}` + "\n"
 tail :: `{"kind":"element","id":"b","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":20,"y":2,"width":3,"height":4}}` + "\n" + `{"kind":"element","id":"opaque","page":"p","type":"future","data":{"v":42}}`
 input :: header + edge + a + tail
 e, ok := editor.page_init(transmute([]byte)string(input), "p")
 testing.expect(t, ok)
 if !ok {return}
 defer editor.page_destroy(&e)
 testing.expect(t, editor.page_begin(&e, {2, 3}))
 testing.expect(t, editor.page_release(&e, {12, 3}))
 testing.expect(t, string(e.content.snapshot.bytes) == header + edge + moved + tail)
 testing.expect(t, len(e.content.snapshot.connectors) == 1)
 if len(e.content.snapshot.connectors) == 1 {
  c := e.content.snapshot.connectors[0]
  testing.expect(t, c.id == "edge" && c.from_id == "a" && c.to_id == "b")
 }
 testing.expect(t, editor.page_undo(&e) && string(e.content.snapshot.bytes) == input)
}

// A legal maximum-length record must survive history's exact token restoration.
@(test)
page_history_maximum_line :: proc(t: ^testing.T) {
 prefix :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n"
 left :: `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":1e-100,"y":0,"width":5,"height":5},"padding":"`
 right :: `"}`
 padding := document.MAX_LINE_BYTES - len(left) - len(right)
 data := make([]byte, len(prefix) + document.MAX_LINE_BYTES)
 defer delete(data)
 copy(data, transmute([]byte)string(prefix))
 copy(data[len(prefix):], transmute([]byte)string(left))
 for i in len(prefix)+len(left)..<len(prefix)+len(left)+padding {data[i] = 'a'}
 copy(data[len(data)-len(right):], transmute([]byte)string(right))
 e, ok := editor.page_init(data, "p")
 testing.expect(t, ok, "maximum length record must parse")
 if !ok {return}
 defer editor.page_destroy(&e)
 testing.expect(t, editor.page_begin(&e, {1, 1}))
 testing.expect(t, editor.page_release(&e, {6, 1}))
 moved := make([]byte, len(e.content.snapshot.bytes))
 defer delete(moved)
 copy(moved, e.content.snapshot.bytes)
 testing.expect(t, editor.page_undo(&e))
 testing.expect(t, string(e.content.snapshot.bytes) == string(data), "undo must restore original token and bytes")
 testing.expect(t, editor.page_redo(&e))
 testing.expect(t, string(e.content.snapshot.bytes) == string(moved), "redo must restore moved bytes")
}
