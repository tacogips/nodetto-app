package editor

import "core:strings"
import hc "../../vendor/emaki/odin/history_cursor"
import document "../document"
import viewport "../viewport"
import dg "../../vendor/emaki/odin/diagram"

// Pointer movement of at most this many logical points never starts a drag.
DRAG_THRESHOLD :: 3.0

Gesture :: enum {None, Press, Move, Brush}

// A frozen movable item. Indices are valid only while the gesture lives,
// because every document replacement ends the gesture first.
Mover :: struct {
 index, ordinal: int,
 original, preview: [2]f64,
}

// Edge_Probe reports whether the exposed painted route of an edge meets a query
// rectangle (x0, y0, x1, y1) in logical window points. The host owns geometry.
Edge_Probe :: proc(user: rawptr, scene: dg.Diagram_Doc, edge: document.Connector, query: [4]f64) -> bool

// Page_Controller owns its document and ID strings; do not copy it.
Page_Controller :: struct {
 content: document.Owned_Document,
 history: []document.Batch_Delta,
 history_cursor, history_count, history_first, history_limit: int,
 page_id: string,
 selection, base: [dynamic]string,
 movers: [dynamic]Mover,
 pending: string,
 gesture: Gesture,
 latched: bool,
 offset: [2]f64,
 ticks: int,
 focused: bool,
 press, point: [2]f64,
 probe_user: rawptr,
 edge_probe: Edge_Probe,
 // Test-only injection: makes the next commit fail while reserving history.
 fail_reserve: bool,
}

page_init :: proc(bytes: []byte, page_id: string) -> (Page_Controller, bool) {
 content, ok := document.parse(bytes)
 if !ok {return {}, false}
 found := false
 for page in content.snapshot.pages {if page.id == page_id {found = true; break}}
 if !found {document.destroy(&content); return {}, false}
 return Page_Controller{content = content, page_id = strings.clone(page_id), ticks = 100, focused = true, history_limit = configured_history_limit()}, true
}

page_destroy :: proc(e: ^Page_Controller) {
 for i in 0..<e.history_count {document.batch_destroy(&e.history[hc.slot(len(e.history), e.history_first, i)])}
 delete(e.history)
 document.destroy(&e.content)
 ids_clear(&e.selection); delete(e.selection)
 ids_clear(&e.base); delete(e.base)
 delete(e.movers); delete(e.pending)
 delete(e.page_id)
 e^ = {}
}

ids_index :: proc(list: [dynamic]string, id: string) -> int {
 for item, i in list {if item == id {return i}}
 return -1
}
ids_clear :: proc(list: ^[dynamic]string) {
 for item in list^ {delete(item)}
 clear(list)
}
ids_add :: proc(list: ^[dynamic]string, id: string) -> bool {
 dup, err := strings.clone(id)
 if err != nil {return false}
 if _, append_err := append(list, dup); append_err != nil {delete(dup); return false}
 return true
}
ids_copy :: proc(list: [dynamic]string) -> (result: [dynamic]string, ok: bool) {
 for item in list {if !ids_add(&result, item) {ids_clear(&result); delete(result); return {}, false}}
 return result, true
}
ids_swap :: proc(dest: ^[dynamic]string, next: [dynamic]string) {
 ids_clear(dest); delete(dest^); dest^ = next
}

page_selected :: proc(e: ^Page_Controller, id: string) -> bool {return ids_index(e.selection, id) >= 0}
page_selection_count :: proc(e: ^Page_Controller) -> int {return len(e.selection)}
page_captured :: proc(e: ^Page_Controller) -> bool {return e.gesture != .None}
// A drag is visible only after it has latched; subthreshold motion is silent.
page_dragging :: proc(e: ^Page_Controller) -> bool {return e.gesture == .Move && e.latched}

// The returned scene is borrowed until the next view or document mutation.
page_scene :: proc(e: ^Page_Controller) -> (dg.Diagram_Doc, bool) {
 scene, ok := document.scene_view(&e.content, e.page_id)
 if ok && page_dragging(e) {
  for m in e.movers {
   element := &scene.elements[m.ordinal]
   element.x, element.y = m.preview.x, m.preview.y
  }
 }
 return scene, ok
}

// Normalized live brush in logical window points; active only once latched.
page_brush :: proc(e: ^Page_Controller) -> (rect: [4]f64, active: bool) {
 if e.gesture != .Brush || !e.latched {return {}, false}
 return normalized_query(e.press, e.point), true
}

normalized_query :: proc(a, b: [2]f64) -> [4]f64 {
 return {min(a.x, b.x), min(a.y, b.y), max(a.x, b.x), max(a.y, b.y)}
}

end_gesture :: proc(e: ^Page_Controller) {
 e.gesture = .None; e.latched = false
 clear(&e.movers)
 ids_clear(&e.base)
 delete(e.pending); e.pending = ""
}

// Cancel discards translation and restores the frozen brush base.
page_cancel :: proc(e: ^Page_Controller) {
 if e.gesture == .Brush {
  if restored, ok := ids_copy(e.base); ok {ids_swap(&e.selection, restored)}
 }
 end_gesture(e)
}
page_blur :: proc(e: ^Page_Controller) {page_cancel(e); e.focused = false}
page_focus :: proc(e: ^Page_Controller) {e.focused = true}

// Escape cancels a gesture, otherwise clears the idle selection.
page_escape :: proc(e: ^Page_Controller) -> bool {
 if !e.focused {return false}
 if e.gesture != .None {page_cancel(e); return true}
 had := len(e.selection) > 0
 ids_clear(&e.selection)
 return had
}

to_world :: proc(e: ^Page_Controller, point: [2]f64) -> [2]f64 {
 return point / (f64(e.ticks) / 100) - e.offset
}

// page_begin returns true when the press landed on a node or connector.
// An empty press clears the selection and starts a brush instead.
page_begin :: proc(e: ^Page_Controller, point: [2]f64, shift := false) -> bool {
 if !e.focused || e.ticks <= 0 || !dg.is_finite(point.x) || !dg.is_finite(point.y) {return false}
 // A down during a live gesture means capture was lost; the host discards it first.
 if e.gesture != .None {return false}
 scene, scene_ok := page_scene(e)
 if !scene_ok {return false}
 world := to_world(e, point)
 hit_id := ""
 for i := len(e.content.snapshot.nodes)-1; i >= 0; i -= 1 {
  n := e.content.snapshot.nodes[i]
  if n.page_id == e.page_id && viewport.hit_box(n.origin, n.size, world) {hit_id = n.id; break}
 }
 if hit_id == "" && e.edge_probe != nil {
  for i := len(e.content.snapshot.connectors)-1; i >= 0; i -= 1 {
   edge := e.content.snapshot.connectors[i]
   if edge.page_id == e.page_id && e.edge_probe(e.probe_user, scene, edge, {point.x, point.y, point.x, point.y}) {hit_id = edge.id; break}
  }
 }
 e.press, e.point = point, point
 if hit_id == "" {
  if shift {
   base, ok := ids_copy(e.selection)
   if !ok {return false}
   ids_swap(&e.base, base)
  } else {
   ids_clear(&e.selection)
  }
  e.gesture = .Brush
  return false
 }
 was := ids_index(e.selection, hit_id)
 pending := ""
 if shift {
  if was >= 0 {delete(e.selection[was]); ordered_remove(&e.selection, was)} else if !ids_add(&e.selection, hit_id) {return false}
 } else if was < 0 {
  next: [dynamic]string
  if !ids_add(&next, hit_id) {delete(next); return false}
  ids_swap(&e.selection, next)
 } else {
  dup, err := strings.clone(hit_id)
  if err != nil {return false}
  pending = dup
 }
 // Origins are frozen after the toggle so the final set moves together.
 ordinal := 0
 for n, i in e.content.snapshot.nodes {
  if n.page_id != e.page_id {continue}
  if ids_index(e.selection, n.id) >= 0 {append(&e.movers, Mover{index = i, ordinal = ordinal, original = n.origin, preview = n.origin})}
  ordinal += 1
 }
 e.pending = pending
 if len(e.movers) > 0 {e.gesture = Gesture.Move} else {e.gesture = Gesture.Press}
 return true
}

// Brush selection is the frozen base plus the items overlapping the brush.
brush_selection :: proc(e: ^Page_Controller) -> bool {
 scene, ok := page_scene(e)
 if !ok {return false}
 query := normalized_query(e.press, e.point)
 a, b := to_world(e, {query[0], query[1]}), to_world(e, {query[2], query[3]})
 world := dg.World_Rect{min(a.x, b.x), min(a.y, b.y), max(a.x, b.x), max(a.y, b.y)}
 next: [dynamic]string
 for n in e.content.snapshot.nodes {
  if n.page_id != e.page_id {continue}
  node := dg.World_Rect{n.origin.x, n.origin.y, n.origin.x+n.size.x, n.origin.y+n.size.y}
  if ids_index(e.base, n.id) >= 0 || dg.rect_intersects(node, world) {
   if !ids_add(&next, n.id) {ids_clear(&next); delete(next); return false}
  }
 }
 for edge in e.content.snapshot.connectors {
  if edge.page_id != e.page_id {continue}
  if ids_index(e.base, edge.id) >= 0 || (e.edge_probe != nil && e.edge_probe(e.probe_user, scene, edge, query)) {
   if !ids_add(&next, edge.id) {ids_clear(&next); delete(next); return false}
  }
 }
 ids_swap(&e.selection, next)
 return true
}

page_move :: proc(e: ^Page_Controller, point: [2]f64) -> bool {
 if !e.focused || e.gesture == .None || !dg.is_finite(point.x) || !dg.is_finite(point.y) {return false}
 latched := e.latched || abs(point.x-e.press.x) > DRAG_THRESHOLD || abs(point.y-e.press.y) > DRAG_THRESHOLD
 if e.gesture == .Move && latched {
  for m in e.movers {
   if _, ok := viewport.drag_origin(m.original, e.press, point, e.ticks); !ok {return false}
  }
  for &m in e.movers {m.preview, _ = viewport.drag_origin(m.original, e.press, point, e.ticks)}
 }
 e.point, e.latched = point, latched
 if e.gesture == .Brush && latched {return brush_selection(e)}
 return true
}

page_release :: proc(e: ^Page_Controller, point: [2]f64) -> bool {
 if !e.focused || e.gesture == .None {return false}
 if !page_move(e, point) {page_cancel(e); return false}
 defer end_gesture(e)
 switch e.gesture {
 case .None: return false
 case .Brush: return true
 case .Press: return true
 case .Move:
  if !e.latched {
   // A click on a retained selection member narrows to that member.
   if e.pending != "" {
    next: [dynamic]string
    if !ids_add(&next, e.pending) {delete(next); return false}
    ids_swap(&e.selection, next)
   }
   return true
  }
  return commit_move(e)
 }
 return false
}

commit_move :: proc(e: ^Page_Controller) -> bool {
 changed := false
 for m in e.movers {if m.preview != m.original {changed = true}}
 if !changed {return true}
 ids := make([]string, len(e.movers)); defer delete(ids)
 origins := make([][2]f64, len(e.movers)); defer delete(origins)
 for m, i in e.movers {ids[i] = e.content.snapshot.nodes[m.index].id; origins[i] = m.preview}
 candidate, ok := document.candidate_move_batch(&e.content, e.page_id, ids, origins)
 if !ok {return false}
 if e.history_limit > 0 {
  delta, valid := document.delta_capture_batch(&e.content, &candidate, e.page_id, ids)
  if !valid {document.destroy(&candidate); return false}
  slots: []document.Batch_Delta
  if e.history == nil && !e.fail_reserve {
   made, err := make([]document.Batch_Delta, e.history_limit)
   if err == nil {slots = made}
  }
  if e.fail_reserve || (e.history == nil && slots == nil) {
   document.batch_destroy(&delta); document.destroy(&candidate); return false
  }
  // Nothing below can fail; the entry, eviction and redo drop commit together.
  if e.history == nil {e.history = slots}
  for i in e.history_cursor..<e.history_count {document.batch_destroy(&e.history[hc.slot(len(e.history), e.history_first, i)])}
  e.history_count = e.history_cursor
  if e.history_count == e.history_limit {
   document.batch_destroy(&e.history[e.history_first])
   e.history_first = hc.slot(len(e.history), e.history_first, 1)
   e.history_cursor -= 1
   e.history_count -= 1
  }
  e.history[hc.slot(len(e.history), e.history_first, e.history_cursor)] = delta
  e.history_cursor += 1; e.history_count = e.history_cursor
 }
 document.destroy(&e.content)
 e.content = candidate
 return true
}

// Select-all replaces the selection with every eligible item of this page,
// independent of the camera.
page_select_all :: proc(e: ^Page_Controller) -> bool {
 if !e.focused || e.gesture != .None {return false}
 next: [dynamic]string
 for n in e.content.snapshot.nodes {
  if n.page_id == e.page_id && !ids_add(&next, n.id) {ids_clear(&next); delete(next); return false}
 }
 for c in e.content.snapshot.connectors {
  if c.page_id == e.page_id && !ids_add(&next, c.id) {ids_clear(&next); delete(next); return false}
 }
 ids_swap(&e.selection, next)
 return true
}

page_pan :: proc(e: ^Page_Controller, delta: [2]f64) -> bool {
 if !e.focused || e.gesture != .None || e.ticks <= 0 || !dg.is_finite(delta.x) || !dg.is_finite(delta.y) {return false}
 next := e.offset + delta / (f64(e.ticks) / 100)
 if !dg.is_finite(next.x) || !dg.is_finite(next.y) {return false}
 e.offset = next
 return true
}

page_zoom :: proc(e: ^Page_Controller, cursor: [2]f64, request: int) -> bool {
 if !e.focused || e.gesture != .None {return false}
 offset, ticks, ok := viewport.zoom_to(e.offset, cursor, e.ticks, request)
 if !ok {return false}
 e.offset, e.ticks = offset, ticks
 return true
}

page_travel :: proc(e: ^Page_Controller, direction: hc.Direction) -> bool {
 if !e.focused {return false}
 page_cancel(e)
 i, next, ok := hc.seek(e.history_cursor, e.history_count, direction)
 if !ok {return false}
 slot := hc.slot(len(e.history), e.history_first, i)
 candidate, valid := document.restore_batch(&e.content, &e.history[slot], direction == .Redo)
 if !valid {return false}
 document.destroy(&e.content); e.content = candidate; e.history_cursor = next
 return true
}
page_undo :: proc(e: ^Page_Controller) -> bool {return page_travel(e, .Undo)}
page_redo :: proc(e: ^Page_Controller) -> bool {return page_travel(e, .Redo)}
