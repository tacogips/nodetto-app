#+build darwin
package host

import "core:bytes"
import "core:fmt"
import "core:os"
import "core:strings"
import document "../../../document"
import editor "../../../editor"
import adapter "../../../gekko_adapter"
import paint "../../../../vendor/gekko/scene_paint"
import ui "../../../../vendor/gekko/ui"
import window "../../../../vendor/gekko/window"
NODETTO_PAGE_PROBE :: #config(NODETTO_PAGE_PROBE, false)
import "core:time"
import fixture "../../../../vendor/gekko/window/fixture"
import probe_input "../probe_input"
when NODETTO_PAGE_PROBE {
 foreign import page_probe_libc "system:c"
 foreign page_probe_libc {
  @(link_name = "rename") page_probe_rename :: proc(old, new: cstring) -> i32 ---
 }
}

Page_Session :: struct {
 preview: bool,
 probe: bool,
 probe_interaction, probe_input_done, probe_drag, probe_save, probe_connector: bool,
 selected_connector: string,
 phase: int,
 last_completed: u32,
 probe_timer: fixture.Fixture,
 probe_window: ^window.Window,
 probe_started: time.Time,
 probe_completed, probe_closed: bool,
 probe_draws: int,
 probe_quads: int,
 probe_cursor_before: int,
 probe_destination, probe_preview, probe_original: [2]f64,
 metrics, probe_initial_metrics: window.Metrics,
 probe_initial_quads: int,
 host: paint.Host,
 painter: paint.Painter,
 scene: ui.Window,
 controller: editor.Page_Controller,
 source: ^document.Source,
 diagnostic: string,
}

page_pointer :: proc(w: ^window.Window, user: rawptr, event: window.Pointer) {
 a := (^Page_Session)((^paint.Host)(user).user)
 point := [2]f64{event.x, event.y}
 #partial switch event.kind {
 case .Down:
  delete(a.selected_connector); a.selected_connector = ""
  if !editor.page_begin(&a.controller, point) && a.controller.focused {
   scene, ok := editor.page_scene(&a.controller)
   if ok {
    m := a.metrics
    extent := [2]f64{m.width, m.height}
    pixels := [2]int{m.pixel_w, m.pixel_h}
    scale := f64(a.controller.ticks)/100
    for i := len(a.controller.content.snapshot.connectors)-1; i >= 0; i -= 1 {
     edge := a.controller.content.snapshot.connectors[i]
     if edge.page_id != a.controller.page_id {continue}
     points: [2][2]f64
     found: [2]bool
     for el in scene.elements {
      if el.id == edge.from_id {points[0] = ([2]f64{el.x+el.w/2, el.y+el.h/2}+a.controller.offset)*scale; found[0] = true}
      if el.id == edge.to_id {points[1] = ([2]f64{el.x+el.w/2, el.y+el.h/2}+a.controller.offset)*scale; found[1] = true}
     }
     if !found[0] || !found[1] {continue}
     strips, valid := adapter.prepare_page_strips(points[0], points[1], extent, pixels)
     if valid && adapter.page_strips_hit(strips, point, extent, pixels) {
      a.selected_connector = strings.clone(edge.id)
      break
     }
    }
   }
  }
 case .Drag: _ = editor.page_move(&a.controller, point)
 case .Up: _ = editor.page_release(&a.controller, point)
 case: return
 }
 window.request_display(w)
}

page_focus :: proc(w: ^window.Window, user: rawptr, active: bool) {
 a := (^Page_Session)((^paint.Host)(user).user)
 if active {editor.page_focus(&a.controller)} else {editor.page_blur(&a.controller)}
 window.request_display(w)
}

page_scroll :: proc(w: ^window.Window, user: rawptr, event: window.Scroll) {
 a := (^Page_Session)((^paint.Host)(user).user)
 changed := false
 if .Command in event.modifiers || .Control in event.modifiers {
  ticks, ok := adapter.wheel_ticks(a.controller.ticks, event.dy, event.precise)
  if ok {changed = editor.page_zoom(&a.controller, {event.x, event.y}, ticks)}
 } else {changed = editor.page_pan(&a.controller, {event.dx, event.dy})}
 if changed {window.request_display(w)}
}

page_key :: proc(w: ^window.Window, user: rawptr, event: window.Key) -> bool {
 a := (^Page_Session)((^paint.Host)(user).user)
 if event.kind != .Down || !a.controller.focused || a.controller.captured {return false}
 if event.key_code == 1 && .Command in event.modifiers && .Shift not_in event.modifiers && .Option not_in event.modifiers && .Control not_in event.modifiers {
  changed := !bytes.equal(a.source.doc.snapshot.bytes, a.controller.content.snapshot.bytes)
  result := document.source_save_working(a.source, {changed = changed}, &a.controller.content)
  #partial switch result {
  case .Saved: a.diagnostic = "Saved"
  case .Unchanged: a.diagnostic = "No changes"
  case .Stale: a.diagnostic = "Save conflict: source changed"
  case .Postcommit_Failed: a.diagnostic = "Save uncertain: check file on disk"
  case: a.diagnostic = "Save failed"
  }
  fmt.eprintln("Nodetto:", a.diagnostic)
  window.request_display(w)
  return true
 }
 if .Command not_in event.modifiers || .Option in event.modifiers || .Control in event.modifiers {return false}
 if event.key_code == 6 {
  if .Shift in event.modifiers {_ = editor.page_redo(&a.controller)} else {_ = editor.page_undo(&a.controller)}
 } else if event.key_code == 16 {_ = editor.page_redo(&a.controller)} else {return false}
 window.request_display(w)
 return true
}

page_draw :: proc(h: ^paint.Host, w: ^window.Window, frame: window.Frame) -> bool {
 a := (^Page_Session)(h.user)
 a.metrics = frame.metrics
 if a.preview {a.probe_draws += 1}
 when NODETTO_PAGE_PROBE {if a.probe {a.probe_draws += 1}}
 m := frame.metrics
 if ui.begin_frame(&a.scene, {0, 0, f32(m.width), f32(m.height)}) != .None {return false}
 scene, ok := editor.page_scene(&a.controller)
 if !ok {return false}
 scale := f64(a.controller.ticks)/100
 extent := [2]f64{m.width, m.height}
 pixels := [2]int{m.pixel_w, m.pixel_h}
 when NODETTO_PAGE_PROBE {if a.probe {a.probe_quads = 0}}
 // Resolve endpoints against the same transient scene as the node fills.
 for edge in a.controller.content.snapshot.connectors {
  if edge.page_id != a.controller.page_id {continue}
  points: [2][2]f64
  found: [2]bool
  for el in scene.elements {
   if el.id == edge.from_id {points[0] = ([2]f64{el.x+el.w/2, el.y+el.h/2} + a.controller.offset)*scale; found[0] = true}
   if el.id == edge.to_id {points[1] = ([2]f64{el.x+el.w/2, el.y+el.h/2} + a.controller.offset)*scale; found[1] = true}
  }
  if !found[0] || !found[1] {return false}
  strips, valid := adapter.prepare_page_strips(points[0], points[1], extent, pixels)
  if !valid {return false}
  when NODETTO_PAGE_PROBE {visible_count := 0}
  tint := [4]f32{0.9, 0.9, 0.9, 1}
  if edge.id == a.selected_connector {tint = {1, 0.65, 0.1, 1}}
  for i := strips.range.first; i < strips.range.past; i += strips.stride {
   p, z, visible := adapter.page_strip_box(strips, i, extent, pixels)
   if visible && ui.add_decoration(&a.scene, {f32(p.x), f32(p.y), f32(z.x), f32(z.y)}, .Ordinary, tint) != .None {return false}
   when NODETTO_PAGE_PROBE {
    if visible && a.probe {
     if p.x < 0 || p.y < 0 || p.x+z.x > extent.x || p.y+z.y > extent.y || !adapter.page_strips_hit(strips, p+z/2, extent, pixels) {return false}
     visible_count += 1
     a.probe_quads += 1
    }
   }
  }
  when NODETTO_PAGE_PROBE {if a.probe && a.phase == 0 && os.get_env("NODETTO_PAGE_PROBE", context.temp_allocator) == "dense" {fmt.println("page dense edge:", edge.id, "quads:", visible_count)}}
 }
 for el in scene.elements {
  p := ([2]f64{el.x, el.y}+a.controller.offset)*scale
  z := [2]f64{el.w, el.h}*scale
  if ui.add_decoration(&a.scene, {f32(p.x), f32(p.y), f32(z.x), f32(z.y)}, .Ordinary, {0.3, 0.5, 0.8, 1}) != .None {return false}
  if el.id == a.controller.selected_id {
   x,y,ww,hh := f32(p.x),f32(p.y),f32(z.x),f32(z.y)
   border := [4][4]f32{{x,y,ww,2},{x,y+hh-2,ww,2},{x,y,2,hh},{x+ww-2,y,2,hh}}
   for b in border {
    if ui.add_decoration(&a.scene, {b[0],b[1],b[2],b[3]}, .Ordinary, {1,1,1,1}) != .None {return false}
   }
  }
 }
 if _, err := ui.commit_frame(&a.scene); err != .None {return false}
 h.scene.generation += 1
 s := h.scene
 s.width, s.height, s.scale = m.width, m.height, m.scale
 labels := [1]paint.Label{{text = a.diagnostic, family = "Helvetica", size_pt = 14, tint = {1,1,1,1}, baseline = {10,20}, clip = {0,0,f32(m.width),f32(m.height)}}}
 if len(a.diagnostic) > 0 {s.labels = labels[:]}
 return paint.draw(h.painter, frame, s) == .None
}

page_preview_start :: proc(h: ^paint.Host, w: ^window.Window) -> bool {
 a := (^Page_Session)(h.user)
 a.probe_window = w
 a.probe_started = time.now()
 return fixture.install_tick(&a.probe_timer, w, page_preview_tick, a)
}

page_preview_tick :: proc(user: rawptr, rep: fixture.Report) {
 a := (^Page_Session)(user)
 gpu := window.gpu_snapshot(a.probe_window)
 if a.probe_draws > 0 && gpu.submitted > 0 && gpu.settled && gpu.finished == gpu.completed && gpu.failed == 0 {
  a.probe_completed = true
  window.request_close(a.probe_window)
 } else if time.since(a.probe_started) >= 5 * time.Second {
  window.request_close(a.probe_window)
 }
}

page_preview_close :: proc(h: ^paint.Host, w: ^window.Window, reason: window.Reason) {
 a := (^Page_Session)(h.user)
 a.probe_closed = true
 fixture.close(&a.probe_timer, w)
}

when NODETTO_PAGE_PROBE {
page_probe_start :: proc(h: ^paint.Host, w: ^window.Window) -> bool {
 a := (^Page_Session)(h.user)
 a.probe_window = w
 a.probe_started = time.now()
 return fixture.install_tick(&a.probe_timer, w, page_probe_tick, a)
}

page_probe_tick :: proc(user: rawptr, rep: fixture.Report) {
 a := (^Page_Session)(user)
 gpu := window.gpu_snapshot(a.probe_window)
 if time.since(a.probe_started) >= 5 * time.Second {
  fmt.eprintln("page probe: completion timeout")
  window.request_close(a.probe_window)
  return
 }
 if a.probe_drag {
  if a.probe_draws == 0 || gpu.submitted == 0 || !gpu.settled || gpu.finished != gpu.completed || gpu.failed != 0 || gpu.completed <= a.last_completed {return}
  a.last_completed = gpu.completed
  fmt.println("page probe step:", a.phase, "cursor:", a.controller.history_cursor, "submitted:", gpu.submitted, "completed:", gpu.completed)
  at := [2]f64{50, 40}
  if a.phase == 0 {
   before := a.controller.offset
   _, ok := window.send_synthetic_scroll(a.probe_window, 20, 15, &at, {})
   if !ok || a.controller.offset == before {
    fmt.eprintln("page probe: pan failed")
    window.request_close(a.probe_window)
    return
   }
   a.phase = 1
  } else if a.phase == 1 {
   before := a.controller.ticks
   _, ok := window.send_synthetic_scroll(a.probe_window, 20, 0, &at, {.Command})
   if !ok || a.controller.ticks == before {
    fmt.eprintln("page probe: zoom failed")
    window.request_close(a.probe_window)
    return
   }
   a.phase = 2
  } else if a.phase == 2 {
   scale := f64(a.controller.ticks)/100
   start := ([2]f64{50, 40} + a.controller.offset)*scale
   a.probe_destination = ([2]f64{200, 140} + a.controller.offset)*scale
   if !window.send_synthetic_mouse(a.probe_window, .Down, start.x, start.y, through_window = true) || !a.controller.captured || a.controller.selected_id != "b" {
    fmt.eprintln("page probe: drag press failed")
    window.request_close(a.probe_window); return
   }
   a.phase = 3
  } else if a.phase == 3 {
   p := a.probe_destination
   if !window.send_synthetic_mouse(a.probe_window, .Drag, p.x, p.y, through_window = true) || !a.controller.captured {
    fmt.eprintln("page probe: drag capture failed")
    window.request_close(a.probe_window); return
   }
   scene, ok := editor.page_scene(&a.controller)
   if !ok {fmt.eprintln("page probe: preview scene failed"); window.request_close(a.probe_window); return}
   incident := false
   for edge in a.controller.content.snapshot.connectors {
    if edge.page_id != a.controller.page_id || (edge.from_id != a.controller.selected_id && edge.to_id != a.controller.selected_id) {continue}
    incident = true
    points: [2][2]f64
    found: [2]bool
    for el in scene.elements {
     if el.id == edge.from_id {points[0] = {el.x + el.w/2, el.y + el.h/2}; found[0] = true}
     if el.id == edge.to_id {points[1] = {el.x + el.w/2, el.y + el.h/2}; found[1] = true}
    }
    if !found[0] || !found[1] {fmt.eprintln("page probe: edge endpoints missing"); window.request_close(a.probe_window); return}
    fmt.println("page drag edge:", edge.id, "from:", points[0], "to:", points[1])
   }
   if !incident || a.controller.preview == a.controller.original {fmt.eprintln("page probe: missing drag preview"); window.request_close(a.probe_window); return}
   a.probe_original = a.controller.original
   a.probe_preview = a.controller.preview
   a.probe_cursor_before = a.controller.history_cursor
   fmt.println("page drag preview: selected:", a.controller.selected_id, "position:", a.controller.preview, "cursor:", a.probe_cursor_before)
   a.phase = 4
  } else if a.phase == 4 {
   p := a.probe_destination
   if !window.send_synthetic_mouse(a.probe_window, .Up, p.x, p.y, through_window = true) || a.controller.captured {
    fmt.eprintln("page probe: drag release failed")
    window.request_close(a.probe_window); return
   }
   a.phase = 5
  } else if a.phase == 5 {
   found := false
   for n in a.controller.content.snapshot.nodes {
    if n.page_id == a.controller.page_id && n.id == a.controller.selected_id {
     if n.origin != a.probe_preview {fmt.eprintln("page probe: drag commit failed"); window.request_close(a.probe_window); return}
     fmt.println("page drag committed: selected:", n.id, "position:", n.origin, "cursor before:", a.probe_cursor_before, "after:", a.controller.history_cursor)
     found = true
    }
   }
   if !found || a.controller.history_cursor != a.probe_cursor_before + 1 {fmt.eprintln("page probe: committed node missing or history incorrect"); window.request_close(a.probe_window); return}
   if !window.send_synthetic_key(a.probe_window, .Down, 6, "z", 1 << 20) {fmt.eprintln("page probe: undo dispatch failed"); window.request_close(a.probe_window); return}
   a.phase = 6
  } else if a.phase == 6 || a.phase == 7 || a.phase == 9 {
   expected := a.probe_preview
   cursor := a.probe_cursor_before + 1
   if a.phase == 6 {expected = a.probe_original; cursor = a.probe_cursor_before}
   found := false
   for n in a.controller.content.snapshot.nodes {
    if n.page_id == a.controller.page_id && n.id == "b" {
     found = n.origin == expected
     fmt.println("page probe document: phase:", a.phase, "position:", n.origin, "cursor:", a.controller.history_cursor, "submitted:", gpu.submitted, "completed:", gpu.completed)
    }
   }
   if !found || a.controller.history_cursor != cursor {fmt.eprintln("page probe: document or history mismatch"); window.request_close(a.probe_window); return}
   if a.phase == 6 {
    if !window.send_synthetic_key(a.probe_window, .Down, 6, "Z", (1 << 20) | (1 << 17)) {fmt.eprintln("page probe: redo dispatch failed"); window.request_close(a.probe_window); return}
    a.phase = 7
   } else if a.phase == 7 {
    p := a.probe_destination
    if !window.send_synthetic_mouse(a.probe_window, .Down, p.x, p.y, through_window = true) || !window.send_synthetic_mouse(a.probe_window, .Drag, p.x+20, p.y+20, through_window = true) || !a.controller.captured {fmt.eprintln("page probe: cancellation drag failed"); window.request_close(a.probe_window); return}
    a.phase = 8
   } else {
    a.phase = 10
    window.request_display(a.probe_window)
   }
  } else if a.phase == 8 {
   p := a.probe_destination
   if !probe_input.responder(a.probe_window, false) || a.controller.captured || a.controller.focused || !window.send_synthetic_mouse(a.probe_window, .Up, p.x+20, p.y+20, through_window = true) || !probe_input.responder(a.probe_window, true) {fmt.eprintln("page probe: responder recovery failed"); window.request_close(a.probe_window); return}
   a.phase = 9
   window.request_display(a.probe_window)
  } else if a.phase == 10 && a.probe_save {
   if !window.send_synthetic_key(a.probe_window, .Down, 1, "s", 1 << 20) || a.diagnostic != "Saved" {fmt.eprintln("page probe: transformed save failed"); window.request_close(a.probe_window); return}
   fmt.println("page transformed save: destination:", a.probe_destination)
   a.phase = 11
  } else {
   m := a.metrics
   fmt.println("page drag: offset:", a.controller.offset, "ticks:", a.controller.ticks, "width:", m.width, "height:", m.height, "pixel width:", m.pixel_w, "pixel height:", m.pixel_h, "scale:", m.scale)
   a.probe_completed = true
   window.request_close(a.probe_window)
  }
  return
 }
 if os.get_env("NODETTO_PAGE_PROBE", context.temp_allocator) == "dense" {
  if a.probe_draws == 0 || gpu.submitted == 0 || !gpu.settled || gpu.finished != gpu.completed || gpu.failed != 0 || gpu.completed <= a.last_completed {return}
  if a.phase == 0 {
   a.probe_initial_metrics = a.metrics
   a.probe_initial_quads = a.probe_quads
   a.last_completed = gpu.completed
   if a.probe_initial_quads <= 8198 || !window.resize_content_by(a.probe_window, -200, -150) {
    fmt.eprintln("page dense: resize failed"); window.request_close(a.probe_window); return
   }
   a.phase = 1
   window.request_display(a.probe_window)
   return
  }
  m := a.metrics
  old := a.probe_initial_metrics
  if m.pixel_w == old.pixel_w && m.pixel_h == old.pixel_h {return}
  if !page_probe_dense_pick(a) {fmt.eprintln("page dense: resized picking failed"); window.request_close(a.probe_window); return}
  fmt.println("page dense resize: initial quads:", a.probe_initial_quads, "initial pixels:", old.pixel_w, old.pixel_h, "resized pixels:", m.pixel_w, m.pixel_h, "completed:", gpu.completed, "previous:", a.last_completed)
  a.probe_completed = true
  window.request_close(a.probe_window)
  return
 }
 if a.probe_connector && !a.probe_input_done && a.probe_draws > 0 && gpu.settled && gpu.submitted > 0 {
  a.probe_input_done = true
  if !page_probe_connector(a) {fmt.eprintln("page probe: connector selection failed"); window.request_close(a.probe_window)}
  return
 }
 if a.probe_interaction && !a.probe_input_done && a.probe_draws > 0 && gpu.settled && gpu.submitted > 0 {
  a.probe_input_done = true
  if !page_probe_input(a) {
   fmt.eprintln("page probe: input journey failed")
   window.request_close(a.probe_window)
  }
  return
 }
 if a.probe_draws > 0 && gpu.submitted > 0 && gpu.settled && gpu.finished == gpu.completed && gpu.failed == 0 {
  a.probe_completed = true
  window.request_close(a.probe_window)
 } else if time.since(a.probe_started) >= 5 * time.Second {
  fmt.eprintln("page probe: completion timeout")
  window.request_close(a.probe_window)
 }
}

// Pick a visible resized strip using the exact box sent to the presentation.
page_probe_dense_pick :: proc(a: ^Page_Session) -> bool {
 scene, ok := editor.page_scene(&a.controller)
 if !ok || !probe_input.responder(a.probe_window, true) {return false}
 edge := a.controller.content.snapshot.connectors[len(a.controller.content.snapshot.connectors)-1]
 points: [2][2]f64
 found: [2]bool
 scale := f64(a.controller.ticks)/100
 for el in scene.elements {
  if el.id == edge.from_id {points[0] = ([2]f64{el.x+el.w/2, el.y+el.h/2}+a.controller.offset)*scale; found[0] = true}
  if el.id == edge.to_id {points[1] = ([2]f64{el.x+el.w/2, el.y+el.h/2}+a.controller.offset)*scale; found[1] = true}
 }
 if !found[0] || !found[1] {return false}
 m := a.metrics
 extent := [2]f64{m.width, m.height}
 pixels := [2]int{m.pixel_w, m.pixel_h}
 strips, valid := adapter.prepare_page_strips(points[0], points[1], extent, pixels)
 if !valid {return false}
 for i := strips.range.first; i < strips.range.past; i += strips.stride {
  p, z, visible := adapter.page_strip_box(strips, i, extent, pixels)
  if !visible || p.x < 0 || p.y < 0 || p.x+z.x > extent.x || p.y+z.y > extent.y {continue}
  point := p+z/2
  if point.x < extent.x/3 || point.y < extent.y/3 || point.x > extent.x*0.8 || point.y > extent.y*0.8 {continue}
  if !adapter.page_strips_hit(strips, point, extent, pixels) {return false}
  if !probe_input.mouse(a.probe_window, .Down, point.x, point.y) || a.selected_connector != edge.id || a.controller.captured {return false}
  if !probe_input.mouse(a.probe_window, .Up, point.x, point.y) {return false}
  fmt.println("page dense resized pick:", edge.id, "point:", point.x, point.y, "box:", p.x, p.y, z.x, z.y)
  return true
 }
 return false
}

// Exercise the same native dispatch used by the editor on a separated-node fixture.
page_probe_connector :: proc(a: ^Page_Session) -> bool {
 w := a.probe_window
 c := &a.controller
 if !probe_input.responder(w, true) {return false}
 at := [2]f64{50, 40}
 if _, ok := window.send_synthetic_scroll(w, 20, 15, &at, {}); !ok {return false}
 if _, ok := window.send_synthetic_scroll(w, 20, 0, &at, {.Command}); !ok {return false}
 scale := f64(c.ticks)/100
 middle := ([2]f64{200, 60}+c.offset)*scale
 node := ([2]f64{60, 60}+c.offset)*scale
 miss := ([2]f64{200, 150}+c.offset)*scale
 before := strings.clone(string(c.content.snapshot.bytes)); defer delete(before)
 if !probe_input.mouse(w, .Down, middle.x, middle.y) || a.selected_connector != "e" || c.captured || c.selected_id != "" {return false}
 if !probe_input.mouse(w, .Drag, middle.x+10, middle.y+10) || !probe_input.mouse(w, .Up, middle.x+10, middle.y+10) || c.history_cursor != 0 || string(c.content.snapshot.bytes) != before {return false}
 if !probe_input.mouse(w, .Down, miss.x, miss.y) || a.selected_connector != "" || c.selected_id != "" {return false}
 if !probe_input.mouse(w, .Up, miss.x, miss.y) {return false}
 if !probe_input.mouse(w, .Down, node.x, node.y) || a.selected_connector != "" || c.selected_id != "a" || !c.captured {return false}
 if !probe_input.mouse(w, .Up, node.x, node.y) || c.history_cursor != 0 || string(c.content.snapshot.bytes) != before {return false}
 fmt.println("page connector selection: middle miss node precedence")
 return true
}

// Dispatch through the owned native window and observe the production controller.
page_probe_input :: proc(a: ^Page_Session) -> bool {
 w := a.probe_window
 c := &a.controller
 if !probe_input.responder(w, true) {return false}
 if !probe_input.mouse(w, .Down, 50, 40) || !probe_input.mouse(w, .Drag, 70, 55) {return false}
 if !c.captured || c.selected_id != "b" || c.preview != ([2]f64{60, 45}) {return false}
 scene, ok := editor.page_scene(c)
 if !ok {return false}
 endpoint := [2]f64{}
 for el in scene.elements {if el.id == "b" {endpoint = {el.x + el.w/2, el.y + el.h/2}}}
 if endpoint != ([2]f64{120, 80}) {return false}
 if !probe_input.mouse(w, .Up, 70, 55) || c.captured || c.history_cursor != 1 {return false}
 if !probe_input.key_down(w, 6, "z", 1 << 20) || c.history_cursor != 0 {return false}
 if !probe_input.key_down(w, 6, "Z", (1 << 20) | (1 << 17)) || c.history_cursor != 1 {return false}
 if !probe_input.mouse(w, .Down, 70, 55) || !probe_input.mouse(w, .Drag, 80, 65) {return false}
 if !c.captured || !probe_input.responder(w, false) || c.captured || c.focused {return false}
 if !probe_input.mouse(w, .Up, 80, 65) || c.history_cursor != 1 {return false}
 if a.probe_save {
  conflict := os.get_env("NODETTO_PAGE_CONFLICT", context.temp_allocator) == "1"
  if conflict {
   parent := string(a.source.parent_path)
   aside := fmt.tprintf("%s-aside", parent)
   replacement := fmt.tprintf("%s-replacement", parent)
   if page_probe_rename(a.source.parent_path, strings.clone_to_cstring(aside, context.temp_allocator)) != 0 {return false}
   if page_probe_rename(strings.clone_to_cstring(replacement, context.temp_allocator), a.source.parent_path) != 0 {return false}
  }
  if !probe_input.responder(w, true) || !probe_input.key_down(w, 1, "s", 1 << 20) {return false}
  failed := os.get_env("NODETTO_DOCUMENT_PROBE", context.temp_allocator) == "fail_publish"
  if conflict {
   if a.diagnostic != "Save conflict: source changed" || bytes.equal(a.source.doc.snapshot.bytes, c.content.snapshot.bytes) || c.history_cursor != 1 {return false}
   scene_after, scene_ok := editor.page_scene(c)
   if !scene_ok {return false}
   visible := false
   for el in scene_after.elements {if el.id == "b" && el.x == 60 && el.y == 45 {visible = true}}
   if !visible || !probe_input.key_down(w, 6, "z", 1 << 20) || c.history_cursor != 0 {return false}
   fmt.println("page save: stale conflict dirty visible and undoable")
  } else if failed {
   if a.diagnostic != "Save failed" || bytes.equal(a.source.doc.snapshot.bytes, c.content.snapshot.bytes) {return false}
   if !probe_input.key_down(w, 6, "z", 1 << 20) || c.history_cursor != 0 {return false}
   fmt.println("page save: publication failure dirty and undoable")
  } else {
   if a.diagnostic != "Saved" || !bytes.equal(a.source.doc.snapshot.bytes, c.content.snapshot.bytes) {return false}
   if !probe_input.key_down(w, 1, "s", 1 << 20) || a.diagnostic != "No changes" {return false}
   fmt.println("page save: saved and unchanged")
  }
 }
 fmt.println("page interaction: selected:", c.selected_id, "preview endpoint:", endpoint.x, endpoint.y, "undo redo cursor:", c.history_cursor, "blur cancelled:", !c.captured)
 return true
}

page_probe_close :: proc(h: ^paint.Host, w: ^window.Window, reason: window.Reason) {
 a := (^Page_Session)(h.user)
 a.probe_closed = true
 fixture.close(&a.probe_timer, w)
}

}

// The caller retains source ownership until the blocking window session returns.
run_page :: proc(source: ^document.Source, page_id: string, config: window.Config) -> int {
 a: Page_Session
 run_config := config
 a.source = source
 a.preview = os.get_env("NODETTO_PUBLIC_PREVIEW", context.temp_allocator) == "1" && !config.activate
 when NODETTO_PAGE_PROBE {
  mode := os.get_env("NODETTO_PAGE_PROBE", context.temp_allocator)
  if mode != "" && mode != "frame" && mode != "dense" && mode != "interaction" && mode != "drag" && mode != "save" && mode != "connector" && mode != "transform-save" {fmt.eprintln("page probe: invalid mode"); return 1}
  a.probe = mode == "frame" || mode == "dense" || mode == "interaction" || mode == "drag" || mode == "save" || mode == "connector" || mode == "transform-save"
  a.probe_connector = mode == "connector"
  a.probe_drag = mode == "drag" || mode == "transform-save"
  a.probe_interaction = mode == "interaction" || mode == "save"
  a.probe_save = mode == "save" || mode == "transform-save"
  if a.probe {run_config.activate = false; run_config.utility_panel = true}
 }
 controller, ok := editor.page_init(source.doc.snapshot.bytes, page_id)
 if !ok {fmt.eprintln("Nodetto: invalid page:", page_id); return 1}
 a.controller = controller
 defer editor.page_destroy(&a.controller)
 defer delete(a.selected_connector)
 nodes, edges := 0, 0
 for n in a.controller.content.snapshot.nodes {if n.page_id == page_id {nodes += 1}}
 for e in a.controller.content.snapshot.connectors {if e.page_id == page_id {edges += 1}}
 ui.window_init(&a.scene)
 defer ui.window_close(&a.scene)
 if err := paint.init(&a.painter, {max_quads = nodes + 4 + 256*edges, max_labels = 1}); err != .None {fmt.eprintln("Nodetto: painter initialization failed:", err); return 1}
 defer paint.destroy(&a.painter)
 a.host = {painter = &a.painter, user = &a, draw = page_draw, scene = {scene = &a.scene, generation = 1, clear = {0.08,0.08,0.08,1}}}
 if a.preview {a.host.on_init = page_preview_start; a.host.on_close = page_preview_close}
 when NODETTO_PAGE_PROBE {if a.probe {a.host.on_init = page_probe_start; a.host.on_close = page_probe_close}}
 hooks := paint.hooks()
 hooks.pointer = page_pointer; hooks.focus = page_focus; hooks.scroll = page_scroll; hooks.key = page_key
 result := window.run(run_config, hooks, &a.host)
 if !window.result_ok(result) {fmt.eprintln("Nodetto window failed:", result); return 1}
 if a.preview {
  gpu := result.gpu
  if !a.probe_completed || !a.probe_closed || !gpu.settled || gpu.submitted == 0 || gpu.submitted != gpu.finished || gpu.finished != gpu.completed || gpu.failed != 0 {fmt.eprintln("page preview: incomplete"); return 1}
  m := a.metrics
  fmt.println("page preview: page:", a.controller.page_id, "nodes:", nodes, "connectors:", edges, "draws:", a.probe_draws, "width:", m.width, "height:", m.height, "pixel width:", m.pixel_w, "pixel height:", m.pixel_h, "scale:", m.scale, "submitted:", gpu.submitted, "completed:", gpu.completed, "closed: true")
 }
 when NODETTO_PAGE_PROBE {if a.probe {
  gpu := result.gpu
  if !a.probe_completed || !a.probe_closed || !gpu.settled || gpu.submitted == 0 || gpu.submitted != gpu.finished || gpu.finished != gpu.completed || gpu.failed != 0 {fmt.eprintln("page probe: missing completed frame"); return 1}
  m := a.metrics
  when NODETTO_PAGE_PROBE {if os.get_env("NODETTO_PAGE_PROBE", context.temp_allocator) == "dense" {fmt.println("page dense quads:", a.probe_initial_quads)}}
  fmt.println("page probe: page:", page_id, "nodes:", nodes, "connectors:", edges, "draws:", a.probe_draws, "width:", m.width, "height:", m.height, "pixel width:", m.pixel_w, "pixel height:", m.pixel_h, "scale:", m.scale, "submitted:", gpu.submitted, "completed:", gpu.completed)
 }
 }
 return 0
}
