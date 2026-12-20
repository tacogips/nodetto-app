#+test
package smoke

import "core:testing"
import "core:fmt"
import editor "../../../odin/editor"
import adapter "../../../odin/gekko_adapter"

// This exercises the event boundary; a real window and pixel capture remain required.
@(test)
drag_connector_and_cancel :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 1000)
 defer editor.destroy(&e)
 testing.expect(t, adapter.route(&e, {.Pointer_Down, {90, 110}, 0, false}))
 testing.expect(t, adapter.route(&e, {.Pointer_Move, {130, 140}, 0, false}))
 a, b, ok := adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{220, 160} && b == [2]f64{360, 130})
 testing.expect(t, adapter.route(&e, {.Blur, {}, 0, false}))
 a, b, ok = adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{180, 130} && b == [2]f64{360, 130})
 testing.expect(t, !adapter.route(&e, {.Pointer_Up, {130, 140}, 0, false}))
}

@(test)
committed_connector_tracks_undo_redo :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 1000)
 defer editor.destroy(&e)
 testing.expect(t, adapter.route(&e, {.Pointer_Down, {90, 110}, 0, false}))
 testing.expect(t, adapter.route(&e, {.Pointer_Move, {130, 140}, 0, false}))
 testing.expect(t, adapter.route(&e, {.Pointer_Up, {130, 140}, 0, false}))
 a, b, ok := adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{220, 160} && b == [2]f64{360, 130})
 testing.expect(t, adapter.route(&e, {.Undo, {}, 0, false}))
 a, b, ok = adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{180, 130} && b == [2]f64{360, 130})
 testing.expect(t, adapter.route(&e, {.Redo, {}, 0, false}))
 a, b, ok = adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{220, 160} && b == [2]f64{360, 130})
}

@(test)
second_node_connector_tracks_drag_and_history :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 1000)
 defer editor.destroy(&e)
 testing.expect(t, adapter.route(&e, {.Pointer_Down, {370, 110}, 0, false}))
 testing.expect(t, adapter.route(&e, {.Pointer_Move, {390, 150}, 0, false}))
 a, b, ok := adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{180, 130} && b == [2]f64{380, 170})
 testing.expect(t, adapter.route(&e, {.Pointer_Up, {390, 150}, 0, false}))
 testing.expect(t, adapter.route(&e, {.Undo, {}, 0, false}))
 a, b, ok = adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{180, 130} && b == [2]f64{360, 130})
 testing.expect(t, adapter.route(&e, {.Redo, {}, 0, false}))
 a, b, ok = adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{180, 130} && b == [2]f64{380, 170})
}

@(test)
second_node_drag_cancel_preserves_connector :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 1000)
 defer editor.destroy(&e)
 testing.expect(t, adapter.route(&e, {.Pointer_Down, {370, 110}, 0, false}))
 testing.expect(t, adapter.route(&e, {.Pointer_Move, {390, 150}, 0, false}))
 a, b, ok := adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{180, 130} && b == [2]f64{380, 170})
 testing.expect(t, adapter.route(&e, {.Blur, {}, 0, false}))
 a, b, ok = adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{180, 130} && b == [2]f64{360, 130})
 testing.expect(t, !adapter.route(&e, {.Pointer_Up, {390, 150}, 0, false}))
}

@(test)
zoomed_drag_tracks_connector_and_history :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 1000)
 defer editor.destroy(&e)
 testing.expect(t, adapter.route(&e, {.Zoom, {90, 110}, 200, false}))
 lo, _, ok := adapter.node_box(&e, 0)
 testing.expect(t, ok && lo == [2]f64{70, 90})
 testing.expect(t, adapter.route(&e, {.Pointer_Down, {90, 110}, 0, false}))
 testing.expect(t, adapter.route(&e, {.Pointer_Move, {130, 150}, 0, false}))
 a, b: [2]f64
 a, b, ok = adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{310, 190} && b == [2]f64{630, 150})
 testing.expect(t, adapter.route(&e, {.Pointer_Up, {130, 150}, 0, false}))
 testing.expect(t, adapter.route(&e, {.Undo, {}, 0, false}))
 a, b, ok = adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{270, 150} && b == [2]f64{630, 150})
 testing.expect(t, adapter.route(&e, {.Redo, {}, 0, false}))
 a, b, ok = adapter.connector_points(&e)
 testing.expect(t, ok && a == [2]f64{310, 190} && b == [2]f64{630, 150})
}

@(test)
focus_observation_and_revision :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 1000)
 defer editor.destroy(&e)
 editor.blur(&e)
 fmt.println("focus-observation: test editor focused:", e.focused)
 testing.expect(t, !e.focused && e.revision == 0)
 editor.focus(&e)
 testing.expect(t, editor.begin(&e, {90, 110}))
 testing.expect(t, editor.finish(&e, {130, 140}).outcome == .Applied && e.revision == 1)
 testing.expect(t, editor.undo(&e) && e.revision == 2)
 testing.expect(t, editor.redo(&e) && e.revision == 3)
}
