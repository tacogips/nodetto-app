module Move {
  type View = { ax: int, ay: int, bx: int, by: int }
  var op: str
  var page: str
  var node: str
  var x: int
  var y: int
  var snapshot: int
  var eligible: bool
  var publish: bool
  var distinct: bool
  var version: int
  var saved: View
  var output: View
  var outputExists: bool
  var writes: int
  var result: str
  var before: View
  var beforeWrites: int
  var beforeVersion: int

  pure val initial = { ax: 0, ay: 0, bx: 10, by: 10 }
  action init = all {
    op' = "init", page' = "", node' = "", x' = 0, y' = 0,
    snapshot' = 0, eligible' = true, publish' = true, distinct' = false,
    version' = 0, saved' = initial, output' = initial, outputExists' = false,
    writes' = 0, result' = "init", before' = initial, beforeWrites' = 0,
    beforeVersion' = 0
  }
  action move(p: str, n: str, nx: int, ny: int, snap: int, dest: bool, ok: bool, separate: bool): bool = {
    val valid = p == "page" and (n == "a" or n == "b") and nx >= -1000000000 and nx <= 1000000000 and ny >= -1000000000 and ny <= 1000000000
    val stale = snap != version
    val changed = if (n == "a") nx != saved.ax or ny != saved.ay else nx != saved.bx or ny != saved.by
    val candidate = if (n == "a") { ...saved, ax: nx, ay: ny } else { ...saved, bx: nx, by: ny }
    val commit = valid and not(stale) and dest and changed and ok
    all {
      op' = "move", page' = p, node' = n, x' = nx, y' = ny,
      snapshot' = snap, eligible' = dest, publish' = ok, distinct' = separate,
      before' = saved, beforeWrites' = writes, beforeVersion' = version,
      saved' = if (commit and not(separate)) candidate else saved,
      output' = if (commit and separate) candidate else output,
      outputExists' = (outputExists or (commit and separate)),
      version' = version + (if (commit and not(separate)) 1 else 0),
      writes' = writes + (if (commit) 1 else 0),
      result' = if (not(valid)) "invalid" else if (stale) "stale" else if (not(dest)) "ineligible" else if (not(changed)) "unchanged" else if (not(ok)) "publish_failed" else "changed"
    }
  }
  action step = {
    nondet p = Set("page", "wrong").oneOf()
    nondet n = Set("a", "b", "missing").oneOf()
    nondet nx = Set(0, 10, 20, 101, 1000000001).oneOf()
    nondet ny = Set(0, 10, 20).oneOf()
    nondet old = Set(true, false).oneOf()
    nondet dest = Set(true, false).oneOf()
    nondet ok = Set(true, false).oneOf()
    nondet separate = Set(true, false).oneOf()
    move(p, n, nx, ny, if (old) 0 else version, dest, ok, separate)
  }
  val safe = writes >= 0 and version >= 0 and
    (op == "init" or ((result == "changed") == (writes == beforeWrites + 1))) and
    (op == "init" or result == "changed" or (saved == before and version == beforeVersion and writes == beforeWrites)) and
    (op == "init" or distinct or result != "changed" or version == beforeVersion + 1)
  run firstWriterTest = init
    .then(move("page", "a", 20, 0, 0, true, true, false))
    .expect(result == "changed" and saved.ax == 20 and writes == 1)
    .then(move("page", "b", 20, 10, 0, true, true, false))
    .expect(result == "stale" and saved.bx == 10 and writes == 1)
    .then(move("page", "a", 20, 0, 1, true, true, false))
    .expect(result == "unchanged" and writes == 1)
  run rejectionTest = init
    .then(move("page", "b", 1000000001, 10, 0, true, true, false))
    .expect(result == "invalid" and saved == initial and writes == 0)
    .then(move("wrong", "a", 20, 0, 0, true, true, false))
    .expect(result == "invalid" and saved == initial)
    .then(move("page", "a", 0, 0, 0, false, true, true))
    .expect(result == "ineligible" and writes == 0)
    .then(move("page", "a", 20, 0, 0, true, false, false))
    .expect(result == "publish_failed" and saved == initial and writes == 0)
    .then(move("page", "b", 20, 10, 0, true, true, true))
    .expect(result == "changed" and outputExists and output.bx == 20 and saved == initial)
}
