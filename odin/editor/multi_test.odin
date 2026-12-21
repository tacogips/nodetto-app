#+test
package editor

import "core:testing"
import dg "../../vendor/emaki/odin/diagram"
import document "../document"

// Page p: a, b, c in a row (10x10), edge e from a to c, opaque record.
// Page q: d overlaps a and must never be touched by page p gestures.
MULTI :: `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" +
 `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" +
 `{"kind":"page","id":"q","name":"Q","pageKind":"freeform"}` + "\n" +
 `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":10,"height":10}}` + "\n" +
 `{"kind":"element","id":"b","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":20,"y":0,"width":10,"height":10}}` + "\n" +
 `{"kind":"element","id":"c","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":40,"y":0,"width":10,"height":10}}` + "\n" +
 `{"kind":"element","id":"d","page":"q","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":10,"height":10}}` + "\n" +
 `{"kind":"element","id":"e","page":"p","type":"edge.generic","semantic":{"from":"a","to":"c"}}` + "\n" +
 `{"kind":"element","id":"o","page":"p","type":"future","data":{"x":1,"y":2}}`

// The stub treats the horizontal band y in [4, 6] between x = 12 and x = 38 as the route.
stub_probe :: proc(user: rawptr, scene: dg.Diagram_Doc, edge: document.Connector, query: [4]f64) -> bool {
 return query[0] <= 38 && query[2] >= 12 && query[1] <= 6 && query[3] >= 4
}

open_multi :: proc(t: ^testing.T) -> (e: Page_Controller, ok: bool) {
 e, ok = page_init(transmute([]byte)string(MULTI), "p")
 testing.expect(t, ok)
 if ok {e.edge_probe = stub_probe; e.history_limit = 1000}
 return
}

origin_of :: proc(e: ^Page_Controller, id: string) -> [2]f64 {
 for n in e.content.snapshot.nodes {if n.id == id {return n.origin}}
 return {-1, -1}
}

has :: proc(e: ^Page_Controller, ids: ..string) -> bool {
 if page_selection_count(e) != len(ids) {return false}
 for id in ids {if !page_selected(e, id) {return false}}
 return true
}

// Shift-click each point in turn to build a deterministic selection.
shift_click :: proc(t: ^testing.T, e: ^Page_Controller, points: ..[2]f64) {
 for p in points {
  testing.expect(t, page_begin(e, p, true))
  testing.expect(t, page_release(e, p))
 }
}

@(test)
plain_press_replaces_and_click_narrows :: proc(t: ^testing.T) {
 e, ok := open_multi(t); if !ok {return}; defer page_destroy(&e)
 shift_click(t, &e, {5, 5}, {25, 5})
 testing.expect(t, has(&e, "a", "b"))
 testing.expect(t, page_begin(&e, {45, 5}))
 testing.expect(t, has(&e, "c") && page_release(&e, {45, 5}) && has(&e, "c"))
 shift_click(t, &e, {5, 5}, {25, 5})
 // Press on a retained member keeps the set during the gesture and narrows on click.
 testing.expect(t, page_begin(&e, {25, 5}) && has(&e, "c", "a", "b"))
 testing.expect(t, page_release(&e, {25, 5}) && has(&e, "b"))
 testing.expect(t, string(e.content.snapshot.bytes) == MULTI && e.history_count == 0)
}

@(test)
shift_drag_moves_exactly_the_toggled_set :: proc(t: ^testing.T) {
 e, ok := open_multi(t); if !ok {return}; defer page_destroy(&e)
 shift_click(t, &e, {5, 5}, {25, 5})
 // Shift on C adds it before origins are frozen, so all three move together.
 testing.expect(t, page_begin(&e, {45, 5}, true) && has(&e, "a", "b", "c"))
 testing.expect(t, page_move(&e, {55, 15}))
 scene, valid := page_scene(&e)
 testing.expect(t, valid && scene.elements[0].x == 10 && scene.elements[1].x == 30 && scene.elements[2].y == 10)
 testing.expect(t, string(e.content.snapshot.bytes) == MULTI)
 testing.expect(t, page_release(&e, {55, 15}) && e.history_cursor == 1 && e.history_count == 1)
 testing.expect(t, origin_of(&e, "a") == [2]f64{10, 10} && origin_of(&e, "b") == [2]f64{30, 10} && origin_of(&e, "c") == [2]f64{50, 10})
 for n in e.content.snapshot.nodes {if n.id == "d" {testing.expect(t, n.origin == [2]f64{0, 0})}}
 testing.expect(t, page_undo(&e) && string(e.content.snapshot.bytes) == MULTI)
 testing.expect(t, page_redo(&e) && origin_of(&e, "b") == [2]f64{30, 10})
 testing.expect(t, has(&e, "a", "b", "c"))
}

@(test)
shift_removal_excludes_the_pressed_member :: proc(t: ^testing.T) {
 e, ok := open_multi(t); if !ok {return}; defer page_destroy(&e)
 shift_click(t, &e, {5, 5}, {25, 5}, {45, 5})
 testing.expect(t, page_begin(&e, {25, 5}, true) && has(&e, "a", "c"))
 testing.expect(t, page_release(&e, {25, 25}))
 testing.expect(t, origin_of(&e, "a") == [2]f64{0, 20} && origin_of(&e, "b") == [2]f64{20, 0} && origin_of(&e, "c") == [2]f64{40, 20})
 // Removing the only mover leaves a click-only press that can never edit.
 e2, ok2 := open_multi(t); if !ok2 {return}; defer page_destroy(&e2)
 shift_click(t, &e2, {5, 5})
 testing.expect(t, page_begin(&e2, {5, 5}, true) && e2.gesture == .Press)
 testing.expect(t, page_release(&e2, {50, 50}) && string(e2.content.snapshot.bytes) == MULTI && has(&e2))
}

@(test)
latch_threshold_is_three_points_on_either_axis :: proc(t: ^testing.T) {
 distances := [4][2]f64{{3, 0}, {0, 3}, {-3, 3}, {2.5, -2.5}}
 for d in distances {
  small, small_ok := open_multi(t); if !small_ok {return}
  defer page_destroy(&small)
  testing.expect(t, page_begin(&small, {5, 5}))
  testing.expect(t, page_move(&small, [2]f64{5, 5} + d))
  view, _ := page_scene(&small)
  testing.expect(t, view.elements[0].x == 0 && !page_dragging(&small))
  testing.expect(t, page_release(&small, [2]f64{5, 5} + d) && small.history_count == 0 && string(small.content.snapshot.bytes) == MULTI)
 }
 e, ok := open_multi(t); if !ok {return}; defer page_destroy(&e)
 testing.expect(t, page_begin(&e, {5, 5}) && page_move(&e, {9, 5}))
 // The release itself can latch the drag, and a full displacement applies.
 testing.expect(t, page_release(&e, {9, 5}) && origin_of(&e, "a") == [2]f64{4, 0})
 // Crossing and returning retains the selection and produces no edit.
 testing.expect(t, page_begin(&e, {9, 5}) && page_move(&e, {40, 40}) && page_release(&e, {9, 5}))
 testing.expect(t, origin_of(&e, "a") == [2]f64{4, 0} && e.history_cursor == 1 && has(&e, "a"))
}

@(test)
marquee_brush_escape_and_select_all :: proc(t: ^testing.T) {
 e, ok := open_multi(t); if !ok {return}; defer page_destroy(&e)
 // Drag from bottom right to top left; the brush is normalized in any direction.
 testing.expect(t, !page_begin(&e, {35, 15}) && e.gesture == .Brush)
 testing.expect(t, page_move(&e, {-5, -5}))
 rect, active := page_brush(&e)
 testing.expect(t, active && rect == [4]f64{-5, -5, 35, 15})
 testing.expect(t, has(&e, "a", "b", "e"))
 // Hits that depart the brush are dropped on the next recomputation.
 testing.expect(t, page_move(&e, {25, -5}) && has(&e, "b", "e"))
 testing.expect(t, page_release(&e, {25, -5}) && has(&e, "b", "e") && e.gesture == .None)
 // Shift retains a frozen base; Escape restores exactly that base.
 testing.expect(t, !page_begin(&e, {35, 15}, true) && has(&e, "b", "e"))
 testing.expect(t, page_move(&e, {5, -5}) && has(&e, "a", "b", "e"))
 testing.expect(t, page_escape(&e) && has(&e, "b", "e") && e.gesture == .None)
 // Idle Escape clears. Select-all includes the edge and ignores the camera.
 testing.expect(t, page_escape(&e) && has(&e))
 e.offset, e.ticks = {-1000, 500}, 800
 testing.expect(t, page_select_all(&e) && has(&e, "a", "b", "c", "e"))
 testing.expect(t, !page_selected(&e, "d") && !page_selected(&e, "o"))
 // An empty plain click clears immediately and keeps that result.
 e.offset, e.ticks = {}, 100
 testing.expect(t, !page_begin(&e, {80, 80}) && has(&e) && page_release(&e, {80, 80}) && has(&e))
 testing.expect(t, !page_begin(&e, {11, 3}) && page_move(&e, {39, 8}) && has(&e, "b", "e"))
 testing.expect(t, page_release(&e, {39, 8}) && has(&e, "b", "e"))
}

@(test)
edge_pick_and_mixed_drag :: proc(t: ^testing.T) {
 e, ok := open_multi(t); if !ok {return}; defer page_destroy(&e)
 // The stub route is hit only where no node wins; (15, 5) is exposed.
 testing.expect(t, page_begin(&e, {15, 5}) && has(&e, "e") && e.gesture == .Press)
 testing.expect(t, page_release(&e, {60, 60}) && e.history_count == 0 && string(e.content.snapshot.bytes) == MULTI)
 shift_click(t, &e, {5, 5})
 testing.expect(t, has(&e, "a", "e"))
 // A selected attached edge starts a mixed drag that moves only the selected node.
 testing.expect(t, page_begin(&e, {15, 5}) && e.gesture == .Move && len(e.movers) == 1)
 testing.expect(t, page_release(&e, {15, 25}) && origin_of(&e, "a") == [2]f64{0, 20} && origin_of(&e, "c") == [2]f64{40, 0})
}

@(test)
cancellation_and_lost_focus_leave_everything_intact :: proc(t: ^testing.T) {
 e, ok := open_multi(t); if !ok {return}; defer page_destroy(&e)
 shift_click(t, &e, {5, 5}, {25, 5})
 testing.expect(t, page_begin(&e, {5, 5}) && page_move(&e, {50, 50}))
 page_blur(&e)
 testing.expect(t, !e.focused && e.gesture == .None && has(&e, "a", "b") && string(e.content.snapshot.bytes) == MULTI)
 page_focus(&e)
 testing.expect(t, !page_release(&e, {50, 50}) && e.history_count == 0)
 testing.expect(t, page_begin(&e, {5, 5}) && page_move(&e, {50, 50}) && page_escape(&e))
 testing.expect(t, e.gesture == .None && has(&e, "a", "b") && e.history_count == 0 && string(e.content.snapshot.bytes) == MULTI)
 // A non-finite coordinate is rejected without moving anything.
 big: f64 = 1e308
 inf: f64 = big * 10
 testing.expect(t, page_begin(&e, {5, 5}) && !page_move(&e, [2]f64{inf, 0}))
 page_cancel(&e)
 testing.expect(t, string(e.content.snapshot.bytes) == MULTI)
}

@(test)
failed_batch_leaves_document_cursor_and_stacks_intact :: proc(t: ^testing.T) {
 e, ok := open_multi(t); if !ok {return}; defer page_destroy(&e)
 shift_click(t, &e, {5, 5}, {25, 5})
 testing.expect(t, page_begin(&e, {5, 5}) && page_release(&e, {15, 5}))
 before := string(e.content.snapshot.bytes)
 saved := make([]byte, len(before)); defer delete(saved); copy(saved, before)
 // A reservation failure after the candidate exists must publish nothing.
 e.fail_reserve = true
 testing.expect(t, page_begin(&e, {15, 5}) && !page_release(&e, {30, 5}))
 testing.expect(t, string(e.content.snapshot.bytes) == string(saved) && e.history_cursor == 1 && e.history_count == 1)
 e.fail_reserve = false
 // A target leaving its legal range makes the whole batch refuse.
 testing.expect(t, page_begin(&e, {15, 5}) && !page_release(&e, {15 + 2e9, 5}))
 testing.expect(t, string(e.content.snapshot.bytes) == string(saved) && e.history_cursor == 1)
 testing.expect(t, page_undo(&e) && string(e.content.snapshot.bytes) == MULTI)
}

@(test)
history_limit_bounds_and_branching :: proc(t: ^testing.T) {
 limits := [4]int{0, 1, 2, 1000}
 for limit in limits {
  e, ok := open_multi(t); if !ok {return}
  defer page_destroy(&e)
  e.history_limit = limit
  shift_click(t, &e, {5, 5}, {25, 5})
  for k in 0..<3 {
   testing.expect(t, page_begin(&e, {5 + 10*f64(k), 5}))
   testing.expect(t, page_release(&e, {15 + 10*f64(k), 5}))
  }
  expected := min(limit, 3)
  testing.expect(t, e.history_count == expected && e.history_cursor == expected)
  saved := make([]byte, len(e.content.snapshot.bytes)); defer delete(saved)
  copy(saved, e.content.snapshot.bytes)
  undone := 0
  for page_undo(&e) {undone += 1}
  testing.expect(t, undone == expected)
  for page_redo(&e) {}
  testing.expect(t, string(e.content.snapshot.bytes) == string(saved))
  if limit > 0 {
   // A new edit after an undo drops redo exactly once.
   testing.expect(t, page_undo(&e))
   p := origin_of(&e, "a") + [2]f64{1, 1}
   testing.expect(t, page_begin(&e, p) && page_release(&e, p + [2]f64{0, 20}))
   testing.expect(t, e.history_count == e.history_cursor && !page_redo(&e))
  }
 }
}

@(test)
camera_and_density_do_not_change_the_world_delta :: proc(t: ^testing.T) {
 e, ok := open_multi(t); if !ok {return}; defer page_destroy(&e)
 e.offset, e.ticks = {-7, 3}, 250
 scale := f64(e.ticks) / 100
 at := ([2]f64{5, 5} + e.offset) * scale
 testing.expect(t, page_begin(&e, at))
 testing.expect(t, page_release(&e, at + [2]f64{50, 25}))
 testing.expect(t, origin_of(&e, "a") == [2]f64{20, 10})
 // Zoom and pan are refused during a gesture.
 testing.expect(t, page_begin(&e, ([2]f64{25, 5} + e.offset) * scale))
 testing.expect(t, !page_pan(&e, {1, 1}) && !page_zoom(&e, {1, 1}, 200))
 page_cancel(&e)
}
