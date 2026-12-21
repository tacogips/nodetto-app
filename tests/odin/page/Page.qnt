// Replay fixture: page p contains a at (0,0) and b at (10,0), each 2x2.
// Page q contains c at (20,0), 2x2. Controller opens p at scale 1, offset 0.
// Points and node origins are integral; the bounded drag domain stays in document range.
module Page {
  type Doc = { a: int, b: int, c: int }
  type State = { doc: Doc, saved: Doc, baseline: Doc, stale: bool, h0: Doc, h1: Doc, h2: Doc,
    cursor: int, count: int, focused: bool, captured: bool, latched: bool, selected: str,
    press: int, original: int, preview: int, op: str, x: int, y: int,
    event: str, result: str }
  pure val initial = { a: 0, b: 10, c: 20 }
  pure def abs(n: int): int = if (n < 0) -n else n
  // The fixture contains a connector on each page; projection retains only p.
  pure val nodeRecords = Set({ id: "a", page: "p" }, { id: "b", page: "p" }, { id: "c", page: "q" })
  pure val connectorRecords = Set({ id: "ab", page: "p" }, { id: "cc", page: "q" })
  pure val sceneNodes = nodeRecords.filter(r => r.page == "p").map(r => r.id)
  pure val sceneConnectors = connectorRecords.filter(r => r.page == "p").map(r => r.id)
  var s: State
  action init = s' = { doc: initial, saved: initial, baseline: initial, stale: false, h0: initial, h1: initial,
    h2: initial, cursor: 0, count: 0, focused: true, captured: false, latched: false,
    selected: "", press: 0, original: 0, preview: 0, op: "init", x: 0, y: 0,
    event: "", result: "init" }
  pure def hit(d: Doc, x: int, y: int): str =
    if (y >= 0 and y < 2 and x >= d.b and x < d.b + 2) "b"
    else if (y >= 0 and y < 2 and x >= d.a and x < d.a + 2) "a" else ""
  action begin(x: int, y: int): bool = {
    val id = hit(s.doc, x, y)
    val allowed = s.focused and not(s.captured)
    val origin = if (id == "a") s.doc.a else s.doc.b
    s' = { ...s, op: "begin", x: x, y: y, event: "", result: if (allowed and id != "") "ok" else "rejected",
      selected: if (allowed) id else s.selected, captured: if (allowed) id != "" else s.captured,
      latched: if (allowed) false else s.latched,
      press: if (allowed and id != "") x else s.press,
      original: if (allowed and id != "") origin else s.original,
      preview: if (allowed and id != "") origin else s.preview }
  }
  action move(x: int, y: int): bool = {
    val ok = s.focused and s.captured
    // A drag latches once the pointer is more than 3 points from the press.
    val latched = s.latched or abs(x - s.press) > 3 or abs(y) > 3
    s' = { ...s, op: "move", x: x, y: y, event: "", result: if (ok) "ok" else "rejected",
      latched: if (ok) latched else s.latched,
      preview: if (ok) (if (latched) s.original + x - s.press else s.original) else s.preview }
  }
  action release(x: int, y: int): bool = {
    val ok = s.focused and s.captured
    val latched = s.latched or abs(x - s.press) > 3 or abs(y) > 3
    val target = if (latched) s.original + x - s.press else s.original
    // The replay domain uses horizontal drags and document coordinate bounds.
    val valid = y == 0 and target >= -1000000000 and target <= 1000000000
    val changed = ok and valid and target != s.original
    val updated = if (s.selected == "a") { ...s.doc, a: target } else { ...s.doc, b: target }
    val base = if (s.cursor == 0) s.h0 else if (s.cursor == 1) s.h1 else s.h2
    s' = { ...s, op: "release", x: x, y: y, event: "",
      result: if (not(ok) or (target != s.original and not(valid))) "rejected" else "ok",
      captured: if (ok) false else s.captured, preview: if (ok) 0 else s.preview,
      doc: if (changed) updated else s.doc,
      h0: if (changed and s.cursor == 2) s.h1 else s.h0,
      h1: if (changed and s.cursor == 0) updated else if (changed and s.cursor == 2) base else s.h1,
      h2: if (changed and s.cursor >= 1) updated else s.h2,
      cursor: if (changed) (if (s.cursor == 0) 1 else 2) else s.cursor,
      count: if (changed) (if (s.cursor == 0) 1 else 2) else s.count }
  }
  action focus(active: bool): bool = s' = { ...s, op: "focus", event: if (active) "focus" else "blur", x: 0, y: 0,
    focused: active, captured: if (active) s.captured else false,
    preview: if (active) s.preview else 0, result: "ok" }
  action travel(direction: str): bool = {
    val ok = s.focused and (if (direction == "undo") s.cursor > 0 else s.cursor < s.count)
    val updated = if (direction == "undo") s.cursor - 1 else s.cursor + 1
    val doc = if (updated == 0) s.h0 else if (updated == 1) s.h1 else s.h2
    s' = { ...s, op: direction, event: direction, x: 0, y: 0,
      captured: if (s.focused) false else s.captured, preview: if (s.focused) 0 else s.preview,
      cursor: if (ok) updated else s.cursor, doc: if (ok) doc else s.doc,
      result: if (ok) "ok" else "rejected" }
  }
  action save(outcome: str): bool = {
    val allowed = s.focused and not(s.captured)
    val changed = s.doc != s.baseline
    val fresh = not(s.stale) and outcome != "stale"
    val published = allowed and fresh and changed and (outcome == "saved" or outcome == "postcommit_failed")
    s' = { ...s, op: "save", event: outcome, x: 0, y: 0,
      saved: if (published) s.doc else s.saved,
      baseline: if (published and outcome == "saved") s.doc else s.baseline,
      stale: s.stale or (published and outcome == "postcommit_failed"),
      result: if (not(allowed)) "rejected" else if (not(fresh)) "stale" else if (not(changed)) "unchanged" else outcome }
  }
  action step = {
    nondet x = Set(0, 1, 10, 11, 20, 21, 30, 1000000001).oneOf()
    nondet outcome = Set("saved", "stale", "failed", "postcommit_failed").oneOf()
    any { begin(x, 0), move(x, 0), release(x, 0), focus(false), focus(true),
      travel("undo"), travel("redo"), save(outcome) }
  }
  val safe = s.cursor >= 0 and s.cursor <= s.count and s.count <= 2 and
    s.doc.c == 20 and s.saved.c == 20 and
    (if (s.cursor == 0) s.doc == s.h0 else if (s.cursor == 1) s.doc == s.h1 else s.doc == s.h2)
  run journey = init.expect(sceneNodes == Set("a", "b") and sceneConnectors == Set("ab") and
      s.focused and not(s.captured) and s.selected == "" and s.doc == s.saved)
    .then(begin(20, 0)).expect(s.result == "rejected")
    .then(begin(0, 0)).then(move(1, 0)).then(release(0, 0)).expect(s.doc == initial)
    .then(begin(0, 0)).then(release(3, 0)).expect(s.doc == initial and s.cursor == 0)
    .then(begin(0, 0)).then(release(4, 0)).expect(s.doc.a == 4)
    .then(save("failed")).expect(s.result == "failed" and s.saved == initial and s.doc != s.baseline)
    .then(save("stale")).expect(s.result == "stale" and s.saved == initial)
    .then(save("saved")).expect(s.result == "saved" and s.saved.a == 4 and s.doc == s.baseline)
    .then(begin(10, 0)).then(focus(false)).then(release(14, 0)).expect(s.doc.b == 10)
    .then(focus(true)).then(travel("undo")).then(travel("redo")).expect(s.doc.a == 4)
    .then(travel("undo")).then(begin(10, 0)).then(release(14, 0))
    .then(travel("redo")).expect(s.result == "rejected" and s.doc.b == 14)
    .then(save("postcommit_failed")).expect(s.result == "postcommit_failed" and s.stale and s.saved == s.doc and s.baseline != s.doc)
    .then(save("saved")).expect(s.result == "stale")
}
