#+build darwin
package smoke

import "core:fmt"
import "base:intrinsics"
import "core:os"
import "core:time"
import AK "vendor:darwin/AppKit"
import NS "core:sys/darwin/Foundation"
import host "../host"
import paint "../../../../vendor/gekko/scene_paint"
import window "../../../../vendor/gekko/window"
import fixture "../../../../vendor/gekko/window/fixture"

Driver :: struct {
 observation: Observation,
 hooks: Hook_Observation,
 phase_started: time.Time,
 close_count: int,
 timer: fixture.Fixture,
 window: ^window.Window,
 app: ^host.App,
 phase: int,
 samples: [8]Sample,
 ticks: int,
 initial_ok, close_requested, closed: bool,
 focus_requested, responder_ok, focus_reported: bool,
 workspace_before: i32,
 workspace_failed: bool,
 control: string,
 control_passed, down_disconnected, phase_failed: bool,
 option_frame_pending: bool,
}

start :: proc(h: ^paint.Host, w: ^window.Window) -> bool {
 a := (^host.App)(h.user)
 d := (^Driver)(a.observer_data)
 d.window = w
 d.phase_started = time.now()
 d.app = a
 return fixture.install_tick(&d.timer, w, tick, d)
}

stop :: proc(h: ^paint.Host, w: ^window.Window, reason: window.Reason) {
 a := (^host.App)(h.user)
 d := (^Driver)(a.observer_data)
 report := fixture.close(&d.timer, w)
 d.close_count += 1
 fmt.println("smoke fixture close:", report)
 d.closed = reason == .Requested && d.close_requested && report.status == .Closed && report.cause == .Close && report.cleanup == .Closed_Unverified && !report.active
 fmt.println("smoke close:", reason, "requested:", d.close_requested, "accepted:", d.closed)
 workspace_sample(d, "close")
 d.window = nil
}

tick :: proc(user: rawptr, rep: fixture.Report) {
 d := (^Driver)(user)
 workspace_sample(d, "tick")
 if d.workspace_failed {d.close_requested = true; window.request_close(d.window); return}
 d.ticks += 1
 if time.since(d.phase_started) >= 5 * time.Second {
  d.phase_failed = true
  fmt.eprintln("phase: deadline exceeded", d.phase, d.observation.name)
  fmt.eprintln("capture: error:", d.observation.capture_error, "captured:", d.observation.captured, "disposition seen:", d.observation.disposition_seen, "committed:", d.observation.committed)
  if d.window != nil {report_focus(d)}
  d.close_requested = true
  window.request_close(d.window)
  return
 }
 if !d.focus_requested {
  d.focus_requested = true
  d.responder_ok = window.request_focus(d.window)
 }
 if d.phase <= 0 && (!d.responder_ok || !d.hooks.focused || d.hooks.focuses == 0 || !d.app.editor.focused || !bool(d.window.native_state.window->isKeyWindow()) || (^NS.Object)(d.window.native_state.window->firstResponder()) != (^NS.Object)(d.window.native_state.view)) {
  return
 }
 if d.phase <= 0 && !d.focus_reported {
  // Frame metrics are populated by after_draw, which can run after focus.
  if !d.observation.captured {return}
  report_focus(d)
  workspace_sample(d, "readiness")
  w := d.window.native_state.window
  panel := intrinsics.objc_find_class("NSPanel")
  m := d.observation.metrics
  if w == nil || panel == nil || !intrinsics.objc_send(bool, w, "isKindOfClass:", panel) || m.width < 800 || m.height < 600 || d.workspace_failed {
   d.close_requested = true
   window.request_close(d.window)
   return
  }
  d.focus_reported = true
 }
 if d.control == "suppress-edge-highlight" && d.observation.name == "edge-selected" && d.observation.captured && d.observation.disposition_seen && d.observation.committed && !d.observation.pixels_ok {
  fmt.eprintln("control: edge-selected highlight pixel mismatch")
  d.control_passed = true
  d.close_requested = true
  window.request_close(d.window)
  return
 }
 if finish(&d.observation, d.window) {
  if time.since(d.phase_started) >= 5 * time.Second {
   d.phase_failed = true
   fmt.eprintln("phase: deadline exceeded", d.phase, d.observation.name)
   d.close_requested = true
   window.request_close(d.window)
   return
  }
  d.phase_started = time.now()
  step_ok := drag_step(d)
  if time.since(d.phase_started) >= 5 * time.Second {
   d.phase_failed = true
   fmt.eprintln("phase: deadline exceeded", d.phase, d.observation.name)
   d.close_requested = true
   window.request_close(d.window)
  } else if !step_ok {
   d.phase_failed = true
   fmt.eprintln("phase: drag: assertion or input failed", d.phase, d.observation.name)
   d.close_requested = true
   window.request_close(d.window)
  } else if d.initial_ok || d.control_passed {
   d.close_requested = true
   window.request_close(d.window)
  }
 }
}

report_focus :: proc(d: ^Driver) {
 w := d.window.native_state.window
 actual := (^NS.Object)(w->firstResponder())
 view := (^NS.Object)(d.window.native_state.view)
 fmt.println("initial focus: key:", bool(w->isKeyWindow()), "first responder:", actual, "view responder:", actual == view, "app active:", bool(AK.Application.sharedApplication()->isActive()), "responder accepted:", d.responder_ok, "editor focused:", d.app.editor.focused, "focus callbacks:", d.hooks.focuses, "hook focused:", d.hooks.focused)
}

configure :: proc(a: ^host.App, hooks: ^window.Hooks) {
 a.host.on_init = start
 a.host.on_close = stop
 if ((^Driver)(a.observer_data)).control == "suppress-edge-highlight" {a.suppress_edge_highlight = true}
 if ((^Driver)(a.observer_data)).control == "blank-scene" {a.suppress_decorations = true}
 install_hooks((^Driver)(a.observer_data), hooks)
}

run :: proc() -> int {
 control := os.get_env("NODETTO_SMOKE_CONTROL", context.temp_allocator)
 if control == "strip-8193" || control == "metric-mismatch" {
  workspace := Driver{}
  workspace.workspace_before = workspace_front()
  workspace_sample(&workspace, "baseline")
  if workspace.workspace_failed || !workspace_install(&workspace) {return 1}
  defer workspace_remove()
  mode, status := 1, 12
  if control == "metric-mismatch" {mode, status = 2, 13}
  ok := run_rejection(mode)
  workspace_sample(&workspace, "return")
  if ok && !workspace.workspace_failed {return status}
  return 1
 }
 d := Driver{phase = -4, control = control}
 if !init(&d.observation) {fmt.eprintln("phase: startup: capture initialization failed"); return 1}
 defer destroy(&d.observation)
 samples := [1]Sample{{0, 0, {20, 20, 20, 255}, 2}}
 if !arm(&d.observation, "warmup", samples[:]) {return 1}
 limit := 3
 a := host.App{observer_data = &d, configure_hooks = configure, after_draw = after_draw, history_limit_override = &limit}
 d.workspace_before = workspace_front()
 workspace_sample(&d, "baseline")
 if d.workspace_failed || !workspace_install(&d) {return 1}
 defer workspace_remove()
 result := host.run_app(&a, {title = "Nodetto smoke", width = 800, height = 600, utility_panel = true, activate = false})
 workspace_sample(&d, "return")
 gpu := a.window_result.gpu
 fmt.println("smoke terminal GPU: settled:", gpu.settled, "submitted:", gpu.submitted, "finished:", gpu.finished, "completed:", gpu.completed, "failed:", gpu.failed, "close count:", d.close_count)
 if d.phase_failed || d.workspace_failed || d.close_count != 1 || !gpu.settled || gpu.submitted != gpu.finished || gpu.finished != gpu.completed || gpu.failed != 0 {return 1}
 if d.control == "suppress-edge-highlight" && result == 0 && d.closed && d.control_passed {return 14}
 if d.control != "" {
  if result != 0 || !d.closed || !d.control_passed {return 1}
  if d.control == "blank-scene" {return 10}
  if d.control == "disconnected-down" {return 11}
  return 1
 }
 if result != 0 || !d.initial_ok || !d.closed {
  fmt.eprintln("phase: initial: frame or clean close failed")
  return 1
 }
 return 0
}

focus_evidence :: proc(d: ^Driver, label: string, before: int) {
 w := d.window.native_state.window
 fmt.println("focus-observation:", label, "callback delta:", d.hooks.focuses - before, "key:", bool(w->isKeyWindow()), "view responder:", w->firstResponder() == d.window.native_state.view, "hook focused:", d.hooks.focused, "editor focused:", d.app.editor.focused)
}
