#+test
package editor

import "core:testing"
import "core:math"

@(test)
invalid_release_cancels_preview :: proc(t: ^testing.T) {
 e := init(history_limit = 1000)
 defer destroy(&e)
 testing.expect(t, begin(&e, {90, 110}))
 testing.expect(t, move(&e, {130, 140}))
 testing.expect(t, !release(&e, {math.QNAN_F64, 140}))
 testing.expect(t, !e.dragging && e.document.origins[0] == [2]f64{80, 100})
 testing.expect(t, !release(&e, {150, 150}))
 testing.expect(t, begin(&e, {90, 110}))
 testing.expect(t, move(&e, {130, 140}))
 testing.expect(t, !undo(&e) && !e.dragging)
}

@(test)
preview_connector_and_blur :: proc(t: ^testing.T) {
 e := init(history_limit = 1000)
 defer destroy(&e)
 e.selected = 0
 e.dragging = true
 e.original = e.document.origins[0]
 e.press = {80, 100}
 testing.expect(t, move(&e, {100, 120}))
 a, b := ports(&e)
 testing.expect(t, a == [2]f64{200, 150} && b == [2]f64{360, 130})
 testing.expect(t, e.document.origins[0] == [2]f64{80, 100})
 blur(&e)
 a, _ = ports(&e)
 testing.expect(t, a == [2]f64{180, 130} && !e.dragging && !e.focused)
 testing.expect(t, !move(&e, {120, 140}))
}

@(test)
invalid_drag_does_not_change_preview :: proc(t: ^testing.T) {
 e := init(history_limit = 1000)
 defer destroy(&e)
 e.selected = 0
 e.dragging = true
 e.original = e.document.origins[0]
 e.press = {80, 100}
 e.preview = e.original
 testing.expect(t, !move(&e, {math.QNAN_F64, 140}))
 testing.expect(t, e.preview == e.original)
}

@(test)
zoom_keeps_cursor_anchor :: proc(t: ^testing.T) {
 e := init(history_limit = 1000)
 defer destroy(&e)
 cursor := [2]f64{200, 150}
 before := cursor / (f64(e.ticks) / 100) - e.offset
 testing.expect(t, zoom(&e, cursor, 200))
 after := cursor / (f64(e.ticks) / 100) - e.offset
 testing.expect(t, before == after)
 blur(&e)
 testing.expect(t, !zoom(&e, cursor, 100))
}

@(test)
gesture_history_and_cancellation :: proc(t: ^testing.T) {
 e := init(history_limit = 1000)
 defer destroy(&e)
 testing.expect(t, !begin(&e, {0, 0}))
 testing.expect(t, begin(&e, {90, 110}))
 testing.expect(t, move(&e, {110, 130}))
 testing.expect(t, release(&e, {110, 130}))
 testing.expect(t, e.document.origins[0] == [2]f64{100, 120})
 testing.expect(t, undo(&e))
 testing.expect(t, e.document.origins[0] == [2]f64{80, 100})
 testing.expect(t, redo(&e))
 testing.expect(t, e.document.origins[0] == [2]f64{100, 120})
 testing.expect(t, begin(&e, {110, 130}))
 blur(&e)
 testing.expect(t, !release(&e, {140, 160}))
 testing.expect(t, e.document.origins[0] == [2]f64{100, 120})
 focus(&e)
 testing.expect(t, !e.dragging)
 testing.expect(t, begin(&e, {110, 130}))
 testing.expect(t, release(&e, {120, 140}))
 testing.expect(t, e.document.origins[0] == [2]f64{110, 130})
}

@(test)
directed_live_drag_undo_blur_redo :: proc(t: ^testing.T) {
 e := init(history_limit = 1000)
 defer destroy(&e)
 testing.expect(t, begin(&e, {90, 110}))
 testing.expect(t, move(&e, {130, 140}))
 a, b := ports(&e)
 testing.expect(t, a == [2]f64{220, 160} && b == [2]f64{360, 130})
 testing.expect(t, e.document.origins[0] == [2]f64{80, 100})
 testing.expect(t, release(&e, {150, 150}))
 testing.expect(t, e.document.origins[0] == [2]f64{140, 140})
 testing.expect(t, undo(&e))
 testing.expect(t, begin(&e, {370, 110}))
 testing.expect(t, move(&e, {390, 130}))
 blur(&e)
 testing.expect(t, !release(&e, {390, 130}))
 focus(&e)
 testing.expect(t, redo(&e))
 testing.expect(t, e.document.origins[0] == [2]f64{140, 140})
 testing.expect(t, e.document.origins[1] == [2]f64{360, 100})
}

@(test)
edge_hit_never_starts_drag :: proc(t: ^testing.T) {
 e := init(history_limit = 10)
 defer destroy(&e)
 before := e.document
 testing.expect(t, !begin(&e, {270, 130}, true))
 testing.expect(t, e.selected == EDGE_SELECTION && !e.dragging)
 testing.expect(t, !move(&e, {300, 150}))
 testing.expect(t, !release(&e, {300, 150}))
 testing.expect(t, e.document == before && e.revision == 0 && e.history.count == 0)
 testing.expect(t, begin(&e, {90, 110}, true))
 testing.expect(t, e.selected == 0 && e.dragging)
}

@(test)
edge_selection_clears_and_respects_focus :: proc(t: ^testing.T) {
 e := init(history_limit = 10)
 defer destroy(&e)
 before := e.document
 testing.expect(t, !begin(&e, {270, 130}, true))
 testing.expect(t, e.selected == EDGE_SELECTION)
 blur(&e)
 testing.expect(t, !begin(&e, {0, 0}) && e.selected == EDGE_SELECTION)
 focus(&e)
 testing.expect(t, !begin(&e, {0, 0}) && e.selected == -1)
 testing.expect(t, e.document == before && e.revision == 0 && e.history.count == 0 && !e.dragging)
}

@(test)
edge_selection_preserves_redo :: proc(t: ^testing.T) {
 e := init(history_limit = 10)
 defer destroy(&e)
 testing.expect(t, begin(&e, {90, 110}))
 testing.expect(t, release(&e, {110, 130}))
 testing.expect(t, undo(&e))
 before := e.document
 revision := e.revision
 cursor, count := e.history.cursor, e.history.count
 testing.expect(t, !begin(&e, {270, 130}, true))
 testing.expect(t, e.selected == EDGE_SELECTION && !e.dragging)
 testing.expect(t, e.document == before && e.revision == revision)
 testing.expect(t, e.history.cursor == cursor && e.history.count == count)
 testing.expect(t, redo(&e))
 testing.expect(t, e.document.origins[0] == [2]f64{100, 120})
}
