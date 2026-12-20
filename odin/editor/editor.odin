// Pure document geometry for the first native editing slice.
package editor

import viewport "../viewport"

Document :: struct { origins: [2][2]f64 }
Editor :: struct {
 document: Document,
 history: [64]Document,
 history_pos, history_len: int,
 offset: [2]f64,
 ticks: int,
 selected: int, // -1 means no selection
 focused: bool,
 dragging: bool,
 press, original, preview: [2]f64,
}

init :: proc() -> Editor {
 return Editor{document = Document{origins = {[2]f64{80, 100}, [2]f64{360, 100}}}, ticks = 100, selected = -1, focused = true}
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
begin :: proc(e: ^Editor, point: [2]f64) -> bool {
 if !e.focused || e.dragging || e.ticks <= 0 {return false}
 world := point / (f64(e.ticks) / 100) - e.offset
 e.selected = -1
 for id in 0..<2 {
  origin := e.document.origins[id]
  if viewport.hit_box(origin, {100,60}, world) {e.selected = id}
 }
 if e.selected < 0 {return false}
 e.press, e.original, e.preview = point, e.document.origins[e.selected], e.document.origins[e.selected]
 e.dragging = true
 return true
}

release :: proc(e: ^Editor, point: [2]f64) -> bool {
 if !move(e, point) {return false}
 e.dragging = false
 if e.preview == e.original {return true}
 if e.history_pos == len(e.history) {
  for i in 1..<len(e.history) {e.history[i-1] = e.history[i]}
  e.history_len -= 1
  e.history_pos -= 1
 }
 e.history_len = e.history_pos
 e.history[e.history_pos] = e.document
 e.history_pos += 1
 e.history_len = e.history_pos
 e.document.origins[e.selected] = e.preview
 return true
}

undo :: proc(e: ^Editor) -> bool {
 if !e.focused || e.dragging || e.history_pos == 0 {return false}
 e.history_pos -= 1
 e.document, e.history[e.history_pos] = e.history[e.history_pos], e.document
 return true
}

redo :: proc(e: ^Editor) -> bool {
 if !e.focused || e.dragging || e.history_pos == e.history_len {return false}
 e.document, e.history[e.history_pos] = e.history[e.history_pos], e.document
 e.history_pos += 1
 return true
}
