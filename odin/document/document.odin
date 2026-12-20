// Pure document transition types. Slices and strings in a snapshot are borrowed
// from its owner and remain valid only until that owner destroys the snapshot.
package document

import dg "../../vendor/emaki/odin/diagram"
import "core:strconv"

MAX_BYTES :: 8 * 1024 * 1024
MAX_LINE_BYTES :: 256 * 1024
MAX_DEPTH :: 32
MAX_RECORDS :: 4096
MAX_PAGES :: 128
MAX_NODES :: 2048
MAX_CONNECTORS :: 2048
MAX_ID_BYTES :: 256
MAX_COORD :: 1e9

Span :: struct { start, end: int }
Page :: struct { id, name: string }
Node :: struct {
 id, page_id: string,
 origin, size: [2]f64,
 x_span, y_span: Span,
}
Connector :: struct { id, page_id, from_id, to_id: string }
Snapshot :: struct {
 bytes: []byte,
 document_id: string,
 pages: []Page,
 nodes: []Node,
 connectors: []Connector,
 opaque_count: int,
}
Diagnostic :: enum { None, Invalid_ID, Invalid_Coordinate, Missing_Target, Ambiguous_Target, Wrong_Page, Stale, Destination_Ineligible, Unchanged, Publish_Failed }
Move_Plan :: struct { diagnostic: Diagnostic, node_index: int, origin: [2]f64, changed: bool }
Publication :: enum { Reject, Unchanged, Publish }
Publication_Decision :: struct { action: Publication, diagnostic: Diagnostic }

valid_id :: proc(id: string) -> bool {
 if len(id) == 0 || len(id) > MAX_ID_BYTES {return false}
 for b in transmute([]u8)id {if b == 0 {return false}}
 return true
}

valid_position :: proc(p, size: [2]f64) -> bool {
 for i in 0..<2 {
  if !dg.is_finite(p[i]) || !dg.is_finite(size[i]) || abs(p[i]) > MAX_COORD ||
     size[i] <= 0 || size[i] > MAX_COORD || !dg.is_finite(p[i]+size[i]) || p[i]+size[i] <= p[i] {return false}
 }
 return true
}

// IDs are compared exactly, including across pages. Ambiguity fails closed.
plan_move :: proc(s: ^Snapshot, page_id, node_id: string, origin: [2]f64) -> Move_Plan {
 result := Move_Plan{node_index = -1, origin = origin}
 if !valid_id(page_id) || !valid_id(node_id) {result.diagnostic = .Invalid_ID; return result}
 for node, i in s.nodes {
  if node.id == node_id {
   if result.node_index >= 0 {result.diagnostic = .Ambiguous_Target; return result}
   result.node_index = i
  }
 }
 if result.node_index < 0 {result.diagnostic = .Missing_Target; return result}
 node := s.nodes[result.node_index]
 if node.page_id != page_id {result.diagnostic = .Wrong_Page; return result}
 if !valid_position(origin, node.size) {result.diagnostic = .Invalid_Coordinate; return result}
 result.changed = origin != node.origin
 return result
}

// Call only after source identity and bytes and destination eligibility have
// been checked under the publication lock. Even no-ops require those checks.
decide_publication :: proc(plan: Move_Plan, fresh, eligible, published: bool) -> Publication_Decision {
 if plan.diagnostic != .None {return {.Reject, plan.diagnostic}}
 if !fresh {return {.Reject, .Stale}}
 if !eligible {return {.Reject, .Destination_Ineligible}}
 if !plan.changed {return {.Unchanged, .Unchanged}}
 if !published {return {.Reject, .Publish_Failed}}
 return {.Publish, .None}
}

// Records retain spans into the owned source, including records unknown to this version.
Record :: struct { span: Span, kind, id, page, element_type: string }
Owned_Document :: struct {
 snapshot: Snapshot,
 records: [dynamic]Record,
 pages: [dynamic]Page,
 nodes: [dynamic]Node,
 connectors: [dynamic]Connector,
 scenes: [dynamic]dg.Scene,
 elements: [dynamic]dg.Element,
 edges: [dynamic]dg.Connector,
}

// Decode a JSON string at the scanner's current position into owned storage.
document_string :: proc(s: ^JSON_Scanner) -> (string, bool) {
 data: [dynamic]u8
 ok := json_string(s, &data)
 if !ok {delete(data); return "", false}
 result := make([]u8, len(data)); copy(result, data[:]); delete(data)
 return string(result), true
}

destroy :: proc(doc: ^Owned_Document) {
 delete(doc.snapshot.bytes)
 delete(doc.snapshot.document_id)
 for page in doc.pages {delete(page.id); delete(page.name)}
 for record in doc.records {delete(record.kind); delete(record.id); delete(record.page); delete(record.element_type)}
 for c in doc.connectors {delete(c.from_id); delete(c.to_id)}
 delete(doc.nodes); delete(doc.connectors); delete(doc.scenes); delete(doc.elements); delete(doc.edges)
 delete(doc.pages); delete(doc.records)
 doc^ = {}
}

// parse returns an owned document; failure releases all partial allocations.
parse :: proc(source: []byte) -> (doc: Owned_Document, ok: bool) {
 if len(source) == 0 || len(source) > MAX_BYTES {return {}, false}
 doc.snapshot.bytes = make([]byte, len(source)); copy(doc.snapshot.bytes, source)
 success := false
 defer {if !success {destroy(&doc)}}
 pos := 0
 node_count, connector_count := 0, 0
 for pos < len(source) {
  start := pos
  for pos < len(source) && source[pos] != '\n' {pos += 1}
  end := pos
  if pos < len(source) {pos += 1}
  if end > start && source[end-1] == '\r' {end -= 1}
  if end == start || end-start > MAX_LINE_BYTES || len(doc.records) >= MAX_RECORDS {return doc, false}
  tokens: [dynamic]JSON_Token
  valid := scan_json(source[start:end], start, &tokens)
  if !valid || len(tokens) == 0 || tokens[len(tokens)-1].kind != '{' {delete(tokens); return doc, false}
  delete(tokens)
  s := JSON_Scanner{source = source[start:end]}
  json_space(&s); s.pos += 1
  rec := Record{span = {start, pos}}
  name, page_kind: string
  kind_span, has_kind := member(source, {start, end}, "kind")
  if !has_kind {return doc, false}
  kind_scan := JSON_Scanner{source = source[kind_span.start:kind_span.end]}
  record_kind, kind_ok := document_string(&kind_scan)
  if !kind_ok {return doc, false}
  defer delete(record_kind)
  schema := false
  // The record owns its strings once appended, even if validation fails.
  append(&doc.records, rec); r := &doc.records[len(doc.records)-1]
  for {
   json_space(&s); if s.source[s.pos] == '}' {s.pos += 1; break}
   key, key_ok := document_string(&s); if !key_ok {return doc, false}
   json_space(&s); s.pos += 1; json_space(&s)
   scratch: [dynamic]JSON_Token
   s.tokens = &scratch
   value_start := s.pos
   value_ok := json_value(&s, 1)
   delete(scratch)
   if !value_ok {delete(key); return doc, false}
   if key == "schemaVersion" {schema = string(s.source[value_start:s.pos]) == "1"}
   if key == "kind" || (record_kind == "document" && key == "id") || (record_kind == "page" && (key == "id" || key == "name" || key == "pageKind")) || (record_kind == "element" && (key == "id" || key == "page" || key == "type")) {
    vscan := JSON_Scanner{source = s.source[value_start:s.pos]}
    value, value_valid := document_string(&vscan)
    if !value_valid {delete(key); return doc, false}
    switch key {
    case "kind": r.kind = value
    case "id": r.id = value
    case "page": r.page = value
    case "type": r.element_type = value
    case "name": name = value
    case "pageKind": page_kind = value
    }
   }
   delete(key)
   json_space(&s); if s.source[s.pos] == ',' {s.pos += 1; continue}; break
  }
  defer delete(name)
  defer delete(page_kind)
  if len(r.kind) == 0 {return doc, false}
  if len(doc.records) == 1 {
   if r.kind != "document" || !schema || !valid_id(r.id) {return doc, false}
   id_bytes := make([]byte, len(r.id)); copy(id_bytes, r.id); doc.snapshot.document_id = string(id_bytes)
  } else if r.kind == "document" {return doc, false
  } else if r.kind == "page" {
   if !valid_id(r.id) || len(name) == 0 || page_kind != "freeform" || len(doc.pages) >= MAX_PAGES {return doc, false}
   for page in doc.pages {if page.id == r.id {return doc, false}}
   page_id := make([]byte, len(r.id)); copy(page_id, r.id)
   page_name := make([]byte, len(name)); copy(page_name, name)
   append(&doc.pages, Page{id = string(page_id), name = string(page_name)})
  } else if r.kind == "element" {
   if !valid_id(r.id) || !valid_id(r.page) || len(r.element_type) == 0 {return doc, false}
   for prior in doc.records[:len(doc.records)-1] {if prior.kind == "element" && prior.id == r.id {return doc, false}}
   if r.element_type == "shape.geo" {node_count += 1; if node_count > MAX_NODES {return doc, false}}
   if r.element_type == "edge.generic" {connector_count += 1; if connector_count > MAX_CONNECTORS {return doc, false}}
   if r.element_type != "shape.geo" && r.element_type != "edge.generic" {doc.snapshot.opaque_count += 1}
  } else {doc.snapshot.opaque_count += 1}
 }
 if len(doc.pages) == 0 {return doc, false}
 for r in doc.records {
  if r.kind == "element" {
   found := false
   for page in doc.pages {if page.id == r.page {found = true; break}}
   if !found {return doc, false}
  }
 }

 if !project(&doc) {return doc, false}
 success = true
 doc.snapshot.nodes = doc.nodes[:]
 doc.snapshot.connectors = doc.connectors[:]
 doc.snapshot.pages = doc.pages[:]
 return doc, true
}

// Return the absolute span of a member of an already validated object.
member :: proc(bytes: []byte, object: Span, wanted: string) -> (Span, bool) {
 s := JSON_Scanner{source = bytes[object.start:object.end]}
 json_space(&s); if s.pos >= len(s.source) || s.source[s.pos] != '{' {return {}, false}; s.pos += 1
 for {
  json_space(&s); if s.pos >= len(s.source) || s.source[s.pos] == '}' {break}
  key, ok := document_string(&s); if !ok {return {}, false}
  json_space(&s); s.pos += 1; json_space(&s)
  start := s.pos
  tokens: [dynamic]JSON_Token; s.tokens = &tokens
  valid := json_value(&s, 1); delete(tokens)
  matches := key == wanted; delete(key)
  if !valid {return {}, false}
  if matches {return {object.start+start, object.start+s.pos}, true}
  json_space(&s); if s.pos >= len(s.source) || s.source[s.pos] != ',' {break}; s.pos += 1
 }
 return {}, false
}

field_string :: proc(bytes: []byte, object: Span, key: string) -> (string, bool) {
 span, ok := member(bytes, object, key); if !ok {return "", false}
 s := JSON_Scanner{source = bytes[span.start:span.end]}
 return document_string(&s)
}
field_number :: proc(bytes: []byte, object: Span, key: string) -> (f64, Span, bool) {
 span, ok := member(bytes, object, key); if !ok {return 0, {}, false}
 value, valid := strconv.parse_f64(string(bytes[span.start:span.end]))
 return value, span, valid && dg.is_finite(value)
}

project :: proc(doc: ^Owned_Document) -> bool {
 b := doc.snapshot.bytes
 for r in doc.records {
  if r.kind != "element" {continue}
  if r.element_type == "shape.geo" {
   sem, ok := member(b, r.span, "semantic"); if !ok {return false}
   geo, valid := field_string(b, sem, "geo"); if !valid {return false}
   rect := geo == "rect"; delete(geo); if !rect {return false}
   visual, has := member(b, r.span, "visual"); if !has {return false}
   x, xs, xok := field_number(b, visual, "x"); y, ys, yok := field_number(b, visual, "y")
   w, _, wok := field_number(b, visual, "width"); h, _, hok := field_number(b, visual, "height")
   if !xok || !yok || !wok || !hok || !valid_position({x,y}, {w,h}) {return false}
   if _, exists := member(b, visual, "rotation"); exists {
    rot, _, rok := field_number(b, visual, "rotation"); if !rok || rot != 0 {return false}
   }
   append(&doc.nodes, Node{id=r.id, page_id=r.page, origin={x,y}, size={w,h}, x_span=xs, y_span=ys})
  } else if r.element_type == "edge.generic" {
   sem, ok := member(b, r.span, "semantic"); if !ok {return false}
   from, fok := field_string(b, sem, "from"); to, tok := field_string(b, sem, "to")
   if !fok || !tok || !valid_id(from) || !valid_id(to) {delete(from); delete(to); return false}
   append(&doc.connectors, Connector{id=r.id, page_id=r.page, from_id=from, to_id=to})
  }
 }
 for c in doc.connectors {
  from_ok, to_ok := false, false
  for n in doc.nodes {if n.page_id == c.page_id {if n.id == c.from_id {from_ok = true}; if n.id == c.to_id {to_ok = true}}}
  if !from_ok || !to_ok {return false}
 }
 return true
}

// Returned views borrow the document and remain valid until its next view or destruction.
scene_view :: proc(doc: ^Owned_Document, page_id: string) -> (dg.Diagram_Doc, bool) {
 clear(&doc.scenes); clear(&doc.elements); clear(&doc.edges)
 found := false
 for p in doc.pages {if p.id == page_id {found = true; break}}
 if !found {return {}, false}
 append(&doc.scenes, dg.Scene{id=page_id})
 for n in doc.nodes {if n.page_id == page_id {append(&doc.elements, dg.Element{id=n.id, shape="rect", x=n.origin[0], y=n.origin[1], w=n.size[0], h=n.size[1]})}}
 for c in doc.connectors {if c.page_id == page_id {append(&doc.edges, dg.Connector{id=c.id, from=dg.Attached_Endpoint{el=c.from_id}, to=dg.Attached_Endpoint{el=c.to_id}})}}
 return dg.Diagram_Doc{scenes=doc.scenes[:], elements=doc.elements[:], connectors=doc.edges[:]}, true
}
