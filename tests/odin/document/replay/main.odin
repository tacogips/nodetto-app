package main

import "core:encoding/json"
import "core:fmt"
import "core:os"
import q "../../../../vendor/gekko/vendor/raven/quint-odin"

View :: struct {ax, ay, bx, by: i64}
State :: struct {saved, output: View, output_exists: bool, version, writes: i64, result: string}

check :: proc(name: string, step: int, field: string, want, got: $T) -> bool {
 if want != got {fmt.eprintf("%s step %d: mismatch %s: expected %v, actual %v\n", name, step, field, want, got); return false}
 return true
}
compare_view :: proc(name: string, step: int, prefix: string, value: json.Value, actual: View) -> bool {
 row, ok := value.(q.Row); if !ok {fmt.eprintf("%s step %d: mismatch %s: expected object\n", name, step, prefix); return false}
 values := [4]i64{actual.ax, actual.ay, actual.bx, actual.by}
 keys := [4]string{"ax", "ay", "bx", "by"}
 for key, i in keys {n, valid := q.integer(row[key]); if !valid || !check(name, step, fmt.tprintf("%s.%s", prefix, key), n, values[i]) {return false}}
 return true
}
compare :: proc(name: string, step: int, expected: q.Row, s: State) -> bool {
 if !compare_view(name, step, "saved", expected["saved"], s.saved) || !compare_view(name, step, "output", expected["output"], s.output) {return false}
 exists, ok := expected["outputExists"].(bool); if !ok || !check(name, step, "outputExists", exists, s.output_exists) {return false}
 version, vok := q.integer(expected["version"]); writes, wok := q.integer(expected["writes"])
 result, rok := expected["result"].(string)
 return vok && wok && rok && check(name, step, "version", version, s.version) && check(name, step, "writes", writes, s.writes) && check(name, step, "result", result, s.result)
}
main :: proc() {
 if len(os.args) != 2 {fmt.eprintln("usage: replay interchange.json"); os.exit(2)}
 bytes, err := os.read_entire_file(os.args[1], context.allocator); if err != nil {fmt.eprintln(err); os.exit(1)}
 defer delete(bytes)
 root, parse_err := json.parse(bytes, .JSON, true); if parse_err != nil {fmt.eprintln(parse_err); os.exit(1)}
 defer json.destroy_value(root)
 obj, ok := root.(q.Row); if !ok {os.exit(1)}
 traces, valid := obj["traces"].(json.Array); if !valid || len(traces) == 0 {os.exit(1)}
 for item in traces {
  trace, tok := item.(q.Row); if !tok {os.exit(1)}
  name, named := trace["name"].(string); steps, has := trace["steps"].(json.Array)
  if !named || !has || len(steps) == 0 {os.exit(1)}
  trace_disk, disk_ok := disk_begin(); if !disk_ok {fmt.eprintf("%s: disk initialization failed\n", name); os.exit(1)}
  s: State
  s.saved, s.output, s.output_exists, disk_ok = disk_read(&trace_disk)
  if !disk_ok {disk_close(&trace_disk); os.exit(1)}
  s.result = "init"
  for step_item, index in steps {
   step, valid_step := step_item.(q.Row); if !valid_step {os.exit(1)}
   action, valid_action := step["action"].(q.Row); expected, valid_expected := step["expected"].(q.Row)
   if !valid_action || !valid_expected {os.exit(1)}
   op, valid_op := action["op"].(string)
   if !valid_op {os.exit(1)}
   if index == 0 {
    if op != "init" {os.exit(1)}
   } else {
    if op != "move" {os.exit(1)}
    if !disk_move(&trace_disk, &s, action) {fmt.eprintf("%s step %d: disk action failed\n", name, index); os.exit(1)}
   }
   if !compare(name, index, expected, s) {os.exit(1)}
  }
  disk_close(&trace_disk)
 }
 fmt.printf("Replayed %d traces\n", len(traces))
}
