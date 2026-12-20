#+test
package gekko_adapter

import "core:testing"
import editor "../editor"

@(test)
routes_drag_blur_and_history :: proc(t: ^testing.T) {
 e := editor.init()
 defer editor.destroy(&e)
 testing.expect(t, route(&e, {.Pointer_Down, {90, 110}, 0}))
 testing.expect(t, route(&e, {.Pointer_Move, {130, 140}, 0}))
 testing.expect(t, route(&e, {.Blur, {}, 0}))
 testing.expect(t, !e.dragging && e.document.origins[0] == [2]f64{80, 100})
 testing.expect(t, !route(&e, {.Pointer_Up, {130, 140}, 0}))
 route(&e, {.Focus, {}, 0})
 testing.expect(t, !route(&e, {.Pointer_Up, {130, 140}, 0}))
 testing.expect(t, e.document.origins[0] == [2]f64{80, 100})
 route(&e, {.Pointer_Down, {90, 110}, 0})
 route(&e, {.Pointer_Move, {130, 140}, 0})
 testing.expect(t, route(&e, {.Pointer_Up, {130, 140}, 0}))
 testing.expect(t, e.document.origins[0] == [2]f64{120, 130})
 testing.expect(t, route(&e, {.Undo, {}, 0}))
 testing.expect(t, e.document.origins[0] == [2]f64{80, 100})
 testing.expect(t, route(&e, {.Redo, {}, 0}))
 testing.expect(t, e.document.origins[0] == [2]f64{120, 130})
}

@(test)
ignores_events_without_editor_and_zoom_during_drag :: proc(t: ^testing.T) {
 testing.expect(t, !route(nil, {.Pointer_Down, {90, 110}, 0}))
 e := editor.init()
 defer editor.destroy(&e)
 route(&e, {.Pointer_Down, {90, 110}, 0})
 testing.expect(t, e.dragging)
 testing.expect(t, !route(&e, {.Zoom, {90, 110}, 1}))
 testing.expect(t, e.dragging)
 route(&e, {.Blur, {}, 0})
 testing.expect(t, !route(&e, {.Pointer_Move, {150, 150}, 0}))
 testing.expect(t, e.document.origins[0] == [2]f64{80, 100})
}
