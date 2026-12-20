#+build darwin
package smoke

import "base:intrinsics"
import "core:math"
import "core:fmt"
import AK "vendor:darwin/AppKit"
import CG "core:sys/darwin/CoreGraphics"
import CF "core:sys/darwin/CoreFoundation"
import NS "core:sys/darwin/Foundation"
import window "../../../../vendor/gekko/window"

wheel_location :: proc(cg: CG.EventRef, x, y: f64) -> (NS.Point, bool) {
 CG.EventSetLocation(cg, {x, y})
 ev := AK.Event.eventWithCGEvent(cg)
 if ev == nil {return {}, false}
 return ev->locationInWindow(), true
}

wheel :: proc(d: ^Driver) -> bool {
 w := d.window
 if w == nil || !w.native_state.bound || w.native_state.view == nil {return false}
 view := w.native_state.view
 b := view->bounds()
 anchor := [2]f64{120, 137}
 target := view->convertPoint_toView({b.origin.x + NS.Float(anchor.x), b.origin.y + b.size.height - NS.Float(anchor.y)}, nil)
 cg := CG.EventCreateScrollWheelEvent2(nil, .Pixel, 2, 120, 0, 0)
 if cg == nil {return false}
 defer CF.Release(auto_cast cg)
 CG.EventSetFlags(cg, {.FlagMaskCommand})
 origin, ok := wheel_location(cg, 0, 0)
 if !ok {return false}
 px, okx := wheel_location(cg, 100, 0)
 py, oky := wheel_location(cg, 0, 100)
 if !okx || !oky {return false}
 ax, ay := f64(px.x-origin.x)/100, f64(px.y-origin.y)/100
 bx, by := f64(py.x-origin.x)/100, f64(py.y-origin.y)/100
 det := ax*by - ay*bx
 if math.abs(det) < 0.5 {return false}
 tx, ty := f64(target.x-origin.x), f64(target.y-origin.y)
 loc, valid := wheel_location(cg, (tx*by-ty*bx)/det, (ty*ax-tx*ay)/det)
 if !valid || math.abs(f64(loc.x-target.x)) > 1 || math.abs(f64(loc.y-target.y)) > 1 {return false}
 ev := AK.Event.eventWithCGEvent(cg)
 if ev == nil {return false}
 dx, dy := f64(ev->scrollingDeltaX()), f64(ev->scrollingDeltaY())
 precise := bool(ev->hasPreciseScrollingDeltas())
 e := &d.app.editor
 if e.ticks != 100 || dx != 0 || dy <= 0 || !precise {return false}
 old_offset := e.offset
 before := d.hooks.scrolls
 workspace_sample(d, "wheel-before")
 intrinsics.objc_send(nil, view, "scrollWheel:", ev)
 workspace_sample(d, "wheel-after")
 s := d.hooks.scroll
 if d.workspace_failed || d.hooks.scrolls != before+1 || s.dx != dx || s.dy != dy || s.precise != precise || s.modifiers != (window.Modifiers{.Command}) || math.abs(s.x-anchor.x) > 1 || math.abs(s.y-anchor.y) > 1 {return false}
 expected := int(math.round(100 * math.exp(0.0015 * dy)))
 if e.ticks != expected || e.ticks == 100 || e.offset == old_offset {return false}
 anchor_preserved := true
 for i in 0..<2 {
  delivered := [2]f64{s.x, s.y}
  before_world := delivered[i] - old_offset[i]
  after_world := delivered[i] * 100 / f64(e.ticks) - e.offset[i]
  if math.abs(before_world-after_world) > 0.01 {anchor_preserved = false}
 }
 fmt.println("smoke wheel: dx:", s.dx, "dy:", s.dy, "precise:", s.precise, "command:", .Command in s.modifiers, "anchor:", s.x, s.y, "ticks:", e.ticks, "offset:", e.offset, "anchor preserved:", anchor_preserved)
 if !anchor_preserved {return false}
 return true
}
