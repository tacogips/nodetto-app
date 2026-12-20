#+build darwin
package probe_input

import AK "vendor:darwin/AppKit"
import NS "core:sys/darwin/Foundation"
import "core:fmt"
import window "../../../../vendor/gekko/window"

// Mouse coordinates are logical points relative to the owned view's top left.
mouse :: proc(w: ^window.Window, kind: window.Pointer_Kind, x, y: f64) -> bool {
 if w == nil {
  fmt.eprintln("input failure: cannot dispatch synthetic mouse event: window is nil", kind, x, y)
  return false
 }
 if !window.send_synthetic_mouse(w, kind, x, y, through_window = true) {
  fmt.eprintln("input failure: synthetic mouse event could not be constructed or dispatched to the owned view", kind, x, y)
  return false
 }
 return true
}

// Send a key through the owned window so AppKit performs normal responder routing.
key_down :: proc(w: ^window.Window, code: u16, chars: string, flags: u64) -> bool {
 if w == nil || !w.native_state.bound || w.native_state.window == nil {return false}
 NS.scoped_autoreleasepool()
 text := NS.String.alloc()->initWithBytes(raw_data(chars), NS.UInteger(len(chars)), NS.UTF8StringEncoding)
 if text == nil {return false}
 defer text->release()
 ev := AK.Event.keyEventWithType(.KeyDown, {}, transmute(AK.EventModifierFlags)flags, 0, w.native_state.window->windowNumber(), nil, text, text, false, code)
 if ev == nil {return false}
 w.native_state.window->sendEvent(ev)
 return true
}

// Responder changes are confined to the probe's own window.
responder :: proc(w: ^window.Window, focused: bool) -> bool {
 if w == nil || !w.native_state.bound || w.native_state.window == nil || w.native_state.view == nil {return false}
 if focused {return window.request_focus(w)}
 return bool(w.native_state.window->makeFirstResponder(nil))
}
