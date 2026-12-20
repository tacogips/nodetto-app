// Pure document geometry for the first native editing slice.
package editor

import viewport "../viewport"
import dg "../../vendor/emaki/odin/diagram"

EDGE_SELECTION :: -2

Document :: struct { origins: [2][2]f64 }
Editor :: struct {
 document: Document,
 revision: u64,
 history: History,
 offset: [2]f64,
 ticks: int,
 selected: int, // -1 is none; EDGE_SELECTION is the connector
 focused: bool,
 dragging: bool,
 press, original, preview: [2]f64,
}

init :: proc(allocator := context.allocator, history_limit := -1) -> Editor {
 limit := history_limit
 if limit < 0 || limit > MAX_HISTORY_LIMIT {limit = configured_history_limit()}
 return Editor{history = {allocator = allocator, limit = limit}, document = Document{origins = {[2]f64{80, 100}, [2]f64{360, 100}}}, ticks = 100, selected = -1, focused = true}
}

visible_origin :: proc(e: ^Editor, id: int) -> [2]f64 {
 if e.dragging && e.selected == id {return e.preview}
 return e.document.origins[id]
}

ports :: proc(e: ^Editor) -> (a, b: [2]f64) {
 a = visible_origin(e, 0) + [2]f64{100, 30}
 b = visible_origin(e, 1) + [2]f64{0, 30}
 return
}

cancel :: proc(e: ^Editor) { e.dragging = false }

blur :: proc(e: ^Editor) {
 cancel(e)
 e.focused = false
}

focus :: proc(e: ^Editor) { e.focused = true }

move :: proc(e: ^Editor, point: [2]f64) -> bool {
 if !e.focused || !e.dragging {return false}
 next, ok := viewport.drag_origin(e.original, e.press, point, e.ticks)
 if !ok {return false}
 e.preview = next
 return true
}

// Zoom uses the same checked camera operation as the viewport adapter.
zoom :: proc(e: ^Editor, cursor: [2]f64, request: int) -> bool {
 if !e.focused || e.dragging {return false}
 offset, ticks, ok := viewport.zoom_to(e.offset, cursor, e.ticks, request)
 if !ok {return false}
 e.offset, e.ticks = offset, ticks
 return true
}

// History stores complete small documents so a gesture is one atomic change.
begin :: proc(e: ^Editor, point: [2]f64, edge_hit := false) -> bool {
 if !e.focused || e.dragging || e.ticks <= 0 {return false}
 world := point / (f64(e.ticks) / 100) - e.offset
 e.selected = -1
 for id in 0..<2 {
  origin := e.document.origins[id]
  if viewport.hit_box(origin, {100,60}, world) {e.selected = id}
 }
 if e.selected < 0 {
  if edge_hit && dg.is_finite(point.x) && dg.is_finite(point.y) {e.selected = EDGE_SELECTION}
  return false
 }
 e.press, e.original, e.preview = point, e.document.origins[e.selected], e.document.origins[e.selected]
 e.dragging = true
 return true
}
