#+test
package document

import "core:os"
import "core:fmt"
import "core:strings"
import "core:sys/posix"
import "core:testing"

@(test)
source_private_fixture :: proc(t: ^testing.T) {
 tmp := os.get_env("TMPDIR", context.allocator)
 defer delete(tmp)
 testing.expect(t, len(tmp) > 0)
 if len(tmp) == 0 {return}
 template := strings.clone_to_cstring(fmt.tprintf("%s/nodetto-source-XXXXXX", tmp))
 defer delete(template)
 dir := posix.mkdtemp(cast([^]byte)template)
 testing.expect(t, dir != nil)
 if dir == nil {return}
 parent := posix.open(dir, {.DIRECTORY, .CLOEXEC})
 testing.expect(t, parent >= 0)
 if parent < 0 {return}
 defer _ = posix.close(parent)
 fd := posix.openat(parent, "file", {.CREAT, .EXCL, .WRONLY}, posix.mode_t{.IRUSR, .IWUSR})
 testing.expect(t, fd >= 0)
 if fd < 0 {return}
 data: string = `{"kind":"document","schemaVersion":1,"id":"d"}` + "\n" + `{"kind":"page","id":"p","name":"P","pageKind":"freeform"}`
 count := posix.write(fd, raw_data(data), len(data))
 testing.expect(t, int(count) == len(data))
 testing.expect(t, posix.close(fd) == .OK)
 source, ok := source_open(string(dir), "file")
 testing.expect(t, ok)
 if ok {
  // A pinned directory descriptor must not authorize a save after its
  // pathname has been moved away, even if the original file is untouched.
  moved := strings.clone_to_cstring(fmt.tprintf("%s-moved", string(dir)))
  defer delete(moved)
 testing.expect(t, posix.rename(dir, moved) == 0)
  testing.expect(t, !source_parent_matches(&source))
  testing.expect(t, source_save(&source, {}, nil) == .Stale)
 testing.expect(t, posix.rename(moved, dir) == 0)
  testing.expect(t, source_parent_matches(&source))
  testing.expect(t, source_matches(source.parent, source.name, source.doc.snapshot.bytes, &source.identity))
  working, working_ok := parse(source.doc.snapshot.bytes)
  testing.expect(t, working_ok)
  if working_ok {
   plan := Move_Plan{changed = true}
   testing.expect(t, source_save_working(&source, plan, &working) == .Saved)
   testing.expect(t, source_save_working(&source, plan, &working) == .Saved)
   testing.expect(t, string(working.snapshot.bytes) == data)
   destroy(&working)
  }
  // An external same-length edit must invalidate the captured snapshot.
  edit := posix.openat(parent, "file", {.WRONLY, .TRUNC})
  testing.expect(t, edit >= 0)
  if edit >= 0 {
   changed := strings.clone(data)
   changed_bytes := transmute([]byte)changed
   changed_bytes[len(changed_bytes)-2] = 'X'
   testing.expect(t, int(posix.write(edit, raw_data(changed_bytes), len(changed_bytes))) == len(changed_bytes))
   testing.expect(t, posix.close(edit) == .OK)
   testing.expect(t, !source_matches(source.parent, source.name, source.doc.snapshot.bytes, &source.identity))
   testing.expect(t, !source_matches(source.parent, source.name, source.doc.snapshot.bytes))
   stale_working, stale_working_ok := parse(source.doc.snapshot.bytes)
   testing.expect(t, stale_working_ok)
   if stale_working_ok {
    testing.expect(t, source_save_working(&source, Move_Plan{changed = true}, &stale_working) == .Stale)
    testing.expect(t, string(source.doc.snapshot.bytes) == data)
    destroy(&stale_working)
   }
   delete(changed)
  }
  source_close(&source)
 }
 testing.expect(t, posix.symlinkat("file", parent, "sym") == .OK)
 _, symlink_ok := source_open(string(dir), "sym")
 testing.expect(t, !symlink_ok)
 testing.expect(t, posix.linkat(parent, "file", parent, "hard", {}) == .OK)
 _, hard_ok := source_open(string(dir), "file")
 testing.expect(t, !hard_ok)
}
