#+test
package document
import "core:testing"

@(test)
move_and_stale :: proc(t: ^testing.T) {
 nodes := [1]Node{{id = "n", page_id = "p", origin = {1, 2}, size = {3, 4}}}
 s := Snapshot{nodes = nodes[:]}
 unchanged := plan_move(&s, "p", "n", {1, 2})
 testing.expect(t, decide_publication(unchanged, false, true, true).diagnostic == .Stale)
 testing.expect(t, decide_publication(unchanged, true, false, true).diagnostic == .Destination_Ineligible)
 testing.expect(t, decide_publication(unchanged, true, true, true).action == .Unchanged)
 changed := plan_move(&s, "p", "n", {5, 6})
 testing.expect(t, changed.changed && decide_publication(changed, true, true, true).action == .Publish)
 testing.expect(t, decide_publication(changed, true, true, false).diagnostic == .Publish_Failed)
 testing.expect(t, plan_move(&s, "other", "n", {1, 2}).diagnostic == .Wrong_Page)
 testing.expect(t, plan_move(&s, "p", "missing", {1, 2}).diagnostic == .Missing_Target)
 testing.expect(t, plan_move(&s, "p", "n", {1e10, 2}).diagnostic == .Invalid_Coordinate)
}

@(test)
parse_owned_forward_reference :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"element","id":"e","page":"p","type":"future"}` + "\n" + `{"k\u0069nd":"page","id":"p","name":"Page","pageKind":"freeform"}`
 doc, ok := parse(transmute([]byte)string(input))
 testing.expect(t, ok)
 if ok {
  testing.expect(t, doc.snapshot.document_id == "d" && len(doc.snapshot.pages) == 1 && doc.snapshot.opaque_count == 1)
  testing.expect(t, string(doc.snapshot.bytes) == input && len(doc.records) == 3)
  destroy(&doc)
 }
}

@(test)
forward_edges_and_decoded_collisions :: proc(t: ^testing.T) {
 header :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n"
 edge :: `{"kind":"element","id":"e","page":"p","type":"edge.generic","semantic":{"from":"\u0061","to":"b"}}` + "\n"
 a :: `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":1,"y":2,"width":3,"height":4}}` + "\n"
 b :: `{"kind":"element","id":"b","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":5,"y":6,"width":7,"height":8}}`
 input :: header + edge + a + b
 doc, ok := parse(transmute([]byte)string(input))
 testing.expect(t, ok)
 if ok {
  testing.expect(t, len(doc.snapshot.connectors) == 1 && doc.snapshot.connectors[0].from_id == "a")
  view, found := scene_view(&doc, "p")
  testing.expect(t, found && len(view.elements) == 2 && len(view.connectors) == 1)
  destroy(&doc)
 }
 duplicate :: header + a + `{"kind":"element","id":"\u0061","page":"p","type":"future"}`
 bad, accepted := parse(transmute([]byte)string(duplicate))
 testing.expect(t, !accepted)
 if accepted {destroy(&bad)}
}

@(test)
candidate_preserves_bytes :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d","extra":true}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"\u0061","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"y":2,"unknown":[1,2],"x":1,"width":3,"height":4}}`
 source: string = input
 doc, ok := parse(transmute([]byte)source); testing.expect(t, ok); if !ok {return}; defer destroy(&doc)
 plan := plan_move(&doc.snapshot, "p", "a", {1,2}); testing.expect(t, !plan.changed)
 same, _, same_ok := candidate_move(&doc, "p", "a", {1,2}); testing.expect(t, same_ok); if same_ok {testing.expect(t, string(same.snapshot.bytes) == input); destroy(&same)}
 first, _, first_ok := candidate_move(&doc, "p", "a", {1.25,3.5}); testing.expect(t, first_ok); if !first_ok {return}; defer destroy(&first)
 expected :: `{"kind":"document","schemaVersion":1,"id":"d","extra":true}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"\u0061","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"y":3.5,"unknown":[1,2],"x":1.25,"width":3,"height":4}}`
 testing.expect(t, string(first.snapshot.bytes) == expected)
 second, _, second_ok := candidate_move(&first, "p", "a", {4,5}); testing.expect(t, second_ok); if second_ok {testing.expect(t, second.snapshot.nodes[0].origin == [2]f64{4,5}); destroy(&second)}
}

@(test)
restore_exact_tokens :: proc(t: ^testing.T) {
 input :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"y":-0.0,"x":1e-100,"width":3,"height":4}}`
 doc, ok := parse(transmute([]byte)string(input)); testing.expect(t, ok); if !ok {return}; defer destroy(&doc)
 moved, _, good := candidate_move(&doc, "p", "a", {2, 3}); testing.expect(t, good); if !good {return}; defer destroy(&moved)
 delta, captured := delta_capture(&doc, &moved, "p", "a"); testing.expect(t, captured); if !captured {return}; defer delta_destroy(&delta)
 restored, valid := restore_delta(&moved, &delta, false); testing.expect(t, valid); if valid {testing.expect(t, string(restored.snapshot.bytes) == input); destroy(&restored)}
 stale, _, stale_ok := candidate_move(&moved, "p", "a", {4, 3}); if stale_ok {defer destroy(&stale); rejected, accepted := restore_delta(&stale, &delta, false); testing.expect(t, !accepted); if accepted {destroy(&rejected)}}
}
