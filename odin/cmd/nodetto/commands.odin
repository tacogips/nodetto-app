#+build darwin
package main

import "core:encoding/json"
import "core:fmt"
import "core:os"
import "core:strconv"
import "core:strings"
import "core:sys/posix"
import document "../../document"
import host "host"

Inspect_Page :: struct {id, name: string}
Inspect_Node :: struct {id, page_id: string, origin, size: [2]f64}
Inspect_Connector :: struct {id, page_id, from_id, to_id: string}
Inspection :: struct {
 document_id: string,
 pages: [dynamic]Inspect_Page,
 nodes: [dynamic]Inspect_Node,
 connectors: [dynamic]Inspect_Connector,
 opaque_count: int,
}

split_path :: proc(path: string) -> (string, string) {
 i := strings.last_index(path, "/")
 if i < 0 {return ".", path}
 if i == 0 {return "/", path[1:]}
 return path[:i], path[i+1:]
}

open_arguments :: proc(args: []string) -> (path, page_id: string, ok: bool) {
 if len(args) != 2 && len(args) != 4 {return "", "", false}
 if args[0] != "open" || len(args[1]) == 0 {return "", "", false}
 if len(args) == 4 {
  if args[2] != "--page" || len(args[3]) == 0 {return "", "", false}
  return args[1], args[3], true
 }
 return args[1], "", true
}

command :: proc(args: []string) -> int {
 if len(args) == 0 {return 1}
 if args[0] == "open" {
  path, page_id, valid := open_arguments(args)
  if !valid {fmt.eprintln("usage: nodetto open FILE [--page ID]"); return 1}
  parent, name := split_path(path)
  source, ok := document.source_open(parent, name)
  if !ok {fmt.eprintln("unable to open or validate document"); return 1}
  defer document.source_close(&source)
  if len(page_id) == 0 {
   if len(source.doc.snapshot.pages) == 0 {fmt.eprintln("document has no pages"); return 1}
   page_id = source.doc.snapshot.pages[0].id
  }
  nonactivating := os.get_env("NODETTO_NONACTIVATING", context.temp_allocator) == "1"
  return host.run_page(&source, page_id, {title = "Nodetto", width = 800, height = 600, activate = !nonactivating, utility_panel = nonactivating})
 }
 switch args[0] {
 case "inspect", "validate":
  if len(args) != 2 {fmt.eprintln("invalid command arguments"); return 1}
 case "move":
  if len(args) != 6 && len(args) != 7 {fmt.eprintln("invalid command arguments"); return 1}
 case:
  fmt.eprintln("unknown command"); return 1
 }
 parent, name := split_path(args[1])
 source, ok := document.source_open(parent, name)
 if !ok {fmt.eprintln("unable to open or validate document"); return 1}
 defer document.source_close(&source)
 if args[0] == "validate" {fmt.println("{\"valid\":true}"); return 0}
 if args[0] == "inspect" {
  s := &source.doc.snapshot
  result := Inspection{document_id = s.document_id, opaque_count = s.opaque_count}
  defer delete(result.pages); defer delete(result.nodes); defer delete(result.connectors)
  for p in s.pages {append(&result.pages, Inspect_Page{p.id, p.name})}
  for n in s.nodes {append(&result.nodes, Inspect_Node{n.id, n.page_id, n.origin, n.size})}
  for c in s.connectors {append(&result.connectors, Inspect_Connector{c.id, c.page_id, c.from_id, c.to_id})}
  data, err := json.marshal(result)
  if err != nil {fmt.eprintln("unable to encode inspection"); return 1}
  defer delete(data)
  fmt.println(string(data)); return 0
 }
 x, xok := strconv.parse_f64(args[4]); y, yok := strconv.parse_f64(args[5])
 if !xok || !yok {fmt.eprintln("invalid coordinates"); return 1}
 candidate, plan, valid := document.candidate_move(&source.doc, args[2], args[3], {x, y})
 if !valid {fmt.eprintln("invalid move:", plan.diagnostic); return 1}
 defer document.destroy(&candidate)
 destination: posix.FD = -1
 defer if destination >= 0 {_ = posix.close(destination)}
 destination_name := ""
 if len(args) == 7 {
  destination_path: string
  destination_path, destination_name = split_path(args[6])
  path_c := strings.clone_to_cstring(destination_path)
  destination = posix.open(path_c, {.DIRECTORY, .CLOEXEC})
  delete(path_c)
  if destination < 0 {fmt.eprintln("unable to open destination directory"); return 1}
 }
 result := document.source_save(&source, plan, &candidate, destination, destination_name)
 #partial switch result {
 case .Saved: fmt.println("{\"changed\":true}"); return 0
 case .Unchanged: fmt.println("{\"changed\":false}"); return 0
 case: fmt.eprintln("move failed:", result); return 1
 }
}
