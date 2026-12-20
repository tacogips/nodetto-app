package document

import svg "../../vendor/emaki/odin/diagram_svg"

// candidate_move returns an owned, reparsed document. The caller must destroy it.
// A no-op still returns an independent copy of the source.
candidate_move :: proc(doc: ^Owned_Document, page_id, node_id: string, origin: [2]f64) -> (Owned_Document, Move_Plan, bool) {
 plan := plan_move(&doc.snapshot, page_id, node_id, origin)
 if plan.diagnostic != .None {return {}, plan, false}
 if !plan.changed {
  candidate, ok := parse(doc.snapshot.bytes)
  return candidate, plan, ok
 }
 node := doc.snapshot.nodes[plan.node_index]
 a, b: [svg.NUM_MAX]byte
 an, aok := svg.format_f64(a[:], origin[0]); bn, bok := svg.format_f64(b[:], origin[1])
 if !aok || !bok {return {}, plan, false}
 replacements := [2][]byte{a[:an], b[:bn]}
 changed := [2]bool{origin[0] != node.origin[0], origin[1] != node.origin[1]}
 candidate, ok := splice_tokens(doc, plan.node_index, replacements, changed, origin)
 return candidate, plan, ok
}

splice_tokens :: proc(doc: ^Owned_Document, index: int, replacements: [2][]byte, changed: [2]bool, origin: [2]f64) -> (Owned_Document, bool) {
 node := doc.nodes[index]
 spans := [2]Span{node.x_span, node.y_span}
 values := replacements
 flags := changed
 if spans[1].start < spans[0].start {spans[0], spans[1] = spans[1], spans[0]; values[0], values[1] = values[1], values[0]; flags[0], flags[1] = flags[1], flags[0]}
 source := doc.snapshot.bytes
 if spans[0].start < 0 || spans[0].end > spans[1].start || spans[1].end > len(source) || spans[0].start >= spans[0].end || spans[1].start >= spans[1].end {return {}, false}
 bytes: [dynamic]byte
 append(&bytes, ..source[:spans[0].start]); if flags[0] {append(&bytes, ..values[0])} else {append(&bytes, ..source[spans[0].start:spans[0].end])}; append(&bytes, ..source[spans[0].end:spans[1].start]); if flags[1] {append(&bytes, ..values[1])} else {append(&bytes, ..source[spans[1].start:spans[1].end])}; append(&bytes, ..source[spans[1].end:])
 candidate, ok := parse(bytes[:]); delete(bytes)
 if !ok {return {}, false}
 valid := candidate.snapshot.document_id == doc.snapshot.document_id && len(candidate.records) == len(doc.records) && len(candidate.nodes) == len(doc.nodes) && len(candidate.connectors) == len(doc.connectors)
 if valid {
  for r, i in doc.records {q := candidate.records[i]; if r.kind != q.kind || r.id != q.id || r.page != q.page || r.element_type != q.element_type {valid = false; break}}
  for n, i in doc.nodes {q := candidate.nodes[i]; expected := n.origin; if i == index {expected = origin}; if n.id != q.id || n.page_id != q.page_id || n.size != q.size || q.origin != expected {valid = false; break}}
  for c, i in doc.connectors {q := candidate.connectors[i]; if c != q {valid = false; break}}
 }
 if !valid {destroy(&candidate); return {}, false}
 return candidate, true
}

// Delta owns its IDs and changed coordinate tokens.
Token_Delta :: struct { page_id, node_id: string, before, after: [2][]byte, changed: [2]bool, before_origin, after_origin: [2]f64 }
delta_destroy :: proc(d: ^Token_Delta) {
 delete(d.page_id); delete(d.node_id)
 for i in 0..<2 {delete(d.before[i]); delete(d.after[i])}
 d^ = {}
}
delta_capture :: proc(before, after: ^Owned_Document, page_id, node_id: string) -> (d: Token_Delta, ok: bool) {
 p := plan_move(&before.snapshot, page_id, node_id, {0, 0})
 q := plan_move(&after.snapshot, page_id, node_id, {0, 0})
 if p.diagnostic != .None || q.diagnostic != .None {return {}, false}
 a, b := before.nodes[p.node_index], after.nodes[q.node_index]
 d.page_id = string(copy_token(transmute([]byte)page_id)); d.node_id = string(copy_token(transmute([]byte)node_id))
 d.before_origin = a.origin; d.after_origin = b.origin
 sa := [2]Span{a.x_span, a.y_span}; sb := [2]Span{b.x_span, b.y_span}
 for i in 0..<2 {if a.origin[i] != b.origin[i] {d.changed[i] = true; d.before[i] = copy_token(before.snapshot.bytes[sa[i].start:sa[i].end]); d.after[i] = copy_token(after.snapshot.bytes[sb[i].start:sb[i].end])}}
 inverse, valid := restore_delta(after, &d, false)
 if !valid {delta_destroy(&d); return {}, false}
 equal := string(inverse.snapshot.bytes) == string(before.snapshot.bytes); destroy(&inverse)
 if !equal {delta_destroy(&d); return {}, false}
 return d, true
}
restore_delta :: proc(doc: ^Owned_Document, d: ^Token_Delta, forward: bool) -> (Owned_Document, bool) {
 expected, destination := d.after, d.before
 origin := d.before_origin
 if forward {expected, destination = d.before, d.after; origin = d.after_origin}
 plan := plan_move(&doc.snapshot, d.page_id, d.node_id, origin)
 if plan.diagnostic != .None {return {}, false}
 n := doc.nodes[plan.node_index]; spans := [2]Span{n.x_span, n.y_span}
 for i in 0..<2 {if d.changed[i] && string(doc.snapshot.bytes[spans[i].start:spans[i].end]) != string(expected[i]) {return {}, false}}
 return splice_tokens(doc, plan.node_index, destination, d.changed, origin)
}

copy_token :: proc(src: []byte) -> []byte {
 result := make([]byte, len(src)); copy(result, src); return result
}
