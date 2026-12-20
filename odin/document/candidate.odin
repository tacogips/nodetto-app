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
 spans := [2]Span{node.x_span, node.y_span}
 values := origin
 changed := [2]bool{origin[0] != node.origin[0], origin[1] != node.origin[1]}
 if spans[1].start < spans[0].start {spans[0], spans[1] = spans[1], spans[0]; values[0], values[1] = values[1], values[0]; changed[0], changed[1] = changed[1], changed[0]}
 source := doc.snapshot.bytes
 if spans[0].start < 0 || spans[0].end > spans[1].start || spans[1].end > len(source) || spans[0].start >= spans[0].end || spans[1].start >= spans[1].end {return {}, plan, false}
 a, b: [svg.NUM_MAX]byte
 an, aok := svg.format_f64(a[:], values[0]); bn, bok := svg.format_f64(b[:], values[1])
 if !aok || !bok {return {}, plan, false}
 bytes: [dynamic]byte
 append(&bytes, ..source[:spans[0].start]); if changed[0] {append(&bytes, ..a[:an])} else {append(&bytes, ..source[spans[0].start:spans[0].end])}; append(&bytes, ..source[spans[0].end:spans[1].start]); if changed[1] {append(&bytes, ..b[:bn])} else {append(&bytes, ..source[spans[1].start:spans[1].end])}; append(&bytes, ..source[spans[1].end:])
 candidate, ok := parse(bytes[:]); delete(bytes)
 if !ok {return {}, plan, false}
 valid := candidate.snapshot.document_id == doc.snapshot.document_id && len(candidate.records) == len(doc.records) && len(candidate.nodes) == len(doc.nodes) && len(candidate.connectors) == len(doc.connectors)
 if valid {
  for r, i in doc.records {q := candidate.records[i]; if r.kind != q.kind || r.id != q.id || r.page != q.page || r.element_type != q.element_type {valid = false; break}}
  for n, i in doc.nodes {q := candidate.nodes[i]; expected := n.origin; if i == plan.node_index {expected = origin}; if n.id != q.id || n.page_id != q.page_id || n.size != q.size || q.origin != expected {valid = false; break}}
  for c, i in doc.connectors {q := candidate.connectors[i]; if c != q {valid = false; break}}
 }
 if !valid {destroy(&candidate); return {}, plan, false}
 return candidate, plan, true
}
