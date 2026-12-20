#+build darwin
package smoke

import host "../host"
import paint "../../../../vendor/gekko/scene_paint"
import window "../../../../vendor/gekko/window"

Hook_Observation :: struct {
 original: window.Hooks,
 pointers, scrolls, keys, focuses, resizes, dispositions, commits: int,
 pointer: window.Pointer,
 scroll: window.Scroll,
 key_code: u16,
 key_kind: window.Key_Kind,
 key_modifiers: window.Modifiers,
 key_consumed, focused: bool,
 metrics: window.Metrics,
 sequence: u32,
 committed: bool,
}

driver_for :: proc(user: rawptr) -> ^Driver {
 h := (^paint.Host)(user)
 a := (^host.App)(h.user)
 return (^Driver)(a.observer_data)
}

observe_pointer :: proc(w: ^window.Window, user: rawptr, event: window.Pointer) {
 d := driver_for(user)
 d.hooks.pointers += 1
 d.hooks.pointer = event
 if d.control == "disconnected-down" && d.phase >= 0 && event.kind == .Down && !d.down_disconnected {
  d.down_disconnected = true
  return
 }
 if d.hooks.original.pointer != nil {d.hooks.original.pointer(w, user, event)}
}

observe_scroll :: proc(w: ^window.Window, user: rawptr, event: window.Scroll) {
 d := driver_for(user)
 d.hooks.scrolls += 1
 d.hooks.scroll = event
 if d.hooks.original.scroll != nil {d.hooks.original.scroll(w, user, event)}
}

observe_key :: proc(w: ^window.Window, user: rawptr, event: window.Key) -> bool {
 d := driver_for(user)
 d.hooks.keys += 1
 d.hooks.key_code, d.hooks.key_kind = event.key_code, event.kind
 d.hooks.key_modifiers = event.modifiers
 consumed := false
 if d.hooks.original.key != nil {consumed = d.hooks.original.key(w, user, event)}
 d.hooks.key_consumed = consumed
 return consumed
}

observe_focus :: proc(w: ^window.Window, user: rawptr, active: bool) {
 d := driver_for(user)
 d.hooks.focuses += 1
 d.hooks.focused = active
 if d.hooks.original.focus != nil {d.hooks.original.focus(w, user, active)}
}

observe_resize :: proc(w: ^window.Window, user: rawptr, metrics: window.Metrics) {
 d := driver_for(user)
 d.hooks.resizes += 1
 d.hooks.metrics = metrics
 if d.hooks.original.resize != nil {d.hooks.original.resize(w, user, metrics)}
}

observe_disposition :: proc(user: rawptr, sequence: u32, committed: bool) {
 d := driver_for(user)
 d.hooks.dispositions += 1
 if committed {d.hooks.commits += 1}
 d.hooks.sequence, d.hooks.committed = sequence, committed
 if d.hooks.original.disposition != nil {d.hooks.original.disposition(user, sequence, committed)}
 disposition(&d.observation, sequence, committed)
}

install_hooks :: proc(d: ^Driver, hooks: ^window.Hooks) {
 d.hooks.original = hooks^
 hooks.pointer = observe_pointer
 hooks.scroll = observe_scroll
 hooks.focus = observe_focus
 hooks.key = observe_key
 hooks.resize = observe_resize
 hooks.disposition = observe_disposition
}
