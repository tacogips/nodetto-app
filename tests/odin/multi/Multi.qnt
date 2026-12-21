// Bounded model of native page multi-selection and movement.
//
// Page p holds movers a, b, c (10 by 10 at x = 0, 20, 40, y = 0) and the attached
// edge e from a to c. Page q holds d, which no gesture on p may ever touch. The
// edge route is the horizontal band y in [4, 6] between the node centers.
// Two zoom levels (100 and 200 ticks) and history limits 0, 1 and 2 are covered.
// Logical pointer coordinates are multiples of 2 at 200 ticks so the integer
// division of the model is exact.
module Multi {
  type Doc = { a: int, b: int, c: int, d: int }
  type Entry = { before: Doc, after: Doc }
  type State = {
    doc: Doc, prev: Doc, hist: List[Entry], cursor: int, limit: int, zoom: int,
    sel: Set[str], base: Set[str], gesture: str, latched: bool, movers: Set[str],
    pending: str, press: int, py: int, cur: int, cy: int, focused: bool, failNext: bool,
    op: str, x: int, y: int, shift: bool, result: str
  }

  pure val start = { a: 0, b: 20, c: 40, d: 0 }
  pure val noIds: Set[str] = Set()
  pure val nodeIds = Set("a", "b", "c")
  pure val allItems = Set("a", "b", "c", "e")

  var s: State

  pure def iabs(n: int): int = if (n < 0) -n else n
  pure def imin(a: int, b: int): int = if (a < b) a else b
  pure def imax(a: int, b: int): int = if (a > b) a else b
  pure def world(zoom: int, v: int): int = v * 100 / zoom
  pure def pos(d: Doc, id: str): int = if (id == "a") d.a else if (id == "b") d.b else d.c
  pure def shiftBy(d: Doc, ids: Set[str], dx: int): Doc = {
    a: if (ids.contains("a")) d.a + dx else d.a,
    b: if (ids.contains("b")) d.b + dx else d.b,
    c: if (ids.contains("c")) d.c + dx else d.c,
    d: d.d
  }
  pure def inRow(wy: int): bool = wy >= 0 and wy < 10
  pure def hitNode(d: Doc, wx: int, wy: int): str =
    if (inRow(wy) and wx >= d.c and wx < d.c + 10) "c"
    else if (inRow(wy) and wx >= d.b and wx < d.b + 10) "b"
    else if (inRow(wy) and wx >= d.a and wx < d.a + 10) "a"
    else ""
  pure def onRoute(d: Doc, x0: int, x1: int, y0: int, y1: int): bool =
    x0 <= imax(d.a, d.c) + 5 and x1 >= imin(d.a, d.c) + 5 and y0 <= 6 and y1 >= 4
  pure def overlapsNode(d: Doc, id: str, x0: int, x1: int, y0: int, y1: int): bool =
    x0 <= pos(d, id) + 10 and x1 >= pos(d, id) and y0 <= 10 and y1 >= 0

  // Frozen base plus every item overlapping the closed brush.
  pure def brushSel(n: State, x: int, y: int): Set[str] = {
    val x0 = world(n.zoom, imin(n.press, x))
    val x1 = world(n.zoom, imax(n.press, x))
    val y0 = world(n.zoom, imin(n.py, y))
    val y1 = world(n.zoom, imax(n.py, y))
    val hits = nodeIds.filter(id => overlapsNode(n.doc, id, x0, x1, y0, y1))
    val edge = if (onRoute(n.doc, x0, x1, y0, y1)) Set("e") else noIds
    n.base.union(hits).union(edge)
  }

  pure def previewOf(n: State): Doc =
    if (n.gesture == "move" and n.latched) shiftBy(n.doc, n.movers, world(n.zoom, n.cur - n.press)) else n.doc
  pure def settle(n: State): State = { ...n, prev: previewOf(n) }
  pure def endGesture(n: State): State =
    { ...n, gesture: "none", latched: false, movers: noIds, base: noIds, pending: "" }
  pure def cancelG(n: State): State =
    if (n.gesture == "brush") endGesture({ ...n, sel: n.base }) else endGesture(n)

  action initWith(limit: int, zoom: int): bool = {
    s' = settle({ doc: start, prev: start, hist: [], cursor: 0, limit: limit, zoom: zoom,
      sel: noIds, base: noIds, gesture: "none", latched: false, movers: noIds, pending: "",
      press: 0, py: 0, cur: 0, cy: 0, focused: true, failNext: false,
      op: "init", x: 0, y: 0, shift: false, result: "init" })
  }
  action init = {
    nondet limit = Set(0, 1, 2).oneOf()
    nondet zoom = Set(100, 200).oneOf()
    initWith(limit, zoom)
  }

  // One deterministic initializer per limit and zoom for generated coverage.
  action init_0_100 = initWith(0, 100)
  action init_1_100 = initWith(1, 100)
  action init_2_100 = initWith(2, 100)
  action init_0_200 = initWith(0, 200)
  action init_1_200 = initWith(1, 200)
  action init_2_200 = initWith(2, 200)

  action down(x: int, y: int, sh: bool): bool = {
    val ok = s.focused and s.gesture == "none"
    val wx = world(s.zoom, x)
    val wy = world(s.zoom, y)
    val node = hitNode(s.doc, wx, wy)
    val hit = if (node != "") node else if (onRoute(s.doc, wx, wx, wy, wy)) "e" else ""
    val member = s.sel.contains(hit)
    val nsel =
      if (hit == "") (if (sh) s.sel else noIds)
      else if (sh) (if (member) s.sel.exclude(Set(hit)) else s.sel.union(Set(hit)))
      else if (member) s.sel
      else Set(hit)
    val mov = nsel.intersect(nodeIds)
    val g = if (hit == "") "brush" else if (mov.size() > 0) "move" else "press"
    val pressed = { ...s, sel: nsel, base: if (hit == "" and sh) s.sel else noIds, gesture: g,
      latched: false, movers: if (hit == "") noIds else mov,
      pending: if (hit != "" and not(sh) and member) hit else "",
      press: x, py: y, cur: x, cy: y }
    val nxt = if (ok) pressed else s
    s' = settle({ ...nxt, op: "down", x: x, y: y, shift: sh, result: if (ok) "ok" else "rejected" })
  }

  // A move gesture keeps its press row so the model stays one-dimensional.
  action drag(x: int, y: int): bool = all { s.gesture != "move" or y == s.py, dragAt(x, y) }
  action up(x: int, y: int): bool = all { s.gesture != "move" or y == s.py, upAt(x, y) }

  action dragAt(x: int, y: int): bool = {
    val ok = s.focused and s.gesture != "none"
    val lat = s.latched or iabs(x - s.press) > 3 or iabs(y - s.py) > 3
    val moved = { ...s, cur: x, cy: y, latched: lat,
      sel: if (s.gesture == "brush" and lat) brushSel(s, x, y) else s.sel }
    val nxt = if (ok) moved else s
    s' = settle({ ...nxt, op: "drag", x: x, y: y, shift: false, result: if (ok) "ok" else "rejected" })
  }

  action upAt(x: int, y: int): bool = {
    val ok = s.focused and s.gesture != "none"
    val lat = s.latched or iabs(x - s.press) > 3 or iabs(y - s.py) > 3
    val dx = world(s.zoom, x - s.press)
    val moved = shiftBy(s.doc, s.movers, dx)
    val inRange = iabs(moved.a) <= 1000000000 and iabs(moved.b) <= 1000000000 and iabs(moved.c) <= 1000000000
    val commit = s.gesture == "move" and lat and dx != 0
    val reserveFail = s.limit > 0 and s.failNext
    val published = commit and inRange and not(reserveFail)
    val failed = commit and not(published)
    val kept = s.hist.slice(0, s.cursor).append({ before: s.doc, after: moved })
    val trimmed = if (kept.length() > s.limit) kept.slice(1, kept.length()) else kept
    val remember = published and s.limit > 0
    val nsel =
      if (s.gesture == "brush") (if (lat) brushSel(s, x, y) else s.sel)
      else if (not(lat) and s.pending != "") Set(s.pending)
      else s.sel
    val after = endGesture({ ...s, sel: nsel, cur: x, cy: y,
      doc: if (published) moved else s.doc,
      hist: if (remember) trimmed else s.hist,
      cursor: if (remember) trimmed.length() else s.cursor })
    val nxt = if (ok) after else s
    s' = settle({ ...nxt, failNext: false, op: "up", x: x, y: y, shift: false,
      result: if (ok and not(failed)) "ok" else "rejected" })
  }

  action blur: bool = {
    val c = cancelG(s)
    s' = settle({ ...c, focused: false, op: "blur", x: 0, y: 0, shift: false, result: "ok" })
  }
  action focus: bool =
    s' = settle({ ...s, focused: true, op: "focus", x: 0, y: 0, shift: false, result: "ok" })

  action escape: bool = {
    val ok = s.focused and (s.gesture != "none" or s.sel.size() > 0)
    val after = if (s.gesture != "none") cancelG(s) else { ...s, sel: noIds }
    val nxt = if (ok) after else s
    s' = settle({ ...nxt, op: "escape", x: 0, y: 0, shift: false, result: if (ok) "ok" else "rejected" })
  }

  action selectAll: bool = {
    val ok = s.focused and s.gesture == "none"
    val nxt = if (ok) { ...s, sel: allItems } else s
    s' = settle({ ...nxt, op: "selectall", x: 0, y: 0, shift: false, result: if (ok) "ok" else "rejected" })
  }

  action undoStep: bool = {
    val can = s.focused and s.cursor > 0
    val c = if (s.focused) cancelG(s) else s
    s' = settle({ ...c, op: "undo", x: 0, y: 0, shift: false,
      doc: if (can) s.hist.nth(s.cursor - 1).before else c.doc,
      cursor: if (can) s.cursor - 1 else c.cursor,
      result: if (can) "ok" else "rejected" })
  }

  action redoStep: bool = {
    val can = s.focused and s.cursor < s.hist.length()
    val c = if (s.focused) cancelG(s) else s
    s' = settle({ ...c, op: "redo", x: 0, y: 0, shift: false,
      doc: if (can) s.hist.nth(s.cursor).after else c.doc,
      cursor: if (can) s.cursor + 1 else c.cursor,
      result: if (can) "ok" else "rejected" })
  }

  action failNextStep: bool =
    s' = settle({ ...s, failNext: true, op: "failnext", x: 0, y: 0, shift: false, result: "ok" })

  action step = {
    nondet x = Set(0, 2, 3, 4, 5, 8, 10, 14, 15, 25, 30, 45, 50, 90, 1000000001).oneOf()
    nondet y = Set(4, 6, 10, 14, 30, -20).oneOf()
    nondet sh = Set(false, true).oneOf()
    all {
      s.zoom == 100 or x % 2 == 0,
      any {
        down(x, y, sh), drag(x, y), up(x, y), blur, focus, escape, selectAll,
        undoStep, redoStep, failNextStep
      }
    }
  }

  val safe =
    s.cursor >= 0 and s.cursor <= s.hist.length() and s.hist.length() <= s.limit and
    s.doc.d == 0 and s.prev.d == 0 and
    s.sel.subseteq(allItems) and s.movers.subseteq(s.sel) and
    (s.gesture == "none" implies (not(s.latched) and s.movers == noIds and s.pending == "" and s.base == noIds)) and
    (s.gesture != "none" implies s.focused) and
    (s.gesture == "brush" implies s.movers == noIds) and
    (s.cursor > 0 implies s.hist.nth(s.cursor - 1).after == s.doc) and
    (s.cursor < s.hist.length() implies s.hist.nth(s.cursor).before == s.doc)

  run toggleShrinkEvict =
    initWith(2, 100)
      .then(down(5, 4, false)).then(up(5, 4)).expect(s.sel == Set("a") and s.cursor == 0)
      .then(down(25, 4, true)).then(up(25, 4)).expect(s.sel == Set("a", "b"))
      .then(down(45, 4, true)).expect(s.sel == Set("a", "b", "c") and s.movers == Set("a", "b", "c"))
      .then(drag(55, 4)).expect(s.prev == { a: 10, b: 30, c: 50, d: 0 } and s.doc == start)
      .then(up(55, 4)).expect(s.doc == { a: 10, b: 30, c: 50, d: 0 } and s.cursor == 1)
      .then(down(35, 4, true)).expect(s.sel == Set("a", "c") and s.movers == Set("a", "c"))
      .then(drag(45, 4)).then(up(45, 4))
      .expect(s.doc == { a: 20, b: 30, c: 60, d: 0 } and s.cursor == 2 and s.sel == Set("a", "c"))
      .then(down(25, 4, false)).expect(s.pending == "a" and s.movers == Set("a", "c"))
      .then(drag(30, 4)).then(up(30, 4))
      .expect(s.doc == { a: 25, b: 30, c: 65, d: 0 } and s.hist.length() == 2 and s.cursor == 2 and
        s.hist.nth(0).before == { a: 10, b: 30, c: 50, d: 0 })
      .then(undoStep).then(undoStep)
      .expect(s.doc == { a: 10, b: 30, c: 50, d: 0 } and s.cursor == 0)
      .then(undoStep).expect(s.result == "rejected" and s.doc == { a: 10, b: 30, c: 50, d: 0 })
      .then(redoStep).expect(s.doc == { a: 20, b: 30, c: 60, d: 0 } and s.cursor == 1 and s.sel == Set("a", "c"))

  run brushEscapeSelectAll =
    initWith(1, 200)
      .then(down(90, 30, false)).expect(s.gesture == "brush" and s.sel == noIds)
      .then(drag(0, -20)).expect(s.sel == allItems)
      .then(drag(30, 14)).expect(s.sel == Set("b", "c"))
      .then(escape).expect(s.sel == noIds and s.gesture == "none" and s.doc == start)
      .then(selectAll).expect(s.sel == allItems)
      .then(down(10, 8, true)).expect(s.sel == Set("b", "c", "e") and s.movers == Set("b", "c"))
      .then(blur).expect(s.gesture == "none" and not(s.focused) and s.sel == Set("b", "c", "e"))
      .then(down(5, 4, false)).expect(s.result == "rejected" and s.gesture == "none")
      .then(up(10, 8)).expect(s.result == "rejected" and s.doc == start)
      .then(focus).expect(s.focused and s.cursor == 0)

  run failureBranchAndRange =
    initWith(2, 100)
      .then(down(5, 4, false)).then(drag(25, 4)).then(failNextStep).then(up(25, 4))
      .expect(s.result == "rejected" and s.doc == start and s.cursor == 0 and s.gesture == "none" and not(s.failNext))
      .then(down(5, 4, false)).then(drag(25, 4)).then(up(25, 4))
      .expect(s.doc.a == 20 and s.cursor == 1 and s.doc.d == 0)
      .then(undoStep).expect(s.doc == start and s.cursor == 0)
      .then(down(5, 4, false)).then(drag(15, 4)).then(up(15, 4))
      .expect(s.doc.a == 10 and s.cursor == 1)
      .then(redoStep).expect(s.result == "rejected" and s.doc.a == 10)
      .then(down(10, 4, false)).then(up(1000000001, 4))
      .expect(s.result == "rejected" and s.doc.a == 10 and s.cursor == 1 and s.gesture == "none")

  run edgeOnlyAndMixedDrag =
    initWith(0, 100)
      .then(down(15, 4, false)).expect(s.sel == Set("e") and s.gesture == "press")
      .then(up(15, 4)).then(down(15, 4, false)).then(drag(40, 4)).then(up(40, 4))
      .expect(s.doc == start and s.sel == Set("e"))
      .then(down(5, 4, true)).expect(s.sel == Set("a", "e") and s.movers == Set("a"))
      .then(drag(25, 4)).then(up(25, 4))
      .expect(s.doc.a == 20 and s.hist.length() == 0 and s.cursor == 0 and s.sel == Set("a", "e") and s.doc.d == 0)
}
