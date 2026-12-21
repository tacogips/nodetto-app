#+test
package editor
import "core:testing"

@(test)
page_history_exact_bytes :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"\u0061","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":1e-100,"y":-0.0,"width":3,"height":4}}`
 e, ok := page_init(transmute([]byte)string(input), "p")
 testing.expect(t, ok); if !ok {return}; defer page_destroy(&e)
 e.history_limit = 1000
 testing.expect(t, page_begin(&e, {1,1}))
 testing.expect(t, page_release(&e, {7,7}))
 moved := string(e.content.snapshot.bytes)
 testing.expect(t, moved != input && page_selected(&e, "a"))
 testing.expect(t, page_undo(&e))
 testing.expect(t, string(e.content.snapshot.bytes) == input)
 testing.expect(t, page_redo(&e))
 testing.expect(t, string(e.content.snapshot.bytes) == moved)
}

@(test)
page_drag_focus_loss_preserves_document :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":10,"y":20,"width":30,"height":40}}`
 e, ok := page_init(transmute([]byte)string(input), "p")
 testing.expect(t, ok); if !ok {return}; defer page_destroy(&e)
 e.offset = {5, 7}; e.ticks = 200
 testing.expect(t, page_begin(&e, {30, 54}))
 testing.expect(t, page_move(&e, {50, 74}))
 testing.expect(t, string(e.content.snapshot.bytes) == input)
 page_blur(&e)
 page_focus(&e)
 testing.expect(t, !page_release(&e, {50, 74}))
 testing.expect(t, string(e.content.snapshot.bytes) == input)
 testing.expect(t, !page_undo(&e))
}

@(test)
page_drag_commits_world_coordinates :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":10,"y":20,"width":30,"height":40}}`
 e, ok := page_init(transmute([]byte)string(input), "p")
 testing.expect(t, ok); if !ok {return}; defer page_destroy(&e)
 e.offset = {5, 7}; e.ticks = 200
 testing.expect(t, page_begin(&e, {30, 54}))
 testing.expect(t, page_move(&e, {50, 74}))
 testing.expect(t, e.content.snapshot.nodes[0].origin == [2]f64{10, 20})
 testing.expect(t, page_release(&e, {50, 74}))
 testing.expect(t, e.content.snapshot.nodes[0].origin == [2]f64{20, 30})
 testing.expect(t, page_undo(&e))
 testing.expect(t, e.content.snapshot.nodes[0].origin == [2]f64{10, 20})
 testing.expect(t, !page_undo(&e))
 testing.expect(t, page_redo(&e))
 testing.expect(t, e.content.snapshot.nodes[0].origin == [2]f64{20, 30})
}

@(test)
page_noop_drag_preserves_redo :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":10,"y":20,"width":30,"height":40}}`
 e, ok := page_init(transmute([]byte)string(input), "p")
 testing.expect(t, ok); if !ok {return}; defer page_destroy(&e)
 testing.expect(t, page_begin(&e, {15, 25}) && page_release(&e, {25, 35}))
 testing.expect(t, page_undo(&e))
 testing.expect(t, page_begin(&e, {15, 25}) && page_move(&e, {25, 35}))
 testing.expect(t, page_release(&e, {15, 25}))
 testing.expect(t, string(e.content.snapshot.bytes) == input && e.history_cursor == 0 && e.history_count == 1)
 testing.expect(t, page_redo(&e))
 testing.expect(t, e.content.snapshot.nodes[0].id == "a" && e.content.snapshot.nodes[0].origin == [2]f64{20, 30})
}

@(test)
page_history_evicts_oldest_move :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":10,"y":20,"width":30,"height":40}}`
 e, ok := page_init(transmute([]byte)string(input), "p")
 testing.expect(t, ok); if !ok {return}; defer page_destroy(&e)
 e.history_limit = 2
 for k in 0..<3 {
  testing.expect(t, page_begin(&e, {f64(11+5*k), 21}))
  testing.expect(t, page_release(&e, {f64(16+5*k), 21}))
 }
 testing.expect(t, e.content.snapshot.nodes[0].origin == [2]f64{25, 20})
 testing.expect(t, page_undo(&e) && page_undo(&e) && !page_undo(&e))
 testing.expect(t, e.content.snapshot.nodes[0].origin == [2]f64{15, 20})
 testing.expect(t, page_redo(&e) && page_redo(&e) && !page_redo(&e))
 testing.expect(t, e.content.snapshot.nodes[0].id == "a" && e.content.snapshot.nodes[0].origin == [2]f64{25, 20})
}

@(test)
page_zero_history_still_commits :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":10,"y":20,"width":30,"height":40}}`
 e, ok := page_init(transmute([]byte)string(input), "p")
 testing.expect(t, ok); if !ok {return}; defer page_destroy(&e)
 e.history_limit = 0
 testing.expect(t, page_begin(&e, {15, 25}))
 testing.expect(t, page_release(&e, {25, 35}))
 testing.expect(t, e.content.snapshot.nodes[0].id == "a" && e.content.snapshot.nodes[0].origin == [2]f64{20, 30})
 testing.expect(t, !page_undo(&e) && !page_redo(&e))
}
