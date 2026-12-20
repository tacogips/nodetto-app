package gekko_adapter

import editor "../editor"

// Window-local logical coordinates are passed through to the editor unchanged.
Event_Kind :: enum { Pointer_Down, Pointer_Move, Pointer_Up, Blur, Focus, Undo, Redo, Zoom }
Event :: struct {
 kind: Event_Kind,
 point: [2]f64,
 zoom_ticks: int,
 edge_hit: bool,
}

// Returns whether a repaint is needed. The caller retains ownership of e.
route :: proc(e: ^editor.Editor, event: Event) -> bool {
 if e == nil {return false}
 switch event.kind {
 case .Pointer_Down:
  previous := e.selected
  editor.begin(e, event.point, event.edge_hit)
  return previous != e.selected
 case .Pointer_Move:
  return editor.move(e, event.point)
 case .Pointer_Up:
  return editor.finish(e, event.point).redraw
 case .Blur:
  redraw := e.dragging && e.preview != e.original
  editor.blur(e)
  return redraw
 case .Focus:
  editor.focus(e)
  return false
 case .Undo:
  return editor.travel(e, .Undo).redraw
 case .Redo:
  return editor.travel(e, .Redo).redraw
 case .Zoom:
  old_ticks, old_offset := e.ticks, e.offset
  return editor.zoom(e, event.point, event.zoom_ticks) && (e.ticks != old_ticks || e.offset != old_offset)
 }
 return false
}
