#+build darwin
#+test
package main

import "core:testing"
import host "host"
import window "../../../vendor/gekko/window"
import editor "../../editor"
import paint "../../../vendor/gekko/scene_paint"

@(test)
option_history_chords_are_not_consumed :: proc(t: ^testing.T) {
 a: host.App
 a.editor = editor.init(history_limit = 10)
 defer editor.destroy(&a.editor)
 h := paint.Host{user = &a}
 testing.expect(t, editor.begin(&a.editor, {90, 110}))
 testing.expect(t, editor.move(&a.editor, {130, 140}))
 testing.expect(t, editor.release(&a.editor, {130, 140}))
 before := a.editor.document
 cursor := a.editor.history.cursor
 codes := [2]u16{6, 16}
 modifiers := [4]window.Modifiers{{.Command, .Option}, {.Control, .Option}, {.Command, .Option, .Shift}, {.Control, .Option, .Shift}}
 for code in codes {
  for mods in modifiers {
   testing.expect(t, !host.key(nil, &h, {kind = .Down, key_code = code, modifiers = mods}))
   testing.expect(t, a.editor.document == before && a.editor.history.cursor == cursor)
  }
 }
}

@(test)
unrelated_keys_leave_history_unchanged :: proc(t: ^testing.T) {
 a: host.App
 a.editor = editor.init(history_limit = 10)
 defer editor.destroy(&a.editor)
 h := paint.Host{user = &a}
 testing.expect(t, editor.begin(&a.editor, {90, 110}))
 testing.expect(t, editor.move(&a.editor, {130, 140}))
 testing.expect(t, editor.release(&a.editor, {130, 140}))
 before := a.editor.document
 cursor := a.editor.history.cursor
 testing.expect(t, !host.key(nil, &h, {kind = .Down, key_code = 6}))
 testing.expect(t, !host.key(nil, &h, {kind = .Down, key_code = 0, modifiers = {.Command}}))
 testing.expect(t, a.editor.document == before && a.editor.history.cursor == cursor)
}
