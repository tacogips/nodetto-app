#+test
package gekko_adapter

import "core:testing"
import editor "../editor"

@(test)
wheel_conversion :: proc(t: ^testing.T) {
 ticks, ok := wheel_ticks(100, 1, false)
 testing.expect(t, ok && ticks == 102)
 ticks, ok = wheel_ticks(100, -16, true)
 testing.expect(t, ok && ticks == 98)
 _, ok = wheel_ticks(100, 0, true)
 testing.expect(t, !ok)
 ticks, ok = wheel_ticks(100, 1e300, false)
 testing.expect(t, ok && ticks > 100)
}

@(test)
small_wheel_events_accumulate_and_reverse :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 1000)
 defer editor.destroy(&e)
 e.ticks = 10
 state: Wheel_State
 for _ in 0..<40 {wheel_apply(&state, &e, {90, 110}, 1, true)}
 testing.expect(t, e.ticks == 11)
 for _ in 0..<40 {wheel_apply(&state, &e, {90, 110}, -1, true)}
 testing.expect(t, e.ticks == 10)
}

@(test)
wheel_rebases_and_preserves_redo :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 10)
 defer editor.destroy(&e)
 testing.expect(t, editor.begin(&e, {90, 110}))
 testing.expect(t, editor.release(&e, {130, 140}))
 testing.expect(t, route(&e, {.Undo, {}, 0, false}))
 original := e.document
 revision := e.revision
 cursor := e.history.cursor
 state: Wheel_State
 for _ in 0..<3 {wheel_apply(&state, &e, {90, 110}, 1, true)}
 testing.expect(t, e.ticks == 100)
 e.offset.x += 1
 wheel_apply(&state, &e, {90, 110}, 1, true)
 testing.expect(t, e.ticks == 100)
 for _ in 0..<3 {wheel_apply(&state, &e, {90, 110}, 1, true)}
 testing.expect(t, e.ticks == 101)
 testing.expect(t, e.document == original && e.revision == revision && e.history.cursor == cursor)
 testing.expect(t, route(&e, {.Redo, {}, 0, false}))
 testing.expect(t, e.document != original)
}
