package main

import "core:fmt"
import "core:os"
import "core:strings"
import "core:sys/posix"
import document "../../../../odin/document"
import q "../../../../vendor/gekko/vendor/raven/quint-odin"

Disk_Trace :: struct {
 directory: string,
 initial: document.Source,
 initial_view: View,
 initial_device: posix.dev_t,
 initial_inode: posix.ino_t,
 output_name: string,
 next_output: int,
}

// Read and project an independently owned production source. Coordinates must
// be representable by the integer model without rounding or truncation.
disk_project :: proc(source: ^document.Source) -> (view: View, ok: bool) {
 snapshot := &source.doc.snapshot
 if snapshot.document_id != "d" || len(snapshot.pages) != 1 || snapshot.pages[0].id != "page" || len(snapshot.nodes) != 2 || len(snapshot.connectors) != 0 || snapshot.opaque_count != 0 {return}
 seen_a, seen_b := false, false
 for node in snapshot.nodes {
  if node.page_id != "page" || node.size != ([2]f64{1, 1}) {return}
  x, y := node.origin[0], node.origin[1]
  if x < -1e9 || x > 1e9 || y < -1e9 || y > 1e9 {return}
  ix, iy := i64(x), i64(y)
  if f64(ix) != x || f64(iy) != y {return}
  switch node.id {
  case "a":
   if seen_a {return}; seen_a = true; view.ax, view.ay = ix, iy
  case "b":
   if seen_b {return}; seen_b = true; view.bx, view.by = ix, iy
  case: return
  }
 }
 ok = seen_a && seen_b
 return
}

disk_begin :: proc() -> (trace: Disk_Trace, ok: bool) {
 root := os.get_env("RAVEN_RUN_DIR", context.allocator)
 defer delete(root)
 if len(root) == 0 {return}
 template := strings.clone_to_cstring(fmt.tprintf("%s/document-trace-XXXXXX", root))
 defer delete(template)
 dir := posix.mkdtemp(cast([^]byte)template)
 if dir == nil {return}
 trace.directory = strings.clone(string(dir))
 parent := posix.open(dir, {.DIRECTORY, .CLOEXEC})
 if parent < 0 {return}
 defer _ = posix.close(parent)
 fd := posix.openat(parent, "source.jsonl", {.CREAT, .EXCL, .WRONLY, .CLOEXEC}, posix.mode_t{.IRUSR, .IWUSR})
 if fd < 0 {return}
 data: string = `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"page","name":"Page","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"page","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":1,"height":1}}` + "\n" + `{"kind":"element","id":"b","page":"page","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":10,"y":10,"width":1,"height":1}}` + "\n"
 count := posix.write(fd, raw_data(data), len(data))
 closed := posix.close(fd)
 if int(count) != len(data) || closed != .OK {return}
 reserved := posix.openat(parent, "reserved.jsonl", {.CREAT, .EXCL, .WRONLY, .CLOEXEC}, posix.mode_t{.IRUSR, .IWUSR})
 if reserved < 0 {return}
 reserved_count := posix.write(reserved, raw_data(data), len(data))
 reserved_closed := posix.close(reserved)
 if int(reserved_count) != len(data) || reserved_closed != .OK {return}
 trace.initial, ok = document.source_open(trace.directory, "source.jsonl")
 if !ok {return}
 trace.initial_view, ok = disk_project(&trace.initial)
 if !ok || trace.initial_view != (View{0, 0, 10, 10}) {document.source_close(&trace.initial); ok = false; return}
 trace.initial_device = trace.initial.identity.st_dev
 trace.initial_inode = trace.initial.identity.st_ino
 return
}

disk_read :: proc(trace: ^Disk_Trace) -> (saved, output: View, exists, ok: bool) {
 source, opened := document.source_open(trace.directory, "source.jsonl")
 if !opened {return}
 defer document.source_close(&source)
 saved, ok = disk_project(&source)
 if !ok {return}
 output = trace.initial_view
 if len(trace.output_name) > 0 {
  output_source, valid := document.source_open(trace.directory, trace.output_name)
  if !valid {ok = false; return}
  defer document.source_close(&output_source)
  exists = true
  output, ok = disk_project(&output_source)
 }
 return
}

disk_close :: proc(trace: ^Disk_Trace) {
 document.source_close(&trace.initial)
 delete(trace.directory)
 delete(trace.output_name)
}

// Execute one action against pinned production sources and observe the disk.
disk_move :: proc(trace: ^Disk_Trace, s: ^State, a: q.Row) -> bool {
 page, p := a["page"].(string); node, n := a["node"].(string)
 x, xok := q.integer(a["x"]); y, yok := q.integer(a["y"]); snap, sok := q.integer(a["snapshot"])
 eligible, e := a["eligible"].(bool); publish, b := a["publish"].(bool); separate, d := a["distinct"].(bool)
 if !p || !n || !xok || !yok || !sok || !e || !b || !d {return false}
 current, opened := document.source_open(trace.directory, "source.jsonl")
 if !opened {return false}
 defer document.source_close(&current)
 before_saved, before_output, before_exists, read_ok := disk_read(trace)
 if !read_ok {return false}
 prior: document.Source
 had_prior := len(trace.output_name) > 0
 if had_prior {
  prior, opened = document.source_open(trace.directory, trace.output_name)
  if !opened {return false}
 }
 defer if had_prior {document.source_close(&prior)}
 chosen := &current
 if snap != s.version {chosen = &trace.initial}
 candidate, plan, candidate_ok := document.candidate_move(&chosen.doc, page, node, {f64(x), f64(y)})
 if !candidate_ok && plan.diagnostic == .None {return false}
 defer if candidate_ok {document.destroy(&candidate)}
 dest: posix.FD = -1
 name := ""
 if !eligible {dest = chosen.parent; name = "reserved.jsonl"
 } else if separate {dest = chosen.parent; trace.next_output += 1; name = fmt.tprintf("output-%d.jsonl", trace.next_output)}
 reserved: document.Source
 if !eligible {
  reserved, opened = document.source_open(trace.directory, name)
  if !opened {return false}
 }
 defer if !eligible {document.source_close(&reserved)}
 if !publish {if os.set_env("NODETTO_DOCUMENT_PROBE", "fail_publish") != nil {return false}}
 result := document.source_save(chosen, plan, &candidate, dest, name)
 if !publish {if !os.unset_env("NODETTO_DOCUMENT_PROBE") {return false}}
 #partial switch result {
 case .Saved: s.result = "changed"
 case .Unchanged: s.result = "unchanged"
 case .Stale: s.result = "stale"
 case .Destination_Ineligible: s.result = "ineligible"
 case .Invalid: s.result = "invalid"
 case .Publish_Failed: s.result = "publish_failed"
 case: return false
 }
 after, valid := document.source_open(trace.directory, "source.jsonl")
 if !valid {return false}
 defer document.source_close(&after)
 replaced := current.identity.st_dev != after.identity.st_dev || current.identity.st_ino != after.identity.st_ino
 if len(trace.output_name) > 0 && !document.source_matches(prior.parent, prior.name, prior.doc.snapshot.bytes, &prior.identity) {return false}
 if !eligible && !document.source_matches(reserved.parent, reserved.name, reserved.doc.snapshot.bytes, &reserved.identity) {return false}
 published := false
 if separate && eligible {
  target := strings.clone_to_cstring(name)
  defer delete(target)
  st: posix.stat_t
  status := posix.fstatat(chosen.parent, target, &st, {.SYMLINK_NOFOLLOW})
  if status == .OK {published = true
  } else if posix.errno() != .ENOENT {return false}
  if published != (result == .Saved) {return false}
 }
 if published {
  output, exists := document.source_open(trace.directory, name)
  if !exists {return false}
  document.source_close(&output)
  delete(trace.output_name); trace.output_name = strings.clone(name)
  s.writes += 1
 } else if replaced {s.version += 1; s.writes += 1}
 saved, output, exists, observed := disk_read(trace)
 if !observed {return false}
 if result != .Saved && (replaced || saved != before_saved || output != before_output || exists != before_exists) {return false}
 if result == .Saved && ((!separate && !replaced) || (separate && replaced)) {return false}
 s.saved, s.output, s.output_exists = saved, output, exists
 return true
}
