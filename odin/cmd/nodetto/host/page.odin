#+build darwin
package host

import "core:bytes"
import "core:fmt"
import "core:os"
import "core:hash"
import "core:strconv"
import "core:strings"
import document "../../../document"
import editor "../../../editor"
import adapter "../../../gekko_adapter"
import dg "../../../../vendor/emaki/odin/diagram"
import paint "../../../../vendor/gekko/scene_paint"
import ui "../../../../vendor/gekko/ui"
import viewport "../../../viewport"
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

MARK :: 6.0 // selection corner mark edge, constant in logical points
KEY_A :: 0
KEY_ESCAPE :: 53

Page_Session :: struct {
 preview: bool,
 probe: bool,
 probe_interaction, probe_input_done, probe_drag, probe_save, probe_connector, probe_multi: bool,
 // Multi probe: script lines, output directory and the pending frame capture.
 script: []string,
 script_bytes: []byte,
 script_index: int,
 out_dir, capture_name: string,
 quads: int,
 capture_painter: paint.Painter,
 capture_ready, capture_done, capture_pending: bool,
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
  // A down during a live gesture means capture was lost; discard it first.
  if a.controller.gesture != .None {editor.page_cancel(&a.controller)}
  _ = editor.page_begin(&a.controller, point, .Shift in event.modifiers)
 case .Drag:
  // Invalid coordinates abandon the gesture instead of leaving it half-live.
  if !editor.page_move(&a.controller, point) {editor.page_cancel(&a.controller)}
 case .Up: _ = editor.page_release(&a.controller, point)
 case: return
 }
 window.request_display(w)
}

// Logical-point route endpoints from the same transient scene that is painted.
page_route_points :: proc(a: ^Page_Session, scene: dg.Diagram_Doc, edge: document.Connector) -> (points: [2][2]f64, ok: bool) {
 scale := f64(a.controller.ticks)/100
 found: [2]bool
 for el in scene.elements {
  if el.id == edge.from_id {points[0] = ([2]f64{el.x+el.w/2, el.y+el.h/2}+a.controller.offset)*scale; found[0] = true}
  if el.id == edge.to_id {points[1] = ([2]f64{el.x+el.w/2, el.y+el.h/2}+a.controller.offset)*scale; found[1] = true}
 }
 return points, found[0] && found[1]
}

// Nodes are painted over routes, so a route pixel under a node is not exposed.
page_node_covers :: proc(user: rawptr, point: [2]f64) -> bool {
 a := (^Page_Session)(user)
 scale := f64(a.controller.ticks)/100
 world := point/scale - a.controller.offset
 for n in a.controller.content.snapshot.nodes {
  if n.page_id == a.controller.page_id && viewport.hit_box(n.origin, n.size, world) {return true}
 }
 return false
}

// The editor asks the host whether an exposed painted route meets a query.
page_edge_probe :: proc(user: rawptr, scene: dg.Diagram_Doc, edge: document.Connector, query: [4]f64) -> bool {
 a := (^Page_Session)(user)
 points, ok := page_route_points(a, scene, edge)
 if !ok {return false}
 m := a.metrics
 extent := [2]f64{m.width, m.height}
 pixels := [2]int{m.pixel_w, m.pixel_h}
 strips, valid := adapter.prepare_page_strips(points[0], points[1], extent, pixels)
 if !valid {return false}
 return adapter.page_strips_overlap(strips, {query[0], query[1], query[2], query[3]}, extent, pixels, a, page_node_covers)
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
 if event.kind != .Down || !a.controller.focused {return false}
 relevant := event.modifiers & {.Shift, .Control, .Option, .Command}
 // Escape is handled before the capture guards so it can cancel a gesture.
 if event.key_code == KEY_ESCAPE && relevant == {} {
  consumed := editor.page_escape(&a.controller)
  if consumed {window.request_display(w)}
  return consumed
 }
 if editor.page_captured(&a.controller) {return false}
 // Select-all takes exactly one of Command or Control and never repeats.
 if event.key_code == KEY_A && (relevant == {.Command} || relevant == {.Control}) {
  if event.is_repeat {return false}
  _ = editor.page_select_all(&a.controller)
  window.request_display(w)
  return true
 }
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
  points, found := page_route_points(a, scene, edge)
  if !found {return false}
  strips, valid := adapter.prepare_page_strips(points[0], points[1], extent, pixels)
  if !valid {return false}
  when NODETTO_PAGE_PROBE {visible_count := 0}
  tint := [4]f32{0.9, 0.9, 0.9, 1}
  if editor.page_selected(&a.controller, edge.id) {tint = {1, 0.65, 0.1, 1}}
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
  if editor.page_selected(&a.controller, el.id) {
   // White outline plus constant-point yellow corner marks; neither intercepts hits.
   x,y,ww,hh := f32(p.x),f32(p.y),f32(z.x),f32(z.y)
   border := [4][4]f32{{x,y,ww,2},{x,y+hh-2,ww,2},{x,y,2,hh},{x+ww-2,y,2,hh}}
   for b in border {
    if ui.add_decoration(&a.scene, {b[0],b[1],b[2],b[3]}, .Ordinary, {1,1,1,1}) != .None {return false}
   }
   marks := [4][2]f32{{x-MARK/2,y-MARK/2},{x+ww-MARK/2,y-MARK/2},{x-MARK/2,y+hh-MARK/2},{x+ww-MARK/2,y+hh-MARK/2}}
   for mark in marks {
    if ui.add_decoration(&a.scene, {mark[0],mark[1],MARK,MARK}, .Ordinary, {1,0.9,0,1}) != .None {return false}
   }
  }
 }
 if brush, active := editor.page_brush(&a.controller); active {
  x, y := f32(brush[0]), f32(brush[1])
  ww, hh := max(f32(brush[2]-brush[0]), 2), max(f32(brush[3]-brush[1]), 2)
  edges := [4][4]f32{{x,y,ww,1},{x,y+hh-1,ww,1},{x,y,1,hh},{x+ww-1,y,1,hh}}
  for b in edges {
   if ui.add_decoration(&a.scene, {b[0],b[1],b[2],b[3]}, .Ordinary, {0.2,0.9,1,1}) != .None {return false}
  }
 }
 if _, err := ui.commit_frame(&a.scene); err != .None {return false}
 h.scene.generation += 1
 s := h.scene
 s.width, s.height, s.scale = m.width, m.height, m.scale
 labels := [1]paint.Label{{text = a.diagnostic, family = "Helvetica", size_pt = 14, tint = {1,1,1,1}, baseline = {10,20}, clip = {0,0,f32(m.width),f32(m.height)}}}
 if len(a.diagnostic) > 0 {s.labels = labels[:]}
 drawn := paint.draw(h.painter, frame, s) == .None
 when NODETTO_PAGE_PROBE {if drawn && a.probe_multi && a.capture_name != "" {page_capture(a, s)}}
 return drawn
}

when NODETTO_PAGE_PROBE {
// Read the just-drawn scene back through the offscreen renderer into the run directory.
page_capture :: proc(a: ^Page_Session, scene: paint.Scene) {
 name := a.capture_name
 a.capture_name = ""
 if !a.capture_ready {
  if paint.init(&a.capture_painter, {max_quads = a.quads, max_labels = 1}) != .None {fmt.eprintln("page capture: painter failed"); return}
  a.capture_ready = true
 }
 pixels, err := paint.capture(&a.capture_painter, scene)
 if err != .None {fmt.eprintln("page capture failed:", err); return}
 defer paint.release(&pixels)
 if pixels.format != .BGRA8_Unorm || pixels.stride != pixels.width*4 || len(pixels.data) != pixels.stride*pixels.height {fmt.eprintln("page capture: unexpected layout"); return}
 path := fmt.tprintf("%s/%s.bgra", a.out_dir, name)
 if os.write_entire_file(path, pixels.data) != nil {fmt.eprintln("page capture: write failed"); return}
 fmt.println("multi capture:", name, "width:", pixels.width, "height:", pixels.height, "scale:", a.metrics.scale, "logical:", a.metrics.width, a.metrics.height)
 a.capture_done = true
}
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
// Sole selection ID, "" for none and "*" for several.
probe_selected :: proc(a: ^Page_Session) -> string {
 s := a.controller.selection
 if len(s) == 0 {return ""}
 if len(s) == 1 {return s[0]}
 return "*"
}

pointer_kind :: proc(name: string) -> (window.Pointer_Kind, bool) {
 switch name {
 case "down": return .Down, true
 case "drag": return .Drag, true
 case "up": return .Up, true
 }
 return .Move, false
}

// One script line per settled frame. The harness scripts world coordinates and
// compares the printed state, captures and saved bytes with its own model.
page_multi_tick :: proc(a: ^Page_Session) {
 w := a.probe_window
 gpu := window.gpu_snapshot(w)
 if time.since(a.probe_started) >= 300 * time.Second {fmt.eprintln("multi: timeout"); window.request_close(w); return}
 if a.probe_draws == 0 || gpu.submitted == 0 || !gpu.settled || gpu.finished != gpu.completed || gpu.failed != 0 || gpu.completed <= a.last_completed {return}
 if a.capture_pending {
  if !a.capture_done {window.request_display(w); return}
  a.capture_pending, a.capture_done = false, false
 }
 a.last_completed = gpu.completed
 if a.script_index >= len(a.script) {a.probe_completed = true; window.request_close(w); return}
 line := a.script[a.script_index]
 a.script_index += 1
 if !page_multi_step(a, line) {fmt.eprintln("multi: step failed:", a.script_index, line); window.request_close(w); return}
 window.request_display(w)
}

page_multi_step :: proc(a: ^Page_Session, line: string) -> bool {
 w := a.probe_window
 f := strings.fields(line, context.temp_allocator)
 if len(f) == 0 || strings.has_prefix(f[0], "#") {return true}
 number :: proc(text: string) -> (f64, bool) {return strconv.parse_f64(text)}
 scale := f64(a.controller.ticks)/100
 switch f[0] {
 case "mouse", "wmouse", "wshift", "shift":
  if len(f) != 4 {return false}
  kind, kok := pointer_kind(f[1]); x, xok := number(f[2]); y, yok := number(f[3])
  if !kok || !xok || !yok {return false}
  if f[0][0] == 'w' {p := ([2]f64{x, y} + a.controller.offset) * scale; x, y = p.x, p.y}
  if f[0] == "wshift" || f[0] == "shift" {
   // The pinned synthetic mouse cannot carry modifiers; enter through the callback.
   page_pointer(w, &a.host, window.Pointer{kind = kind, x = x, y = y, modifiers = {.Shift}})
   return true
  }
  return probe_input.mouse(w, kind, x, y)
 case "key", "viewkey":
  if len(f) != 4 {return false}
  code, cok := strconv.parse_uint(f[1]); flags, fok := strconv.parse_u64(f[3])
  if !cok || !fok {return false}
  if f[0] == "key" {return probe_input.key_down(w, u16(code), f[2], flags)}
  return window.send_synthetic_key(w, .Down, u16(code), f[2], flags)
 case "scroll":
  if len(f) != 6 {return false}
  dy, dyok := strconv.parse_int(f[1]); dx, dxok := strconv.parse_int(f[2]); x, xok := number(f[3]); y, yok := number(f[4])
  if !dyok || !dxok || !xok || !yok {return false}
  at := [2]f64{x, y}
  mods: window.Modifiers
  if f[5] == "cmd" {mods = {.Command}}
  _, ok := window.send_synthetic_scroll(w, i32(dy), i32(dx), &at, mods)
  return ok
 case "blur": page_focus(w, &a.host, false); return true
 case "focus": page_focus(w, &a.host, true); return true
 case "resign": return probe_input.responder(w, false)
 case "become": return probe_input.responder(w, true)
 case "failreserve": a.controller.fail_reserve = len(f) < 2 || f[1] != "off"; return true
 case "env":
  if len(f) != 2 {return false}
  if f[1] == "clear" {return os.unset_env("NODETTO_DOCUMENT_PROBE")}
  return os.set_env("NODETTO_DOCUMENT_PROBE", f[1]) == nil
 case "conflict":
  parent := string(a.source.parent_path)
  aside := fmt.tprintf("%s-aside", parent)
  replacement := fmt.tprintf("%s-replacement", parent)
  if page_probe_rename(a.source.parent_path, strings.clone_to_cstring(aside, context.temp_allocator)) != 0 {return false}
  return page_probe_rename(strings.clone_to_cstring(replacement, context.temp_allocator), a.source.parent_path) == 0
 case "capture":
  if len(f) != 2 {return false}
  a.capture_name, a.capture_pending, a.capture_done = strings.clone(f[1], context.temp_allocator), true, false
  return true
 case "state":
  page_multi_state(a)
  return true
 }
 return false
}

page_multi_state :: proc(a: ^Page_Session) {
 c := &a.controller
 b := strings.builder_make(context.temp_allocator)
 fmt.sbprintf(&b, "multi state: step: %d sel:", a.script_index)
 for id, i in c.selection {if i > 0 {strings.write_byte(&b, ',')}; strings.write_string(&b, id)}
 fmt.sbprintf(&b, " gesture: %v latched: %v focused: %v cursor: %d count: %d offset: %v,%v ticks: %d diag: %q hash: %d len: %d", c.gesture, c.latched, c.focused, c.history_cursor, c.history_count, c.offset.x, c.offset.y, c.ticks, a.diagnostic, hash.fnv64a(c.content.snapshot.bytes), len(c.content.snapshot.bytes))
 fmt.sbprintf(&b, " dirty: %v nodes:", !bytes.equal(a.source.doc.snapshot.bytes, c.content.snapshot.bytes))
 for n in c.content.snapshot.nodes {fmt.sbprintf(&b, " %s/%s:%v:%v", n.page_id, n.id, n.origin.x, n.origin.y)}
 scene, ok := editor.page_scene(c)
 if ok {
  strings.write_string(&b, " scene:")
  for el in scene.elements {fmt.sbprintf(&b, " %s:%v:%v", el.id, el.x, el.y)}
  strings.write_string(&b, " routes:")
  for edge in c.content.snapshot.connectors {
   if edge.page_id != c.page_id {continue}
   points, found := page_route_points(a, scene, edge)
   if found {fmt.sbprintf(&b, " %s:%v:%v:%v:%v", edge.id, points[0].x, points[0].y, points[1].x, points[1].y)}
  }
 }
 if brush, active := editor.page_brush(c); active {fmt.sbprintf(&b, " brush: %v,%v,%v,%v", brush[0], brush[1], brush[2], brush[3])}
 m := a.metrics
 fmt.sbprintf(&b, " metrics: %v,%v,%v,%v,%v", m.width, m.height, m.pixel_w, m.pixel_h, m.scale)
 fmt.println(strings.to_string(b))
}

page_probe_start :: proc(h: ^paint.Host, w: ^window.Window) -> bool {
 a := (^Page_Session)(h.user)
 a.probe_window = w
 a.probe_started = time.now()
 return fixture.install_tick(&a.probe_timer, w, page_probe_tick, a)
}

page_probe_tick :: proc(user: rawptr, rep: fixture.Report) {
 a := (^Page_Session)(user)
 if a.probe_multi {page_multi_tick(a); return}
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
   if !window.send_synthetic_mouse(a.probe_window, .Down, start.x, start.y, through_window = true) || !editor.page_captured(&a.controller) || probe_selected(a) != "b" {
    fmt.eprintln("page probe: drag press failed")
    window.request_close(a.probe_window); return
   }
   a.phase = 3
  } else if a.phase == 3 {
   p := a.probe_destination
   if !window.send_synthetic_mouse(a.probe_window, .Drag, p.x, p.y, through_window = true) || !editor.page_captured(&a.controller) {
    fmt.eprintln("page probe: drag capture failed")
    window.request_close(a.probe_window); return
   }
   scene, ok := editor.page_scene(&a.controller)
   if !ok {fmt.eprintln("page probe: preview scene failed"); window.request_close(a.probe_window); return}
   incident := false
   for edge in a.controller.content.snapshot.connectors {
    if edge.page_id != a.controller.page_id || (edge.from_id != probe_selected(a) && edge.to_id != probe_selected(a)) {continue}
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
   if !incident || len(a.controller.movers) != 1 || a.controller.movers[0].preview == a.controller.movers[0].original {fmt.eprintln("page probe: missing drag preview"); window.request_close(a.probe_window); return}
   a.probe_original = a.controller.movers[0].original
   a.probe_preview = a.controller.movers[0].preview
   a.probe_cursor_before = a.controller.history_cursor
   fmt.println("page drag preview: selected:", probe_selected(a), "position:", a.probe_preview, "cursor:", a.probe_cursor_before)
   a.phase = 4
  } else if a.phase == 4 {
   p := a.probe_destination
   if !window.send_synthetic_mouse(a.probe_window, .Up, p.x, p.y, through_window = true) || editor.page_captured(&a.controller) {
    fmt.eprintln("page probe: drag release failed")
    window.request_close(a.probe_window); return
   }
   a.phase = 5
  } else if a.phase == 5 {
   found := false
   for n in a.controller.content.snapshot.nodes {
    if n.page_id == a.controller.page_id && n.id == probe_selected(a) {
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
    if !window.send_synthetic_mouse(a.probe_window, .Down, p.x, p.y, through_window = true) || !window.send_synthetic_mouse(a.probe_window, .Drag, p.x+20, p.y+20, through_window = true) || !editor.page_captured(&a.controller) {fmt.eprintln("page probe: cancellation drag failed"); window.request_close(a.probe_window); return}
    a.phase = 8
   } else {
    a.phase = 10
    window.request_display(a.probe_window)
   }
  } else if a.phase == 8 {
   p := a.probe_destination
   if !probe_input.responder(a.probe_window, false) || editor.page_captured(&a.controller) || a.controller.focused || !window.send_synthetic_mouse(a.probe_window, .Up, p.x+20, p.y+20, through_window = true) || !probe_input.responder(a.probe_window, true) {fmt.eprintln("page probe: responder recovery failed"); window.request_close(a.probe_window); return}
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
  if !probe_input.mouse(a.probe_window, .Down, point.x, point.y) || probe_selected(a) != edge.id || a.controller.gesture != .Press {return false}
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
 if !probe_input.mouse(w, .Down, middle.x, middle.y) || probe_selected(a) != "e" || c.gesture != .Press {return false}
 if !probe_input.mouse(w, .Drag, middle.x+10, middle.y+10) || !probe_input.mouse(w, .Up, middle.x+10, middle.y+10) || c.history_cursor != 0 || string(c.content.snapshot.bytes) != before {return false}
 if !probe_input.mouse(w, .Down, miss.x, miss.y) || probe_selected(a) != "" {return false}
 if !probe_input.mouse(w, .Up, miss.x, miss.y) {return false}
 if !probe_input.mouse(w, .Down, node.x, node.y) || probe_selected(a) != "a" || c.gesture != .Move {return false}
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
 if !editor.page_captured(c) || probe_selected(a) != "b" || len(c.movers) != 1 || c.movers[0].preview != ([2]f64{60, 45}) {return false}
 scene, ok := editor.page_scene(c)
 if !ok {return false}
 endpoint := [2]f64{}
 for el in scene.elements {if el.id == "b" {endpoint = {el.x + el.w/2, el.y + el.h/2}}}
 if endpoint != ([2]f64{120, 80}) {return false}
 if !probe_input.mouse(w, .Up, 70, 55) || editor.page_captured(c) || c.history_cursor != 1 {return false}
 if !probe_input.key_down(w, 6, "z", 1 << 20) || c.history_cursor != 0 {return false}
 if !probe_input.key_down(w, 6, "Z", (1 << 20) | (1 << 17)) || c.history_cursor != 1 {return false}
 if !probe_input.mouse(w, .Down, 70, 55) || !probe_input.mouse(w, .Drag, 80, 65) {return false}
 if !editor.page_captured(c) || !probe_input.responder(w, false) || editor.page_captured(c) || c.focused {return false}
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
 fmt.println("page interaction: selected:", probe_selected(a), "preview endpoint:", endpoint.x, endpoint.y, "undo redo cursor:", c.history_cursor, "blur cancelled:", !editor.page_captured(c))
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
  if mode != "" && mode != "frame" && mode != "dense" && mode != "interaction" && mode != "drag" && mode != "save" && mode != "connector" && mode != "transform-save" && mode != "multi" {fmt.eprintln("page probe: invalid mode"); return 1}
  a.probe = mode == "frame" || mode == "dense" || mode == "interaction" || mode == "drag" || mode == "save" || mode == "connector" || mode == "transform-save" || mode == "multi"
  a.probe_multi = mode == "multi"
  if a.probe_multi {
   path := os.get_env("NODETTO_MULTI_SCRIPT", context.temp_allocator)
   a.out_dir = os.get_env("NODETTO_MULTI_OUT", context.temp_allocator)
   data, read_err := os.read_entire_file(path, context.allocator)
   if len(path) == 0 || len(a.out_dir) == 0 || read_err != nil {fmt.eprintln("page probe: multi script unavailable"); return 1}
   a.script_bytes = data
   a.script = strings.split_lines(string(data), context.temp_allocator)
  }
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
 a.controller.probe_user = &a
 a.controller.edge_probe = page_edge_probe
 nodes, edges := 0, 0
 for n in a.controller.content.snapshot.nodes {if n.page_id == page_id {nodes += 1}}
 for e in a.controller.content.snapshot.connectors {if e.page_id == page_id {edges += 1}}
 ui.window_init(&a.scene)
 defer ui.window_close(&a.scene)
 // Every node may carry an outline and corner marks, plus the live brush.
 a.quads = 9*nodes + 8 + 256*edges
 defer delete(a.script_bytes)
 defer if a.capture_ready {paint.destroy(&a.capture_painter)}
 if err := paint.init(&a.painter, {max_quads = a.quads, max_labels = 1}); err != .None {fmt.eprintln("Nodetto: painter initialization failed:", err); return 1}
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
