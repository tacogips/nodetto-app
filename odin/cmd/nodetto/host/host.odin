#+build darwin
package host

import "core:fmt"
import editor "../../../editor"
import adapter "../../../gekko_adapter"
import paint "../../../../vendor/gekko/scene_paint"
import ui "../../../../vendor/gekko/ui"
import window "../../../../vendor/gekko/window"

App :: struct {
 host: paint.Host,
 painter: paint.Painter,
 scene: ui.Window,
 // Observer and hook customization are optional; callers own context for run_app.
 observer_data: rawptr,
 window_result: window.Result,
 after_draw: proc(^App, paint.Scene, window.Frame),
 configure_hooks: proc(^App, ^window.Hooks),
 history_limit_override: ^int,
 suppress_decorations: bool,
 suppress_edge_highlight: bool,
 editor: editor.Editor,
 wheel: adapter.Wheel_State,
}

pointer :: proc(w: ^window.Window, user: rawptr, event: window.Pointer) {
 h := (^paint.Host)(user)
 a := (^App)(h.user)
 kind: adapter.Event_Kind
 #partial switch event.kind {
 case .Down: kind = .Pointer_Down; a.wheel = {}
 case .Drag: kind = .Pointer_Move
 case .Up: kind = .Pointer_Up
 case: return
 }
 edge_hit := false
 if kind == .Pointer_Down {
  m, ok := window.current_metrics(w)
  if ok {edge_hit = adapter.connector_hit(&a.editor, {event.x, event.y}, {f64(m.width), f64(m.height)}, {m.pixel_w, m.pixel_h})}
 }
 if adapter.route(&a.editor, {kind, {event.x, event.y}, 0, edge_hit}) {window.request_display(w)}
}

focus :: proc(w: ^window.Window, user: rawptr, active: bool) {
 h := (^paint.Host)(user)
 a := (^App)(h.user)
 if !active {a.wheel = {}}
 kind := adapter.Event_Kind.Blur
 if active {kind = .Focus}
 if adapter.route(&a.editor, {kind, {}, 0, false}) {window.request_display(w)}
}

scroll :: proc(w: ^window.Window, user: rawptr, event: window.Scroll) {
 h := (^paint.Host)(user)
 a := (^App)(h.user)
 if .Command not_in event.modifiers && .Control not_in event.modifiers {a.wheel = {}; return}
 // NSEventPhase: began=1, ended=8, cancelled=16.
 if event.phase & 16 != 0 {a.wheel = {}; return}
 if event.phase & 1 != 0 {a.wheel = {}}
 if adapter.wheel_apply(&a.wheel, &a.editor, {event.x, event.y}, event.dy, event.precise) {window.request_display(w)}
 if event.phase & 8 != 0 {a.wheel = {}}
}

key :: proc(w: ^window.Window, user: rawptr, event: window.Key) -> bool {
 if event.kind == .Flags_Changed && .Command not_in event.modifiers && .Control not_in event.modifiers {
  h := (^paint.Host)(user)
  a := (^App)(h.user)
  a.wheel = {}
 }
 if event.kind != .Down || .Option in event.modifiers || (.Command not_in event.modifiers && .Control not_in event.modifiers) {return false}
 if event.key_code != 6 && event.key_code != 16 {return false}
 h := (^paint.Host)(user)
 a := (^App)(h.user)
 kind := adapter.Event_Kind.Undo
 if event.key_code == 16 || .Shift in event.modifiers {kind = .Redo}
 if adapter.route(&a.editor, {kind, {}, 0, false}) {window.request_display(w)}
 return true
}

build_scene :: proc(a: ^App, m: window.Metrics, suppress_decorations := false) -> bool {
 if err := ui.begin_frame(&a.scene, {0, 0, f32(m.width), f32(m.height)}); err != .None {fmt.eprintln("Nodetto draw: begin frame failed:", err); return false}
 // Rasterize the connector as one quad per visible major-axis pixel.
 p, q, valid := adapter.connector_points(&a.editor)
 if !valid {fmt.eprintln("Nodetto draw: invalid connector geometry"); return false}
 bounds := [2]f64{f64(m.width), f64(m.height)}
 pixels := [2]int{m.pixel_w, m.pixel_h}
 strips, strips_ok := adapter.prepare_strips(p, q, bounds, pixels)
 if !strips_ok {fmt.eprintln("Nodetto draw: invalid or over-capacity connector strips"); return false}
 color := [4]f32{0.9, 0.9, 0.9, 1}
 if a.editor.selected == editor.EDGE_SELECTION && !a.suppress_edge_highlight {color = {1, 0.7, 0.2, 1}}
 for i in strips.first..<strips.past {
  pos, size, visible := adapter.strip_box(strips, i, bounds, pixels)
  if !visible {continue}
  if err := ui.add_decoration(&a.scene, {f32(pos.x), f32(pos.y), f32(size.x), f32(size.y)}, .Ordinary, color); err != .None {fmt.eprintln("Nodetto draw: connector decoration failed:", err); return false}
 }
 for id in 0..<2 {
  lo, hi, valid := adapter.node_box(&a.editor, id)
  if !valid {fmt.eprintln("Nodetto draw: invalid node geometry:", id); return false}
  if err := ui.add_decoration(&a.scene, {f32(lo.x), f32(lo.y), f32(hi.x-lo.x), f32(hi.y-lo.y)}, .Ordinary, {0.3, 0.5, 0.8, 1}); err != .None {fmt.eprintln("Nodetto draw: node decoration failed:", err); return false}
 }
 if a.editor.selected >= 0 {
  lo, hi, valid := adapter.node_box(&a.editor, a.editor.selected)
  if !valid {fmt.eprintln("Nodetto draw: invalid selection geometry"); return false}
  x, y, width, height := f32(lo.x), f32(lo.y), f32(hi.x-lo.x), f32(hi.y-lo.y)
  border := [4][4]f32{{x, y, width, 2}, {x, y+height-2, width, 2}, {x, y, 2, height}, {x+width-2, y, 2, height}}
  for edge in border {
   if err := ui.add_decoration(&a.scene, {edge[0], edge[1], edge[2], edge[3]}, .Ordinary, {1, 1, 1, 1}); err != .None {fmt.eprintln("Nodetto draw: selection decoration failed:", err); return false}
  }
 }
 if suppress_decorations {clear(&a.scene.buffers[1 - a.scene.committed].commands)}
 if _, err := ui.commit_frame(&a.scene); err != .None {fmt.eprintln("Nodetto draw: commit frame failed:", err); return false}
 return true
}

draw :: proc(h: ^paint.Host, w: ^window.Window, frame: window.Frame) -> bool {
 a := (^App)(h.user)
 m := frame.metrics
 if !build_scene(a, m, a.suppress_decorations) {return false}
 h.scene.generation += 1
 if h.scene.generation == 0 {h.scene.generation = 1}
 s := h.scene
 s.width, s.height, s.scale = m.width, m.height, m.scale
 result := paint.draw(h.painter, frame, s)
 if result != .None {fmt.eprintln("Nodetto draw: paint failed:", result); return false}
 if a.after_draw != nil {a.after_draw(a, s, frame)}
 return true
}

run :: proc() -> int {
 a: App
 return run_app(&a, {title = "Nodetto", width = 800, height = 600, activate = true})
}

run_app :: proc(a: ^App, config: window.Config) -> int {
 if a.history_limit_override != nil {
  a.editor = editor.init(history_limit = a.history_limit_override^)
 } else {
  a.editor = editor.init()
 }
 defer editor.destroy(&a.editor)
 ui.window_init(&a.scene)
 defer ui.window_close(&a.scene)
 if err := paint.init(&a.painter, {max_quads = 8198, max_labels = 4}); err != .None {fmt.eprintln("Nodetto: painter initialization failed:", err); return 1}
 defer paint.destroy(&a.painter)
 a.host = {painter = &a.painter, user = a, draw = draw, scene = {scene = &a.scene, generation = 1, clear = {0.08, 0.08, 0.08, 1}}}
 hooks := paint.hooks()
 hooks.pointer = pointer
 hooks.focus = focus
 hooks.scroll = scroll
 hooks.key = key
 if a.configure_hooks != nil {a.configure_hooks(a, &hooks)}
 result := window.run(config, hooks, &a.host)
 a.window_result = result
 if !window.result_ok(result) {fmt.eprintln("Nodetto window failed:", result); return 1}
 return 0
}
