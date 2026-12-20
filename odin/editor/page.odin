package editor

import "core:strings"
import hc "../../vendor/emaki/odin/history_cursor"
import document "../document"
import viewport "../viewport"
import dg "../../vendor/emaki/odin/diagram"

// Page_Controller owns its document and ID strings; do not copy it.
Page_Controller :: struct {
 content: document.Owned_Document,
 history: []document.Token_Delta,
 history_cursor, history_count, history_first, history_limit: int,
 page_id, selected_id: string,
 offset: [2]f64,
 ticks: int,
 focused, captured: bool,
 press, original, preview: [2]f64,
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
 for i in 0..<e.history_count {document.delta_destroy(&e.history[hc.slot(len(e.history), e.history_first, i)])}
 delete(e.history)
 document.destroy(&e.content)
 delete(e.page_id); delete(e.selected_id)
 e^ = {}
}

// The returned scene is borrowed until the next view or document mutation.
page_scene :: proc(e: ^Page_Controller) -> (dg.Diagram_Doc, bool) {
 scene, ok := document.scene_view(&e.content, e.page_id)
 if ok && e.captured {
  for &element in scene.elements {if element.id == e.selected_id {element.x, element.y = e.preview.x, e.preview.y; break}}
 }
 return scene, ok
}

page_cancel :: proc(e: ^Page_Controller) {e.captured = false; e.preview = {}}
page_blur :: proc(e: ^Page_Controller) {page_cancel(e); e.focused = false}
page_focus :: proc(e: ^Page_Controller) {e.focused = true}

page_begin :: proc(e: ^Page_Controller, point: [2]f64) -> bool {
 if !e.focused || e.captured || e.ticks <= 0 || !dg.is_finite(point.x) || !dg.is_finite(point.y) {return false}
 world := point / (f64(e.ticks) / 100) - e.offset
 delete(e.selected_id); e.selected_id = ""
 for i := len(e.content.snapshot.nodes)-1; i >= 0; i -= 1 {
  n := e.content.snapshot.nodes[i]
  if n.page_id == e.page_id && viewport.hit_box(n.origin, n.size, world) {
   e.selected_id = strings.clone(n.id)
   e.press, e.original, e.preview = point, n.origin, n.origin
   e.captured = true
   return true
  }
 }
 return false
}

page_move :: proc(e: ^Page_Controller, point: [2]f64) -> bool {
 if !e.focused || !e.captured {return false}
 next, ok := viewport.drag_origin(e.original, e.press, point, e.ticks)
 if !ok {return false}
 e.preview = next
 return true
}

page_release :: proc(e: ^Page_Controller, point: [2]f64) -> bool {
 if !e.focused || !e.captured {return false}
 defer page_cancel(e)
 if !page_move(e, point) {return false}
 if e.preview == e.original {return true}
 candidate, _, ok := document.candidate_move(&e.content, e.page_id, e.selected_id, e.preview)
 if !ok {return false}
 if e.history_limit > 0 {
  delta, valid := document.delta_capture(&e.content, &candidate, e.page_id, e.selected_id)
  if !valid {document.destroy(&candidate); return false}
  if e.history == nil {
   slots, err := make([]document.Token_Delta, e.history_limit)
   if err != nil {document.delta_destroy(&delta); document.destroy(&candidate); return false}
   e.history = slots
  }
  for i in e.history_cursor..<e.history_count {document.delta_destroy(&e.history[hc.slot(len(e.history), e.history_first, i)])}
  e.history_count = e.history_cursor
  if e.history_count == e.history_limit {
   document.delta_destroy(&e.history[e.history_first])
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

page_pan :: proc(e: ^Page_Controller, delta: [2]f64) -> bool {
 if !e.focused || e.captured || e.ticks <= 0 || !dg.is_finite(delta.x) || !dg.is_finite(delta.y) {return false}
 next := e.offset + delta / (f64(e.ticks) / 100)
 if !dg.is_finite(next.x) || !dg.is_finite(next.y) {return false}
 e.offset = next
 return true
}

page_zoom :: proc(e: ^Page_Controller, cursor: [2]f64, request: int) -> bool {
 if !e.focused || e.captured {return false}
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
 candidate, valid := document.restore_delta(&e.content, &e.history[slot], direction == .Redo)
 if !valid {return false}
 document.destroy(&e.content); e.content = candidate; e.history_cursor = next
 return true
}
page_undo :: proc(e: ^Page_Controller) -> bool {return page_travel(e, .Undo)}
page_redo :: proc(e: ^Page_Controller) -> bool {return page_travel(e, .Redo)}
