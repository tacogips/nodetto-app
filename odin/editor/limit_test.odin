#+test
package editor

import "core:testing"

@(private)
advance_x :: proc(e: ^Editor, dx: f64) -> bool {
	p := e.document.origins[0] + [2]f64{2,2}
	return begin(e,p) && finish(e,p+[2]f64{dx,0}).outcome == .Applied
}

@(test)
configure :: proc(t: ^testing.T) {
	for s in ([]string{"-1", "1001", "1000000000000000000000000", "2.5", "", "1x"}) {
		_, ok := parse_history_limit(s)
		testing.expect(t, !ok)
	}
	limit, valid := parse_history_limit("1000")
	testing.expect(t, valid && limit == 1000)
	zero, ok := parse_history_limit("0")
	testing.expect(t, ok && zero == 0)
}

@(test)
maximum_and_disabled :: proc(t: ^testing.T) {
	e := init(history_limit=1000)
	defer destroy(&e)
	for _ in 0..<1005 {
		testing.expect(t, advance_x(&e,-1))
	}
	testing.expect(t, e.history.count == 1000 && len(e.history.slots) == 1000)
	for _ in 0..<1000 {testing.expect(t, undo(&e))}
	testing.expect(t, !undo(&e) && e.document.origins[0].x == 75)
	testing.expect(t, !set_history_limit(&e,-1) && !set_history_limit(&e,1001))
	testing.expect(t, redo(&e) && e.document.origins[0].x == 74)
	testing.expect(t, set_history_limit(&e,0) && !undo(&e) && !redo(&e))
	testing.expect(t, advance_x(&e,1) && !undo(&e))
}

@(test)
wrap_grow_shrink_branch :: proc(t: ^testing.T) {
	e := init(history_limit=3)
	defer destroy(&e)
	for _ in 0..<8 {testing.expect(t, advance_x(&e,1))}
	testing.expect(t, set_history_limit(&e,6) && advance_x(&e,1))
	testing.expect(t, undo(&e) && undo(&e) && undo(&e))
	testing.expect(t, set_history_limit(&e,2) && e.document.origins[0].x == 86)
	testing.expect(t, redo(&e) && !redo(&e) && e.document.origins[0].x == 87)
	testing.expect(t, undo(&e) && undo(&e) && !undo(&e) && e.document.origins[0].x == 85)
	testing.expect(t, advance_x(&e,5) && !redo(&e))
	for _ in 0..<14 {testing.expect(t, advance_x(&e,-1))}
	testing.expect(t, undo(&e) && undo(&e) && !undo(&e) && e.document.origins[0].x == 78)
}
