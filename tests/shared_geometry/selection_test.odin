package shared_geometry

import "core:testing"
import ed "../../odin/editor"

@(test)
selection_seam :: proc(t: ^testing.T) {
	e := ed.init()
 defer ed.destroy(&e)
	e.document.origins = {{0,0}, {100,0}}
	for p in ([][2]f64{{200,30}, {50,60}, {100,60}}) {
		testing.expect(t, !ed.begin(&e,p) && e.selected == -1)
		ed.cancel(&e)
	}
	testing.expect(t, ed.begin(&e,{100,0}) && e.selected == 1)
	ed.cancel(&e)
	// Reverse paint order to expose a double hit masked by last-match wins.
	e.document.origins = {{100,0}, {0,0}}
	testing.expect(t, ed.begin(&e,{100,30}) && e.selected == 0)
}
