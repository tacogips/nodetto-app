package document

import "core:sys/posix"
import "core:strings"
import "core:os"

// Source holds the pinned directory and validated snapshot. Close it after use.
Source :: struct {
 parent: posix.FD,
 parent_path: cstring,
 name: cstring,
 identity: posix.stat_t,
 doc: Owned_Document,
}

source_close :: proc(source: ^Source) {
 destroy(&source.doc)
 delete(source.name)
 delete(source.parent_path)
 if source.parent >= 0 { _ = posix.close(source.parent) }
 source.parent = -1
}

source_same_stat :: proc(a, b: posix.stat_t) -> bool {
 return a.st_dev == b.st_dev && a.st_ino == b.st_ino && a.st_mode == b.st_mode &&
  a.st_nlink == b.st_nlink && a.st_size == b.st_size &&
  a.st_mtim.tv_sec == b.st_mtim.tv_sec && a.st_mtim.tv_nsec == b.st_mtim.tv_nsec &&
  a.st_ctim.tv_sec == b.st_ctim.tv_sec && a.st_ctim.tv_nsec == b.st_ctim.tv_nsec
}

// The final component must be a single name relative to the pinned parent.
source_open :: proc(parent_path, name: string) -> (source: Source, ok: bool) {
 source.parent = -1
 if len(parent_path) == 0 || len(name) == 0 || name == "." || name == ".." || strings.contains(name, "/") || strings.contains(name, "\x00") || strings.contains(parent_path, "\x00") {return}
 // Preserve pathname resolution (including symlinks and ..) relative to the
 // launch directory, rather than resolving it to the pinned directory.
 if strings.has_prefix(parent_path, "/") {
  source.parent_path = strings.clone_to_cstring(parent_path)
 } else {
  cwd: [16384]byte
  if getcwd(&cwd[0], len(cwd)) == nil {return}
  source.parent_path = strings.clone_to_cstring(fmt.tprintf("%s/%s", string(cast(cstring)&cwd[0]), parent_path))
 }
 source.parent = posix.open(source.parent_path, {.DIRECTORY, .CLOEXEC})
 if source.parent < 0 {delete(source.parent_path); source.parent_path = nil; return}
 source.name = strings.clone_to_cstring(name)
 defer if !ok {source_close(&source)}
 fd := posix.openat(source.parent, source.name, {.NOFOLLOW, .NONBLOCK, .CLOEXEC})
 if fd < 0 {return}
 defer _ = posix.close(fd)
 before: posix.stat_t
 if posix.fstat(fd, &before) != .OK || !posix.S_ISREG(before.st_mode) || before.st_nlink != 1 || before.st_size <= 0 || before.st_size > MAX_BYTES {return}
 bytes := make([]byte, int(before.st_size))
 defer delete(bytes)
 offset := 0
 for offset < len(bytes) {
  n := posix.read(fd, raw_data(bytes[offset:]), uint(len(bytes))-uint(offset))
  if n <= 0 {return}
  offset += int(n)
 }
 extra: [1]byte
 if posix.read(fd, &extra[0], 1) != 0 {return}
 after: posix.stat_t
 if posix.fstat(fd, &after) != .OK || !source_same_stat(before, after) {return}
 source.doc, ok = parse(bytes)
 if !ok {
  // parse has already released its partial document on failure.
  source.doc = {}
  return
 }
 source.identity = after
 return
}

import "core:fmt"
foreign import libc "system:c"
foreign libc {
 flock :: proc(fd: i32, operation: i32) -> i32 ---
 renameatx_np :: proc(fromfd: i32, from: cstring, tofd: i32, to: cstring, flags: u32) -> i32 ---
 arc4random :: proc() -> u32 ---
 getcwd :: proc(buf: ^byte, size: int) -> ^byte ---
}

source_parent_matches :: proc(source: ^Source) -> bool {
 fd := posix.open(source.parent_path, {.DIRECTORY, .CLOEXEC})
 if fd < 0 {return false}
 defer _ = posix.close(fd)
 pinned, current: posix.stat_t
 return posix.fstat(source.parent, &pinned) == .OK && posix.fstat(fd, &current) == .OK && pinned.st_dev == current.st_dev && pinned.st_ino == current.st_ino
}

source_probe_env :: proc() -> string {return os.get_env("NODETTO_DOCUMENT_PROBE", context.allocator)}

when #config(NODETTO_DOCUMENT_PROBE, false) {
 // The harness explicitly selects an owner or contender and supplies pipes on
 // stdin and stderr. Each barrier emits one byte and waits for one byte.
 source_probe_barrier :: proc(token: byte) -> bool {
  reply: byte
  signal := token
  return posix.write(2, &signal, 1) == 1 && posix.read(0, &reply, 1) == 1
 }
}

Save_Result :: enum { Saved, Unchanged, Stale, Destination_Ineligible, Invalid, Publish_Failed, Postcommit_Failed }

// Compare a freshly opened regular file, including its identity and every byte.
source_matches :: proc(parent: posix.FD, name: cstring, expected: []byte, identity: ^posix.stat_t = nil, observed: ^posix.stat_t = nil) -> bool {
 fd := posix.openat(parent, name, {.NOFOLLOW, .NONBLOCK, .CLOEXEC})
 if fd < 0 {return false}
 defer _ = posix.close(fd)
 before: posix.stat_t
 if posix.fstat(fd, &before) != .OK || !posix.S_ISREG(before.st_mode) || before.st_nlink != 1 || i64(before.st_size) != i64(len(expected)) {return false}
 if identity != nil && !source_same_stat(before, identity^) {return false}
 buffer: [4096]byte
 offset := 0
 for offset < len(expected) {
  n := posix.read(fd, &buffer[0], uint(min(len(buffer), len(expected)-offset)))
  if n <= 0 {return false}
  for i in 0..<int(n) {if buffer[i] != expected[offset+i] {return false}}
  offset += int(n)
 }
 extra: [1]byte
 if posix.read(fd, &extra[0], 1) != 0 {return false}
 after: posix.stat_t
 if posix.fstat(fd, &after) != .OK || !source_same_stat(before, after) {return false}
 if observed != nil {observed^ = after}
 return true
}

// destination_parent and destination_name identify an absent distinct output;
// pass a negative descriptor for an in-place save.
source_save :: proc(source: ^Source, plan: Move_Plan, candidate: ^Owned_Document, destination_parent: posix.FD = -1, destination_name: string = "", published_identity: ^posix.stat_t = nil) -> Save_Result {
 when #config(NODETTO_DOCUMENT_PROBE, false) {
  probe := source_probe_env()
  defer delete(probe)
  if probe == "owner" || probe == "contender" {
   if !source_probe_barrier('P') {return .Publish_Failed}
   if probe == "contender" {
    result := flock(i32(source.parent), 2 | 4)
    if result == 0 {
     _ = flock(i32(source.parent), 8)
     return .Publish_Failed
    }
    if posix.errno() != .EWOULDBLOCK || !source_probe_barrier('B') {return .Publish_Failed}
   }
  }
 }
 if flock(i32(source.parent), 2) != 0 {return .Publish_Failed}
 defer _ = flock(i32(source.parent), 8)
 if !source_parent_matches(source) {return .Stale}
 separate := destination_parent >= 0
 target_parent := source.parent
 target_name := source.name
 if separate {
  if len(destination_name) == 0 || destination_name == "." || destination_name == ".." || strings.contains(destination_name, "/") || strings.contains(destination_name, "\x00") {return .Destination_Ineligible}
  target_parent = destination_parent
  target_name = strings.clone_to_cstring(destination_name)
 }
 defer if separate {delete(target_name)}
 fresh := source_matches(source.parent, source.name, source.doc.snapshot.bytes, &source.identity)
 when #config(NODETTO_DOCUMENT_PROBE, false) {
  if probe == "owner" && !source_probe_barrier('A') {return .Publish_Failed}
 }
 eligible := true
 if separate {
  st: posix.stat_t
  eligible = posix.fstatat(target_parent, target_name, &st, {.SYMLINK_NOFOLLOW}) != .OK && posix.errno() == .ENOENT
 }
 decision := decide_publication(plan, fresh, eligible, true)
 if decision.action == .Unchanged {return .Unchanged}
 if decision.action == .Reject {
  if decision.diagnostic == .Stale {return .Stale}
  if decision.diagnostic == .Destination_Ineligible {return .Destination_Ineligible}
  return .Invalid
 }
 if candidate == nil || len(candidate.snapshot.bytes) == 0 {return .Invalid}
 temp: cstring
 fd: posix.FD = -1
 for _ in 0..<128 {
  temp = strings.clone_to_cstring(fmt.tprintf(".nodetto-%08x-%08x", arc4random(), arc4random()))
  fd = posix.openat(target_parent, temp, {.CREAT, .EXCL, .WRONLY, .CLOEXEC}, posix.mode_t{.IRUSR, .IWUSR})
  if fd >= 0 {break}
  delete(temp); temp = nil
  if posix.errno() != .EEXIST {return .Publish_Failed}
 }
 if fd < 0 {return .Publish_Failed}
 defer delete(temp)
 staged := true
 defer if staged {_ = posix.unlinkat(target_parent, temp, {})}
 bytes := candidate.snapshot.bytes
 offset := 0
 for offset < len(bytes) {
  count := uint(len(bytes))-uint(offset)
  when #config(NODETTO_DOCUMENT_PROBE, false) {
   if (probe == "short_write" || probe == "partial_write_fail") && offset == 0 {
    if count < 2 {_ = posix.close(fd); return .Publish_Failed}
    count = max(uint(1), count / 2)
   }
   if probe == "partial_write_fail" && offset > 0 {_ = posix.close(fd); return .Publish_Failed}
  }
  n := posix.write(fd, raw_data(bytes[offset:]), count)
  if n <= 0 {_ = posix.close(fd); return .Publish_Failed}
  offset += int(n)
 }
 staged_identity: posix.stat_t
 identified := posix.fstat(fd, &staged_identity) == .OK
 flushed := posix.fsync(fd) == .OK
 closed := posix.close(fd) == .OK
 if !identified || !flushed || !closed {return .Publish_Failed}
 when #config(NODETTO_DOCUMENT_PROBE, false) {
  if probe == "fail_publish" {return .Publish_Failed}
 }
 published := false
 if !source_parent_matches(source) {return .Stale}
 if separate {published = renameatx_np(i32(target_parent), temp, i32(target_parent), target_name, 4) == 0
 } else {published = posix.renameat(target_parent, temp, target_parent, target_name) == .OK}
 if !published {return .Publish_Failed}
 staged = false
 if !source_parent_matches(source) {return .Postcommit_Failed}
 when #config(NODETTO_DOCUMENT_PROBE, false) {
  if probe == "postcommit_recheck_fail" {return .Postcommit_Failed}
 }
 published_stat: posix.stat_t
 if !source_matches(target_parent, target_name, bytes, nil, &published_stat) || published_stat.st_dev != staged_identity.st_dev || published_stat.st_ino != staged_identity.st_ino {return .Postcommit_Failed}
 if published_identity != nil {published_identity^ = published_stat}
 return .Saved
}

// Stage an independent baseline before publication. The caller retains ownership
// of working, so subsequent edits and history remain valid across saves.
source_save_working :: proc(source: ^Source, plan: Move_Plan, working: ^Owned_Document) -> Save_Result {
 if working == nil {return .Invalid}
 staged, ok := parse(working.snapshot.bytes)
 if !ok {return .Invalid}
 defer destroy(&staged)
 identity: posix.stat_t
 result := source_save(source, plan, &staged, published_identity = &identity)
 if result != .Saved {return result}
 if !source_parent_matches(source) || !source_matches(source.parent, source.name, staged.snapshot.bytes, &identity) || !source_parent_matches(source) {return .Postcommit_Failed}
 destroy(&source.doc)
 source.doc = staged
 staged = {}
 source.identity = identity
 return .Saved
}
