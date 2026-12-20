#+build darwin
package smoke

import "core:fmt"
import "core:time"
import host "../host"
import paint "../../../../vendor/gekko/scene_paint"
import window "../../../../vendor/gekko/window"
import fixture "../../../../vendor/gekko/window/fixture"
import adapter "../../../gekko_adapter"

Rejection :: struct {
 timer: fixture.Fixture,
 started: time.Time,
 w: ^window.Window,
 app: ^host.App,
 original: window.Hooks,
 mode, ticks, dispositions, uncommitted: int,
 baseline: u32,
 armed, attempted, expected: bool,
 paint_error: paint.Error,
}

rejection_start :: proc(h: ^paint.Host, w: ^window.Window) -> bool {
 a := (^host.App)(h.user)
 d := (^Rejection)(a.observer_data)
 d.started = time.now()
 d.w = w
 return fixture.install_tick(&d.timer, w, rejection_tick, d)
}

rejection_close :: proc(h: ^paint.Host, w: ^window.Window, reason: window.Reason) {
 d := (^Rejection)((^host.App)(h.user).observer_data)
 if workspace_driver != nil {workspace_sample(workspace_driver, "rejection-close")}
 fixture.close(&d.timer, w)
}

rejection_disposition :: proc(user: rawptr, sequence: u32, committed: bool) {
 h := (^paint.Host)(user)
 d := (^Rejection)((^host.App)(h.user).observer_data)
 if d.armed {
  d.dispositions += 1
  if !committed {d.uncommitted += 1}
 }
 if d.original.disposition != nil {d.original.disposition(user, sequence, committed)}
}

rejection_draw :: proc(h: ^paint.Host, w: ^window.Window, frame: window.Frame) -> bool {
 a := (^host.App)(h.user)
 d := (^Rejection)(a.observer_data)
 if !d.armed {return host.draw(h, w, frame)}
 d.attempted = true
 if d.mode == 1 {
  if frame.metrics.pixel_w != 8_193 {return false}
  a.editor.document.origins = {[2]f64{-100, 0}, [2]f64{frame.metrics.width, 0}}
  d.expected = !host.draw(h, w, frame)
  return !d.expected
 }
 if !host.build_scene(a, frame.metrics) {return false}
 h.scene.generation += 1
 s := h.scene
 s.width, s.height, s.scale = frame.metrics.width + 1, frame.metrics.height, frame.metrics.scale
 d.paint_error = paint.draw(h.painter, frame, s)
 d.expected = d.paint_error == .Bad_Input
 return d.paint_error == .None
}

rejection_tick :: proc(user: rawptr, rep: fixture.Report) {
 d := (^Rejection)(user)
 d.ticks += 1
 if time.since(d.started) >= 5 * time.Second {
  fmt.eprintln("phase: rejection deadline exceeded; armed:", d.armed, "attempted:", d.attempted)
  window.request_close(d.w)
  return
 }
 if d.armed {return}
 gpu := window.gpu_snapshot(d.w)
 if !gpu.settled || gpu.submitted == 0 || gpu.submitted != gpu.finished || gpu.finished != gpu.completed || gpu.failed != 0 {return}
 if workspace_driver != nil {workspace_sample(workspace_driver, "rejection-readiness-before")}
 d.baseline = gpu.submitted
 if d.mode == 1 && !window.set_synthetic_drawable_size(d.w, 8_193, 600) {window.request_close(d.w); return}
 d.armed = true
 if workspace_driver != nil {workspace_sample(workspace_driver, "rejection-readiness-after")}
 window.request_display(d.w)
}

rejection_configure :: proc(a: ^host.App, hooks: ^window.Hooks) {
 d := (^Rejection)(a.observer_data)
 d.app = a
 d.original = hooks^
 hooks.disposition = rejection_disposition
 a.host.on_init = rejection_start
 a.host.on_close = rejection_close
 a.host.draw = rejection_draw
}

run_rejection :: proc(mode: int) -> bool {
 d := Rejection{mode = mode}
 if mode == 1 {
  strips, ok := adapter.prepare_strips({0, 50}, {8192, 50}, {8192, 100}, {8192, 100})
  if !ok || strips.past - strips.first != 8192 {return false}
 }
 a := host.App{observer_data = &d, configure_hooks = rejection_configure}
 _ = host.run_app(&a, {title = "Nodetto rejection", width = 800, height = 600, activate = false})
 r := a.window_result
 fmt.eprintln("draw rejection:", mode, "paint reason:", d.paint_error, "window reason:", r.reason, "failure:", r.failure, "diagnostic:", window.result_diag(&r), "dispositions:", d.dispositions, "uncommitted:", d.uncommitted, "baseline submissions:", d.baseline, "terminal submissions:", r.gpu.submitted, "settled:", r.gpu.settled, "finished:", r.gpu.finished, "completed:", r.gpu.completed, "failed:", r.gpu.failed)
 return time.since(d.started) < 5 * time.Second && d.attempted && d.expected && d.dispositions == 1 && d.uncommitted == 1 && r.failure == .Draw_Rejected && r.reason == .Failure && r.gpu.settled && r.gpu.submitted == d.baseline && r.gpu.finished == r.gpu.submitted && r.gpu.completed == r.gpu.finished && r.gpu.failed == 0
}
