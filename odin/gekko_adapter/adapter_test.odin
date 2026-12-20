#+test
package gekko_adapter

import "core:testing"
import "core:math"
import editor "../editor"

@(test)
routes_drag_blur_and_history :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 1000)
 defer editor.destroy(&e)
 testing.expect(t, route(&e, {.Pointer_Down, {90, 110}, 0, false}))
 testing.expect(t, route(&e, {.Pointer_Move, {130, 140}, 0, false}))
 testing.expect(t, route(&e, {.Blur, {}, 0, false}))
 testing.expect(t, !e.dragging && e.document.origins[0] == [2]f64{80, 100})
 testing.expect(t, !route(&e, {.Pointer_Up, {130, 140}, 0, false}))
 route(&e, {.Focus, {}, 0, false})
 testing.expect(t, !route(&e, {.Pointer_Up, {130, 140}, 0, false}))
 testing.expect(t, e.document.origins[0] == [2]f64{80, 100})
 route(&e, {.Pointer_Down, {90, 110}, 0, false})
 route(&e, {.Pointer_Move, {130, 140}, 0, false})
 testing.expect(t, route(&e, {.Pointer_Up, {130, 140}, 0, false}))
 testing.expect(t, e.document.origins[0] == [2]f64{120, 130})
 testing.expect(t, route(&e, {.Undo, {}, 0, false}))
 testing.expect(t, e.document.origins[0] == [2]f64{80, 100})
 testing.expect(t, route(&e, {.Redo, {}, 0, false}))
 testing.expect(t, e.document.origins[0] == [2]f64{120, 130})
}

@(test)
ignores_events_without_editor_and_zoom_during_drag :: proc(t: ^testing.T) {
 testing.expect(t, !route(nil, {.Pointer_Down, {90, 110}, 0, false}))
 e := editor.init(history_limit = 1000)
 defer editor.destroy(&e)
 route(&e, {.Pointer_Down, {90, 110}, 0, false})
 testing.expect(t, e.dragging)
 testing.expect(t, !route(&e, {.Zoom, {90, 110}, 1, false}))
 testing.expect(t, e.dragging)
 route(&e, {.Blur, {}, 0, false})
 testing.expect(t, !route(&e, {.Pointer_Move, {150, 150}, 0, false}))
 testing.expect(t, e.document.origins[0] == [2]f64{80, 100})
}

@(test)
zoom_redraw_only_on_change :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 10)
 defer editor.destroy(&e)
 testing.expect(t, route(&e, {.Zoom, {90, 110}, 200, false}))
 testing.expect(t, !route(&e, {.Zoom, {90, 110}, 200, false}))
 testing.expect(t, route(&e, {.Zoom, {90, 110}, 0, false}))
 testing.expect(t, !route(&e, {.Zoom, {90, 110}, 0, false}))
 testing.expect(t, route(&e, {.Zoom, {90, 110}, 400000, false}))
 testing.expect(t, !route(&e, {.Zoom, {90, 110}, 400000, false}))
}

@(test)
edge_selection_requests_repaint_and_never_drags :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 10)
 defer editor.destroy(&e)
 before := e.document
 testing.expect(t, route(&e, {.Pointer_Down, {270, 130}, 0, true}))
 testing.expect(t, e.selected == editor.EDGE_SELECTION && !e.dragging)
 testing.expect(t, !route(&e, {.Pointer_Down, {270, 130}, 0, true}))
 testing.expect(t, !route(&e, {.Pointer_Move, {300, 150}, 0, false}))
 testing.expect(t, !route(&e, {.Pointer_Up, {300, 150}, 0, false}))
 testing.expect(t, route(&e, {.Pointer_Down, {0, 0}, 0, false}))
 testing.expect(t, e.selected == -1 && e.document == before && e.history.count == 0)
 testing.expect(t, !route(&e, {.Pointer_Down, {math.QNAN_F64, 130}, 0, true}))
 testing.expect(t, e.selected == -1 && !e.dragging && e.document == before && e.history.count == 0)
}
