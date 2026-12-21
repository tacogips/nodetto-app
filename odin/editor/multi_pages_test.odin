#+test
package editor

import "core:testing"

// Page r is the active page: two nodes far from the origin (negative x, large y).
// Page s holds a node at the same page-space position as r1 and must never move.
FAR :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" +
 `{"kind":"page","id":"s","name":"S","pageKind":"freeform"}` + "\n" +
 `{"kind":"page","id":"r","name":"R","pageKind":"freeform"}` + "\n" +
 `{"kind":"element","id":"s1","page":"s","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":-500,"y":4000,"width":40,"height":40}}` + "\n" +
 `{"kind":"element","id":"r1","page":"r","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":-500,"y":4000,"width":40,"height":40}}` + "\n" +
 `{"kind":"element","id":"r2","page":"r","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":-400,"y":4100,"width":40,"height":40}}`

@(test)
non_first_page_far_from_origin_moves_only_its_selection :: proc(t: ^testing.T) {
 e, ok := page_init(transmute([]byte)string(FAR), "r")
 testing.expect(t, ok); if !ok {return}; defer page_destroy(&e)
 e.history_limit = 1000
 testing.expect(t, page_select_all(&e) && has(&e, "r1", "r2") && !page_selected(&e, "s1"))
 // Press on r1 (a retained member), drag by (12, -8): both selected nodes move together.
 testing.expect(t, page_begin(&e, {-480, 4020}) && e.gesture == .Move && len(e.movers) == 2)
 testing.expect(t, page_release(&e, {-468, 4012}))
 testing.expect(t, origin_of(&e, "r1") == [2]f64{-488, 3992} && origin_of(&e, "r2") == [2]f64{-388, 4092})
 testing.expect(t, e.history_count == 1)
 for n in e.content.snapshot.nodes {
  if n.id == "s1" {testing.expect(t, n.origin == [2]f64{-500, 4000})}
 }
 testing.expect(t, page_undo(&e) && string(e.content.snapshot.bytes) == FAR)
}
