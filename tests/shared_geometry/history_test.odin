#+test
package shared_geometry

import "core:testing"
import ed "../../odin/editor"

@(private)
drag :: proc(e: ^ed.Editor, dx: f64) -> bool {
	p := e.document.origins[0] + [2]f64{5,5}
	return ed.begin(e,p) && ed.release(e,p+[2]f64{dx,0})
}

@(test)
growable_gesture_history :: proc(t: ^testing.T) {
	e := ed.init(history_limit = 1000)
 defer ed.destroy(&e)
	initial := e.document
	// Cross the old 64-entry limit twice.
	for _ in 0..<139 {
		testing.expect(t, drag(&e, 1))
	}
	for i in 0..<139 {
		testing.expect(t, ed.undo(&e))
		testing.expect(t, e.document.origins[0].x == initial.origins[0].x+f64(138-i))
	}
	testing.expect(t, !ed.undo(&e))
	for i in 0..<139 {
		testing.expect(t, ed.redo(&e))
		testing.expect(t, e.document.origins[0].x == initial.origins[0].x+f64(1+i))
	}
	testing.expect(t, !ed.redo(&e))
	testing.expect(t, ed.undo(&e) && drag(&e,0) && ed.redo(&e))
	testing.expect(t, ed.undo(&e) && ed.undo(&e))
	testing.expect(t, ed.begin(&e, e.document.origins[0]))
	ed.blur(&e)
	ed.focus(&e)
	testing.expect(t, ed.redo(&e))
	testing.expect(t, drag(&e,-20) && !ed.redo(&e))
	testing.expect(t, ed.undo(&e) && e.document.origins[0].x == initial.origins[0].x+138)
	testing.expect(t, e.document.origins[1] == initial.origins[1])
}
