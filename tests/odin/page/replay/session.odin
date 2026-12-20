package main

import "core:bytes"
import "core:fmt"
import "core:os"
import "core:strings"
import "core:sys/posix"
import document "../../../../odin/document"
import editor "../../../../odin/editor"

// Session owns both the pinned disk source and the independently parsed editor.
// The Raven run lifecycle owns the directory and its files.
Session :: struct {
 directory: string,
 source: document.Source,
 controller: editor.Page_Controller,
}

session_begin :: proc() -> (session: Session, ok: bool) {
 root := os.get_env("RAVEN_RUN_DIR", context.allocator)
 defer delete(root)
 if len(root) == 0 {return}
 template := strings.clone_to_cstring(fmt.tprintf("%s/page-trace-XXXXXX", root))
 defer delete(template)
 dir := posix.mkdtemp(cast([^]byte)template)
 if dir == nil {return}
 session.directory = strings.clone(string(dir))
 parent := posix.open(dir, {.DIRECTORY, .CLOEXEC})
 if parent < 0 {delete(session.directory); session = {}; return}
 defer _ = posix.close(parent)
 fd := posix.openat(parent, "source.jsonl", {.CREAT, .EXCL, .WRONLY, .CLOEXEC}, posix.mode_t{.IRUSR, .IWUSR})
 if fd < 0 {delete(session.directory); session = {}; return}
 data := `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}` + "\n" + `{"kind":"page","id":"q","name":"Q","pageKind":"freeform"}` + "\n" + `{"kind":"element","id":"a","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":0,"y":0,"width":2,"height":2}}` + "\n" + `{"kind":"element","id":"b","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":10,"y":0,"width":2,"height":2}}` + "\n" + `{"kind":"element","id":"c","page":"q","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":20,"y":0,"width":2,"height":2}}` + "\n" + `{"kind":"element","id":"ab","page":"p","type":"edge.generic","semantic":{"from":"a","to":"b"}}` + "\n" + `{"kind":"element","id":"cc","page":"q","type":"edge.generic","semantic":{"from":"c","to":"c"}}` + "\n"
 count := posix.write(fd, raw_data(data), len(data))
 closed := posix.close(fd)
 if int(count) != len(data) || closed != .OK {delete(session.directory); session = {}; return}
 session.source, ok = document.source_open(session.directory, "source.jsonl")
 if !ok {delete(session.directory); session = {}; return}
 session.controller, ok = editor.page_init(session.source.doc.snapshot.bytes, "p")
 if !ok {document.source_close(&session.source); delete(session.directory); session = {}; return}
 session.controller.history_limit = 2
 return
}

session_save :: proc(session: ^Session) -> document.Save_Result {
 changed := !bytes.equal(session.source.doc.snapshot.bytes, session.controller.content.snapshot.bytes)
 return document.source_save_working(&session.source, {changed = changed}, &session.controller.content)
}

session_close :: proc(session: ^Session) {
 editor.page_destroy(&session.controller)
 document.source_close(&session.source)
 delete(session.directory)
 session^ = {}
}
