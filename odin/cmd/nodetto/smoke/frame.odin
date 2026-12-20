#+build darwin
package smoke

import "core:fmt"
import "core:os"
import host "../host"
import editor "../../../editor"
import paint "../../../../vendor/gekko/scene_paint"
import window "../../../../vendor/gekko/window"

// Samples are independently specified in drawable pixels, in BGRA order.
Sample :: struct {
 x, y: int,
 bgra: [4]u8,
 tolerance: u8,
}

Observation :: struct {
 painter: paint.Painter,
 armed: bool,
 name: string,
 samples: []Sample,
 captured, pixels_ok, disposition_seen, committed: bool,
 generation, revision: u64,
 sequence: u32,
 metrics: window.Metrics,
 origins, visible: [2][2]f64,
 offset: [2]f64,
 ticks, selected: int,
 dragging: bool,
 capture_error: paint.Error,
}

init :: proc(o: ^Observation) -> bool {
 return paint.init(&o.painter, {max_quads = 8198, max_labels = 4}) == .None
}

destroy :: proc(o: ^Observation) {paint.destroy(&o.painter)}

arm :: proc(o: ^Observation, name: string, samples: []Sample) -> bool {
 if o.armed || name == "" || len(samples) == 0 {return false}
 o.name, o.samples = name, samples
 o.captured, o.pixels_ok, o.disposition_seen, o.committed = false, false, false, false
 o.generation, o.sequence = 0, 0
 o.capture_error = .None
 o.armed = true
 return true
}

// Called immediately after successful production draw, before the scene changes.
after_draw :: proc(a: ^host.App, scene: paint.Scene, frame: window.Frame) {
 o := (^Observation)(a.observer_data)
 if o == nil || !o.armed || o.captured {return}
 o.captured = true
 o.generation, o.sequence, o.metrics = scene.generation, frame.sequence, frame.metrics
 o.revision = a.editor.revision
 o.origins, o.offset = a.editor.document.origins, a.editor.offset
 for i in 0..<2 {o.visible[i] = editor.visible_origin(&a.editor, i)}
 o.ticks, o.selected, o.dragging = a.editor.ticks, a.editor.selected, a.editor.dragging
 pixels, err := paint.capture(&o.painter, scene)
 o.capture_error = err
 if err != .None {return}
 defer paint.release(&pixels)
 path := fmt.tprintf("nodetto-%s-%d.bgra", o.name, o.sequence)
 if os.write_entire_file(path, pixels.data) != nil {return}
 fmt.println("smoke snapshot:", path, "width:", pixels.width, "height:", pixels.height, "stride:", pixels.stride, "generation:", o.generation, "revision:", o.revision, "sequence:", o.sequence, "scale:", o.metrics.scale, "logical:", o.metrics.width, o.metrics.height, "drawable:", o.metrics.pixel_w, o.metrics.pixel_h)
 if scene.generation == 0 || frame.sequence == 0 || pixels.format != .BGRA8_Unorm || pixels.width != frame.metrics.pixel_w || pixels.height != frame.metrics.pixel_h || pixels.width <= 0 || pixels.height <= 0 || pixels.stride < pixels.width * 4 || len(pixels.data) < pixels.stride * pixels.height {return}
 for sample in o.samples {
  if sample.x < 0 || sample.y < 0 || sample.x >= pixels.width || sample.y >= pixels.height {return}
  index := sample.y * pixels.stride + sample.x * 4
  fmt.println("smoke sample:", o.name, "x:", sample.x, "y:", sample.y, "expected:", sample.bgra, "actual:", pixels.data[index:index+4], "tolerance:", sample.tolerance)
  for channel in 0..<4 {
   delta := int(pixels.data[index+channel]) - int(sample.bgra[channel])
   if delta < -int(sample.tolerance) || delta > int(sample.tolerance) {return}
  }
 }
 o.pixels_ok = true
}

// The caller forwards the production disposition, preserving draw order.
disposition :: proc(o: ^Observation, sequence: u32, committed: bool) {
 if o == nil || !o.armed || !o.captured || o.disposition_seen {return}
 o.disposition_seen = true
 o.committed = committed && sequence == o.sequence
}

settled :: proc(o: ^Observation, w: ^window.Window) -> bool {
 if o == nil || w == nil || !o.armed || !o.captured || !o.pixels_ok || !o.disposition_seen || !o.committed {return false}
 gpu := window.gpu_snapshot(w)
 return gpu.settled && gpu.submitted > 0 && o.sequence > 0 && gpu.failed == 0 && gpu.submitted == gpu.finished && gpu.finished == gpu.completed
}

finish :: proc(o: ^Observation, w: ^window.Window) -> bool {
 if !settled(o, w) {return false}
 gpu := window.gpu_snapshot(w)
 fmt.println("smoke GPU:", o.name, "submitted:", gpu.submitted, "finished:", gpu.finished, "completed:", gpu.completed, "failed:", gpu.failed)
 fmt.println("same-scene Metal readback; actual window draw committed and GPU settled")
 fmt.println("smoke checkpoint:", o.name, "generation:", o.generation, "sequence:", o.sequence, "BGRA samples:", len(o.samples))
 o.armed = false
 return true
}
