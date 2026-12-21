#+test
package document
import "core:testing"

// Tokens change length in both directions so span bookkeeping is exercised.
BATCH :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" +
 `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" +
 `{"kind":"page","id":"q","name":"Q","pageKind":"freeform"}` + "\n" +
 `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":1e-100,"y":0,"width":5,"height":5}}` + "\n" +
 `{"kind":"element","id":"b","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"width":5,"height":5,"y":-0.0,"x":123456}}` + "\n" +
 `{"kind":"element","id":"c","page":"q","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":7,"y":8,"width":5,"height":5}}` + "\n" +
 `{"kind":"element","id":"x","page":"p","type":"future","visual":{"x":99}}`

@(test)
batch_moves_selected_only_and_round_trips :: proc(t: ^testing.T) {
 doc, ok := parse(transmute([]byte)string(BATCH))
 testing.expect(t, ok); if !ok {return}; defer destroy(&doc)
 ids := [2]string{"a", "b"}
 origins := [2][2]f64{{10, 0.5}, {-3, 1e7}}
 moved, good := candidate_move_batch(&doc, "p", ids[:], origins[:])
 testing.expect(t, good); if !good {return}; defer destroy(&moved)
 testing.expect(t, moved.nodes[0].origin == origins[0] && moved.nodes[1].origin == origins[1])
 testing.expect(t, moved.nodes[2].origin == [2]f64{7, 8})
 delta, captured := delta_capture_batch(&doc, &moved, "p", ids[:])
 testing.expect(t, captured); if !captured {return}; defer batch_destroy(&delta)
 back, undone := restore_batch(&moved, &delta, false)
 testing.expect(t, undone && string(back.snapshot.bytes) == BATCH); if undone {destroy(&back)}
 again, redone := restore_batch(&doc, &delta, true)
 testing.expect(t, redone && string(again.snapshot.bytes) == string(moved.snapshot.bytes)); if redone {destroy(&again)}
 // A restore against a document whose tokens differ is refused whole.
 other, other_ok := candidate_move_batch(&doc, "p", ids[:1], origins[1:])
 testing.expect(t, other_ok); if other_ok {
  _, stale := restore_batch(&other, &delta, false)
  testing.expect(t, !stale)
  destroy(&other)
 }
}

@(test)
batch_rejects_bad_members_without_partial_effects :: proc(t: ^testing.T) {
 doc, ok := parse(transmute([]byte)string(BATCH))
 testing.expect(t, ok); if !ok {return}; defer destroy(&doc)
 origins := [2][2]f64{{1, 1}, {2, 2}}
 cases := [4][2]string{{"a", "a"}, {"a", "missing"}, {"a", "c"}, {"a", "x"}}
 for &ids in cases {
  moved, good := candidate_move_batch(&doc, "p", ids[:], origins[:])
  testing.expect(t, !good)
  if good {destroy(&moved)}
 }
 huge := [2][2]f64{{1, 1}, {2e9, 2}}
 ids := [2]string{"a", "b"}
 moved, good := candidate_move_batch(&doc, "p", ids[:], huge[:])
 testing.expect(t, !good)
 if good {destroy(&moved)}
 mismatch, mismatched := candidate_move_batch(&doc, "p", ids[:], origins[:1])
 testing.expect(t, !mismatched)
 if mismatched {destroy(&mismatch)}
 testing.expect(t, string(doc.snapshot.bytes) == BATCH)
}
