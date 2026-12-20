#+build darwin
#+test
package smoke

import "core:testing"
import host "../host"
import editor "../../../editor"
import paint "../../../../vendor/gekko/scene_paint"
import window "../../../../vendor/gekko/window"

@(test)
disconnected_down_records_native_event_without_editing :: proc(t: ^testing.T) {
 d := Driver{control = "disconnected-down"}
 a := host.App{observer_data = &d}
 a.editor = editor.init(history_limit = 3)
 defer editor.destroy(&a.editor)
 h := paint.Host{user = &a}
 d.hooks.original.pointer = host.pointer
 observe_pointer(nil, &h, window.Pointer{kind = .Down, x = 90, y = 110})
 testing.expect(t, d.hooks.pointers == 1 && d.hooks.pointer.kind == .Down)
 testing.expect(t, d.hooks.pointer.x == 90 && d.hooks.pointer.y == 110)
 testing.expect(t, !a.editor.dragging && a.editor.selected == -1 && a.editor.history.count == 0)
}
