package document

import "core:slice"
import svg "../../vendor/emaki/odin/diagram_svg"

// A patch replaces one coordinate token. Bytes are borrowed from the caller.
Patch :: struct { span: Span, bytes: []byte }

// candidate_move_batch moves every listed node of one page in a single step.
// It validates unique targets, finite legal destinations and every source span
// before building anything, patches the coordinate tokens once and verifies
// the reparsed result. The returned document is owned. No-ops return a copy.
candidate_move_batch :: proc(doc: ^Owned_Document, page_id: string, ids: []string, origins: [][2]f64) -> (Owned_Document, bool) {
 if len(ids) != len(origins) {return {}, false}
 targets := make([]int, len(ids)); defer delete(targets)
 for id, i in ids {
  for j in 0..<i {if ids[j] == id {return {}, false}}
  plan := plan_move(&doc.snapshot, page_id, id, origins[i])
  if plan.diagnostic != .None {return {}, false}
  targets[i] = plan.node_index
 }
 storage := make([][svg.NUM_MAX]byte, 2*len(ids)); defer delete(storage)
 patches: [dynamic]Patch; defer delete(patches)
 for target, i in targets {
  node := doc.nodes[target]
  spans := [2]Span{node.x_span, node.y_span}
  for axis in 0..<2 {
   if origins[i][axis] == node.origin[axis] {continue}
   n, ok := svg.format_f64(storage[2*i+axis][:], origins[i][axis])
   if !ok {return {}, false}
   append(&patches, Patch{spans[axis], storage[2*i+axis][:n]})
  }
 }
 return apply_patches(doc, patches[:], targets, origins)
}

// Patches are applied from a sorted, non-overlapping list in one pass over the source.
apply_patches :: proc(doc: ^Owned_Document, patches: []Patch, targets: []int, origins: [][2]f64) -> (Owned_Document, bool) {
 source := doc.snapshot.bytes
 slice.sort_by(patches, proc(a, b: Patch) -> bool {return a.span.start < b.span.start})
 cursor := 0
 for p in patches {
  if p.span.start < cursor || p.span.start >= p.span.end || p.span.end > len(source) || len(p.bytes) == 0 {return {}, false}
  cursor = p.span.end
 }
 bytes: [dynamic]byte; defer delete(bytes)
 position := 0
 for p in patches {
  append(&bytes, ..source[position:p.span.start])
  append(&bytes, ..p.bytes)
  position = p.span.end
 }
 append(&bytes, ..source[position:])
 candidate, ok := parse(bytes[:])
 if !ok {return {}, false}
 valid := candidate.snapshot.document_id == doc.snapshot.document_id && len(candidate.records) == len(doc.records) && len(candidate.nodes) == len(doc.nodes) && len(candidate.connectors) == len(doc.connectors)
 if valid {
  for r, i in doc.records {q := candidate.records[i]; if r.kind != q.kind || r.id != q.id || r.page != q.page || r.element_type != q.element_type {valid = false; break}}
  moved := make([]bool, len(doc.nodes)); defer delete(moved)
  for target, i in targets {moved[target] = true; if candidate.nodes[target].origin != origins[i] {valid = false}}
  for n, i in doc.nodes {q := candidate.nodes[i]; if n.id != q.id || n.page_id != q.page_id || n.size != q.size || (!moved[i] && n.origin != q.origin) {valid = false; break}}
  for c, i in doc.connectors {q := candidate.connectors[i]; if c != q {valid = false; break}}
 }
 if !valid {destroy(&candidate); return {}, false}
 return candidate, true
}

// candidate_move returns an owned, reparsed document. The caller must destroy it.
// A no-op still returns an independent copy of the source.
candidate_move :: proc(doc: ^Owned_Document, page_id, node_id: string, origin: [2]f64) -> (Owned_Document, Move_Plan, bool) {
 plan := plan_move(&doc.snapshot, page_id, node_id, origin)
 if plan.diagnostic != .None {return {}, plan, false}
 ids := [1]string{node_id}; origins := [1][2]f64{origin}
 candidate, ok := candidate_move_batch(doc, page_id, ids[:], origins[:])
 return candidate, plan, ok
}

// Delta owns its IDs and changed coordinate tokens.
Token_Delta :: struct { page_id, node_id: string, before, after: [2][]byte, changed: [2]bool, before_origin, after_origin: [2]f64 }
delta_destroy :: proc(d: ^Token_Delta) {
 delete(d.page_id); delete(d.node_id)
 for i in 0..<2 {delete(d.before[i]); delete(d.after[i])}
 d^ = {}
}

// A batch delta is one logical history entry. It owns every item.
Batch_Delta :: struct { items: []Token_Delta }
batch_destroy :: proc(d: ^Batch_Delta) {
 for &item in d.items {delta_destroy(&item)}
 delete(d.items)
 d^ = {}
}

capture_item :: proc(before, after: ^Owned_Document, page_id, node_id: string) -> (d: Token_Delta, ok: bool) {
 p := plan_move(&before.snapshot, page_id, node_id, {0, 0})
 q := plan_move(&after.snapshot, page_id, node_id, {0, 0})
 if p.diagnostic != .None && p.diagnostic != .Invalid_Coordinate {return {}, false}
 if q.diagnostic != .None && q.diagnostic != .Invalid_Coordinate {return {}, false}
 if p.node_index < 0 || q.node_index < 0 {return {}, false}
 a, b := before.nodes[p.node_index], after.nodes[q.node_index]
 d.page_id = string(copy_token(transmute([]byte)page_id)); d.node_id = string(copy_token(transmute([]byte)node_id))
 d.before_origin = a.origin; d.after_origin = b.origin
 sa := [2]Span{a.x_span, a.y_span}; sb := [2]Span{b.x_span, b.y_span}
 for i in 0..<2 {if a.origin[i] != b.origin[i] {d.changed[i] = true; d.before[i] = copy_token(before.snapshot.bytes[sa[i].start:sa[i].end]); d.after[i] = copy_token(after.snapshot.bytes[sb[i].start:sb[i].end])}}
 return d, true
}

// delta_capture_batch captures all items and proves the inverse restores the
// exact source bytes. Failure releases everything it allocated.
delta_capture_batch :: proc(before, after: ^Owned_Document, page_id: string, ids: []string) -> (d: Batch_Delta, ok: bool) {
 items, err := make([]Token_Delta, len(ids))
 if err != nil {return {}, false}
 d.items = items
 for id, i in ids {
  item, captured := capture_item(before, after, page_id, id)
  if !captured {
   for j in 0..<i {delta_destroy(&d.items[j])}
   delete(d.items); return {}, false
  }
  d.items[i] = item
 }
 inverse, valid := restore_batch(after, &d, false)
 if !valid {batch_destroy(&d); return {}, false}
 equal := string(inverse.snapshot.bytes) == string(before.snapshot.bytes); destroy(&inverse)
 if !equal {batch_destroy(&d); return {}, false}
 return d, true
}

// restore_batch verifies every current token and all targets before it
// publishes one candidate. Variable-length tokens are handled by span.
restore_batch :: proc(doc: ^Owned_Document, d: ^Batch_Delta, forward: bool) -> (Owned_Document, bool) {
 targets := make([]int, len(d.items)); defer delete(targets)
 origins := make([][2]f64, len(d.items)); defer delete(origins)
 patches: [dynamic]Patch; defer delete(patches)
 for item, k in d.items {
  for j in 0..<k {if d.items[j].node_id == item.node_id {return {}, false}}
  expected, destination := item.after, item.before
  origin := item.before_origin
  if forward {expected, destination = item.before, item.after; origin = item.after_origin}
  plan := plan_move(&doc.snapshot, item.page_id, item.node_id, origin)
  if plan.diagnostic != .None {return {}, false}
  n := doc.nodes[plan.node_index]; spans := [2]Span{n.x_span, n.y_span}
  for i in 0..<2 {
   if !item.changed[i] {continue}
   if string(doc.snapshot.bytes[spans[i].start:spans[i].end]) != string(expected[i]) {return {}, false}
   append(&patches, Patch{spans[i], destination[i]})
  }
  targets[k], origins[k] = plan.node_index, origin
  // Unchanged axes must already hold the destination value.
  for i in 0..<2 {if !item.changed[i] && n.origin[i] != origin[i] {return {}, false}}
 }
 return apply_patches(doc, patches[:], targets, origins)
}

delta_capture :: proc(before, after: ^Owned_Document, page_id, node_id: string) -> (d: Token_Delta, ok: bool) {
 ids := [1]string{node_id}
 batch, captured := delta_capture_batch(before, after, page_id, ids[:])
 if !captured {return {}, false}
 d = batch.items[0]
 delete(batch.items)
 return d, true
}
restore_delta :: proc(doc: ^Owned_Document, d: ^Token_Delta, forward: bool) -> (Owned_Document, bool) {
 items := [1]Token_Delta{d^}
 return restore_batch(doc, &Batch_Delta{items = items[:]}, forward)
}

copy_token :: proc(src: []byte) -> []byte {
 result := make([]byte, len(src)); copy(result, src); return result
}
