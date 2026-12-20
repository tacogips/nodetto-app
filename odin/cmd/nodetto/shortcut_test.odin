#+build darwin
#+test
package main

import "core:testing"
import "core:math"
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

@(test)
positive_history_chords :: proc(t: ^testing.T) {
 a: host.App
 a.editor = editor.init(history_limit = 10)
 defer editor.destroy(&a.editor)
 h := paint.Host{user = &a}
 w: window.Window
 original := a.editor.document
 testing.expect(t, editor.begin(&a.editor, {90, 110}))
 testing.expect(t, editor.release(&a.editor, {130, 140}))
 changed := a.editor.document
 testing.expect(t, !host.key(&w, &h, {kind = .Up, key_code = 6, modifiers = {.Command}}))
 modifiers := [2]window.Modifiers{{.Command}, {.Control}}
 for mods in modifiers {
  testing.expect(t, host.key(&w, &h, {kind = .Down, key_code = 6, modifiers = mods}))
  testing.expect(t, a.editor.document == original && a.editor.history.cursor == 0)
  testing.expect(t, host.key(&w, &h, {kind = .Down, key_code = 16, modifiers = mods}))
  testing.expect(t, a.editor.document == changed && a.editor.history.cursor == 1)
 }
 testing.expect(t, host.key(&w, &h, {kind = .Down, key_code = 6, modifiers = {.Command}}))
 testing.expect(t, host.key(&w, &h, {kind = .Down, key_code = 6, modifiers = {.Command, .Shift}}))
 testing.expect(t, a.editor.document == changed && a.editor.history.cursor == 1)
}

@(test)
scroll_interruption_discards_fraction :: proc(t: ^testing.T) {
 a: host.App
 a.editor = editor.init(history_limit = 10)
 defer editor.destroy(&a.editor)
 h := paint.Host{user = &a}
 w: window.Window
 scroll := window.Scroll{x = 90, y = 110, dy = 1, precise = true, modifiers = {.Command}}
 for _ in 0..<3 {host.scroll(&w, &h, scroll)}
 testing.expect(t, a.editor.ticks == 100)
 interrupted := scroll
 interrupted.modifiers = {}
 host.scroll(&w, &h, interrupted)
 host.scroll(&w, &h, scroll)
 testing.expect(t, a.editor.ticks == 100)
 for _ in 0..<3 {host.scroll(&w, &h, scroll)}
 testing.expect(t, a.editor.ticks == 101)
}

@(test)
low_zoom_scroll_and_modifier_release :: proc(t: ^testing.T) {
 modes := [2]bool{true, false}
 for precise in modes {
  a: host.App
  a.editor = editor.init(history_limit = 10)
  defer editor.destroy(&a.editor)
  a.editor.ticks = 10
  h := paint.Host{user = &a}
  w: window.Window
  event := window.Scroll{x = 90, y = 110, dy = 1, precise = precise, modifiers = {.Command}}
  count := 3
  if precise {count = 40}
  directions := [2]f64{1, -1}
  for direction in directions {
   event.dy = direction
   for _ in 0..<count {
    ticks, offset := a.editor.ticks, a.editor.offset
    host.scroll(&w, &h, event)
    testing.expect(t, (direction > 0 && a.editor.ticks >= ticks) || (direction < 0 && a.editor.ticks <= ticks))
    for axis in 0..<2 {
     point := [2]f64{event.x, event.y}
     before := point[axis] * 100 / f64(ticks) - offset[axis]
     after := point[axis] * 100 / f64(a.editor.ticks) - a.editor.offset[axis]
     testing.expect(t, math.abs(before-after) < 1e-8)
    }
   }
   if direction > 0 {testing.expect(t, a.editor.ticks == 11)} else {testing.expect(t, a.editor.ticks == 10)}
  }
 }
 a: host.App
 a.editor = editor.init(history_limit = 10)
 defer editor.destroy(&a.editor)
 a.editor.ticks = 10
 h := paint.Host{user = &a}
 w: window.Window
 event := window.Scroll{x = 90, y = 110, dy = 1, modifiers = {.Command}}
 host.scroll(&w, &h, event)
 host.scroll(&w, &h, event)
 testing.expect(t, !host.key(&w, &h, {kind = .Flags_Changed}))
 testing.expect(t, !host.key(&w, &h, {kind = .Flags_Changed, modifiers = {.Command}}))
 host.scroll(&w, &h, event)
 testing.expect(t, a.editor.ticks == 10)
}

@(test)
rejected_zoom_discards_fraction :: proc(t: ^testing.T) {
 a: host.App
 a.editor = editor.init(history_limit = 10)
 defer editor.destroy(&a.editor)
 h := paint.Host{user = &a}
 w: window.Window
 event := window.Scroll{x = 90, y = 110, dy = 1, precise = true, modifiers = {.Command}}
 for _ in 0..<3 {host.scroll(&w, &h, event)}
 document, cursor, ticks, offset := a.editor.document, a.editor.history.cursor, a.editor.ticks, a.editor.offset
 // Finite but enormous anchor causes the checked camera reanchor to reject overflow.
 event.x = 1e308
 event.dy = -1e300
 host.scroll(&w, &h, event)
 testing.expect(t, a.editor.document == document && a.editor.history.cursor == cursor && a.editor.ticks == ticks && a.editor.offset == offset)
 event.x, event.dy = 90, 1
 host.scroll(&w, &h, event)
 testing.expect(t, a.editor.ticks == 100)
}

@(test)
scroll_phase_and_focus_interrupt_fraction :: proc(t: ^testing.T) {
 a: host.App
 a.editor = editor.init(history_limit = 10)
 defer editor.destroy(&a.editor)
 h := paint.Host{user = &a}
 w: window.Window
 event := window.Scroll{x = 90, y = 110, dy = 1, precise = true, modifiers = {.Command}}
 // Three small events are below the rounding threshold; a fresh event must stay below it.
 for interruption in 0..<4 {
  a.wheel = {}
  for _ in 0..<3 {host.scroll(&w, &h, event)}
  testing.expect(t, a.editor.ticks == 100)
  switch interruption {
  case 0: host.scroll(&w, &h, {phase = 16, modifiers = {.Command}})
  case 1: host.scroll(&w, &h, {phase = 8, modifiers = {.Command}})
  case 2: host.focus(&w, &h, false); host.focus(&w, &h, true)
  case 3: host.scroll(&w, &h, {phase = 1, modifiers = {.Command}})
  }
  host.scroll(&w, &h, event)
  testing.expect(t, a.editor.ticks == 100)
 }
}
