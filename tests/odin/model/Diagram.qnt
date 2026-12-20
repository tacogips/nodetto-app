module Diagram {
  type Fraction = { n: int, d: int }
  type Point = { x: Fraction, y: Fraction }
  type LogicalPoint = { x: int, y: int }
  type Document = { a: Point, b: Point }
  type Pair = { before: Document, after: Document }
  type Camera = { ticks: int, x: Fraction, y: Fraction }
  type Input = { kind: str, x: int, y: int, valid: bool, zoom: int, limit: int, deny: bool, edge: bool }
  type Gesture = { active: bool, node: int, down: Point, logicalDown: LogicalPoint, origin: Point }
  var input: Input
  var doc: Document
  var visible: Document
  var pairs: List[Pair]
  var cursor: int
  var capacity: int
  var limit: int
  var focus: bool
  var selection: int
  var gesture: Gesture
  var camera: Camera
  var port: Point
  var portB: Point
  var status: str
  var redraw: bool
  var attempts: int
  var previous: Document
  var previousPairs: List[Pair]
  var previousCursor: int
  var previousCapacity: int
  var anchorX: Fraction
  var anchorY: Fraction

  pure val zero = { n: 0, d: 1 }
  pure def frac(n: int, d: int): Fraction = { n: n, d: d }
  pure def worldPoint(x: int, y: int): Point = { x: frac(x, 1), y: frac(y, 1) }
  pure val initialDoc = { a: worldPoint(80, 100), b: worldPoint(360, 100) }
  pure val idle = { active: false, node: 0, down: worldPoint(0, 0), logicalDown: { x: 0, y: 0 }, origin: worldPoint(0, 0) }
  pure def add(a: Fraction, b: Fraction): Fraction = frac(a.n * b.d + b.n * a.d, a.d * b.d)
  pure def sub(a: Fraction, b: Fraction): Fraction = frac(a.n * b.d - b.n * a.d, a.d * b.d)
  pure def fractionEq(a: Fraction, b: Fraction): bool = a.n * b.d == b.n * a.d
  pure def pointEq(a: Point, b: Point): bool = fractionEq(a.x, b.x) and fractionEq(a.y, b.y)
  pure def docEq(a: Document, b: Document): bool = pointEq(a.a, b.a) and pointEq(a.b, b.b)
  pure def inverse(t: int, offset: Fraction, s: int): Fraction = sub(frac(100 * s, t), offset)
  pure def hit(p: Point, x: Fraction, y: Fraction): bool = x.n * p.x.d >= p.x.n * x.d and x.n * p.x.d < (p.x.n + 100 * p.x.d) * x.d and y.n * p.y.d >= p.y.n * y.d and y.n * p.y.d < (p.y.n + 60 * p.y.d) * y.d
  pure def moved(d: Document, g: Gesture, x: int, y: int, ticks: int): Document = {
    val p = { x: add(g.origin.x, frac((x - g.logicalDown.x) * 100, ticks)), y: add(g.origin.y, frac((y - g.logicalDown.y) * 100, ticks)) }
    if (g.node == 1) { a: p, b: d.b } else { a: d.a, b: p }
  }
  pure def outA(d: Document): Point = { x: add(d.a.x, frac(100, 1)), y: add(d.a.y, frac(30, 1)) }
  pure def outB(d: Document): Point = { x: d.b.x, y: add(d.b.y, frac(30, 1)) }

  action initLimit(bound: int): bool = all {
    input' = { kind: "init", x: 0, y: 0, valid: true, zoom: 100, limit: bound, deny: false, edge: false },
    doc' = initialDoc, visible' = initialDoc, pairs' = List(), cursor' = 0, capacity' = 0, limit' = bound,
    focus' = true, selection' = 0, gesture' = idle,
    camera' = { ticks: 100, x: zero, y: zero }, port' = outA(initialDoc), portB' = outB(initialDoc),
    status' = "initialized", redraw' = false, attempts' = 0,
    previous' = initialDoc, previousPairs' = List(), previousCursor' = 0, previousCapacity' = 0,
    anchorX' = zero, anchorY' = zero
  }

  action init = initLimit(1000)

  action applyEventEdge(k: str, x: int, y: int, valid: bool, z: int, bound: int, deny: bool, edge: bool): bool = {
    val p = { x: x, y: y }
    val worldX = inverse(camera.ticks, camera.x, x)
    val worldY = inverse(camera.ticks, camera.y, y)
    val node = if (not(valid)) 0 else if (hit(visible.b, worldX, worldY)) 2 else if (hit(visible.a, worldX, worldY)) 1 else 0
    val down = k == "down" and focus and not(gesture.active)
    val moving = k == "move" and focus and valid and gesture.active
    val finish = k == "up" and gesture.active
    val candidate = if (finish and valid) moved(doc, gesture, x, y, camera.ticks) else doc
    val changed = finish and valid and not(docEq(candidate, doc))
    val reserve = changed and limit > 0 and cursor < limit and cursor >= capacity
    val failed = reserve and deny
    val commit = changed and not(failed)
    val undo = k == "undo" and focus and cursor > 0
    val redo = k == "redo" and focus and cursor < pairs.length()
    val rawPairs = if (commit and limit > 0) pairs.slice(0, cursor).append({ before: doc, after: candidate }) else pairs
    val rawCursor = if (commit and limit > 0) cursor + 1 else if (undo) cursor - 1 else if (redo) cursor + 1 else cursor
    val newLimit = if (k == "limit" and valid and bound >= 0 and bound <= 1000) bound else limit
    val first = if (rawCursor > newLimit) rawCursor - newLimit else 0
    val end = if (first + newLimit < rawPairs.length()) first + newLimit else rawPairs.length()
    val newPairs = if (commit and limit == 0) List() else rawPairs.slice(first, end)
    val newCursor = if (commit and limit == 0) 0 else rawCursor - first
    val newDoc = if (commit) candidate else if (undo) pairs.nth(cursor - 1).before else if (redo) pairs.nth(cursor).after else doc
    val newGesture = if (down and node != 0) { active: true, node: node, down: { x: worldX, y: worldY }, logicalDown: p, origin: if (node == 1) doc.a else doc.b }
      else if (finish or k == "blur" or (focus and (k == "undo" or k == "redo"))) idle else gesture
    val newVisible = if (moving) moved(doc, gesture, x, y, camera.ticks) else if (newGesture.active and not(down)) visible else newDoc
    val ticks = if (z < 10) 10 else if (z > 800) 800 else z
    val ax = inverse(camera.ticks, camera.x, x)
    val ay = inverse(camera.ticks, camera.y, y)
    val zooming = k == "zoom" and focus and valid and z >= 0 and z <= 400000 and not(gesture.active)
    val sel = if (down) (if (node != 0) node else if (valid and edge) 3 else 0) else selection
    all {
      input' = { kind: k, x: x, y: y, valid: valid, zoom: z, limit: bound, deny: deny, edge: edge },
      previous' = doc, previousPairs' = pairs, previousCursor' = cursor, previousCapacity' = capacity,
      doc' = newDoc, visible' = newVisible, pairs' = newPairs, cursor' = newCursor, limit' = newLimit,
      capacity' = if (reserve and not(deny)) (if (2 * capacity > limit) limit else if (capacity == 0) 1 else 2 * capacity) else capacity,
      focus' = if (k == "blur") false else if (k == "focus") true else focus,
      selection' = sel, gesture' = newGesture,
      camera' = if (zooming) { ticks: ticks, x: sub({ n: 100 * x, d: ticks }, ax), y: sub({ n: 100 * y, d: ticks }, ay) } else camera,
      anchorX' = ax, anchorY' = ay, port' = outA(newVisible), portB' = outB(newVisible),
      attempts' = if (reserve) 1 else 0,
      status' = if (failed) "out_of_memory" else if (finish and not(valid)) "invalid" else if (commit or undo or redo) "applied" else if (down and node != 0) "grabbed" else "unchanged",
      redraw' = (moving or commit or undo or redo or zooming or (down and sel != selection) or ((k == "blur" or (focus and (k == "undo" or k == "redo"))) and not(docEq(visible, doc))) or (finish and not(docEq(visible, newDoc))))
    }
  }
  action applyEvent(k: str, x: int, y: int, valid: bool, z: int, bound: int, deny: bool): bool =
    applyEventEdge(k, x, y, valid, z, bound, deny, false)

  pure def away(f: Fraction, edge: Fraction): bool = {
    val delta = (f.n * edge.d - edge.n * f.d) * 1000000
    delta > f.d * edge.d or delta < -f.d * edge.d
  }
  action step = {
    nondet k = Set("down", "move", "up", "undo", "redo", "blur", "focus", "zoom", "limit").oneOf()
    nondet x = Set(90, 130, 150, 370, 410, 450).oneOf()
    nondet y = Set(110, 140, 150, 170).oneOf()
    nondet valid = Set(true, false).oneOf()
    nondet deny = Set(true, false).oneOf()
    nondet bound = Set(0, 1, 2, 3, 1000).oneOf()
    nondet z = Set(10, 100, 120, 130, 137, 200, 800).oneOf()
    val wx = inverse(camera.ticks, camera.x, x)
    val wy = inverse(camera.ticks, camera.y, y)
    all {
      not(k == "down" and valid and focus and not(gesture.active)) or
        (away(wx, visible.a.x) and away(wx, add(visible.a.x, frac(100, 1))) and away(wy, visible.a.y) and away(wy, add(visible.a.y, frac(60, 1))) and
         away(wx, visible.b.x) and away(wx, add(visible.b.x, frac(100, 1))) and away(wy, visible.b.y) and away(wy, add(visible.b.y, frac(60, 1)))),
      applyEvent(k, x, y, valid, z, bound, deny)
    }
  }
  val safe = cursor >= 0 and cursor <= pairs.length() and pairs.length() <= limit and pairs.length() <= capacity and
    pointEq(port, outA(visible)) and pointEq(portB, outB(visible)) and (gesture.active or docEq(visible, doc)) and
    (cursor == 0 or docEq(pairs.nth(cursor - 1).after, doc)) and
    (cursor == pairs.length() or docEq(pairs.nth(cursor).before, doc)) and
    (status != "out_of_memory" or (docEq(doc, previous) and pairs == previousPairs and cursor == previousCursor and capacity == previousCapacity)) and
    (selection != 3 or not(gesture.active)) and
    (input.kind != "down" or status == "grabbed" or (docEq(doc, previous) and pairs == previousPairs and cursor == previousCursor and capacity == previousCapacity)) and
    camera.ticks >= 10 and camera.ticks <= 800 and
    (input.kind != "zoom" or not(focus) or not(input.valid) or input.zoom < 0 or input.zoom > 400000 or gesture.active or
      (inverse(camera.ticks, camera.x, input.x).n * anchorX.d == anchorX.n * inverse(camera.ticks, camera.x, input.x).d and
       inverse(camera.ticks, camera.y, input.y).n * anchorY.d == anchorY.n * inverse(camera.ticks, camera.y, input.y).d))
  run invalidDownClearsSelectionTest = init
    .then(applyEvent("down", 370, 110, true, 100, 1000, false))
    .then(applyEvent("up", 370, 110, true, 100, 1000, false))
    .expect(selection == 2 and not(gesture.active))
    .then(applyEvent("down", 370, 110, false, 100, 1000, false))
    .expect(safe and selection == 0 and redraw and not(gesture.active))
  run nonDyadicReturnTest = init
    .then(applyEvent("zoom", 90, 120, true, 120, 1000, false))
    .then(applyEvent("down", 90, 120, true, 100, 1000, false))
    .then(applyEvent("move", 126, 156, true, 100, 1000, false))
    .expect(safe and pointEq(visible.a, worldPoint(110, 130)) and docEq(doc, initialDoc))
    .then(applyEvent("move", 90, 120, true, 100, 1000, false))
    .then(applyEvent("up", 90, 120, true, 100, 1000, false))
    .expect(safe and docEq(doc, initialDoc) and docEq(visible, doc) and pairs.length() == 0 and cursor == 0 and status == "unchanged" and selection == 1 and not(gesture.active))
    .then(applyEvent("down", 90, 120, true, 100, 1000, false))
    .then(applyEvent("up", 90, 120, true, 100, 1000, false))
    .expect(safe and docEq(doc, initialDoc) and pairs.length() == 0 and status == "unchanged" and selection == 1 and not(gesture.active))
    .then(applyEvent("down", 90, 120, true, 100, 1000, false))
    .then(applyEvent("up", 306, 300, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, worldPoint(260, 250)) and cursor == 1 and status == "applied" and selection == 1 and not(gesture.active))
  run fractionalDragTest = init
    .then(applyEvent("zoom", 90, 120, true, 120, 1000, false))
    .then(applyEvent("down", 91, 121, true, 100, 1000, false))
    .expect(safe and gesture.active and pointEq(gesture.down, { x: frac(2180, 24), y: frac(2900, 24) }) and pointEq(gesture.origin, worldPoint(80, 100)))
    .then(applyEvent("move", 92, 122, true, 100, 1000, false))
    .expect(safe and pointEq(visible.a, { x: frac(1940, 24), y: frac(2420, 24) }) and docEq(doc, initialDoc) and pointEq(port, { x: frac(4340, 24), y: frac(3140, 24) }) and pointEq(portB, outB(initialDoc)))
    .then(applyEvent("up", 92, 122, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, { x: frac(1940, 24), y: frac(2420, 24) }) and docEq(visible, doc) and cursor == 1 and pairs.length() == 1 and pointEq(port, outA(doc)) and pointEq(portB, outB(doc)))
    .then(applyEvent("undo", 0, 0, true, 100, 1000, false))
    .expect(safe and docEq(doc, initialDoc) and cursor == 0 and pointEq(port, outA(doc)) and pointEq(portB, outB(doc)))
    .then(applyEvent("redo", 0, 0, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, { x: frac(1940, 24), y: frac(2420, 24) }) and cursor == 1 and pointEq(port, outA(doc)) and pointEq(portB, outB(doc)))
  run arbitraryZoomDragTest = init
    .then(applyEvent("zoom", 90, 110, true, 130, 1000, false))
    .then(applyEvent("down", 90, 110, true, 100, 1000, false))
    .then(applyEvent("move", 91, 111, true, 100, 1000, false))
    .expect(safe and pointEq(visible.a, { x: frac(1050, 13), y: frac(1310, 13) }) and pointEq(port, { x: frac(2350, 13), y: frac(1700, 13) }) and pointEq(portB, worldPoint(360, 130)))
    .then(applyEvent("up", 91, 111, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, { x: frac(1050, 13), y: frac(1310, 13) }) and cursor == 1 and pointEq(port, outA(doc)) and pointEq(portB, outB(doc)))
    .then(applyEvent("undo", 0, 0, true, 100, 1000, false))
    .expect(safe and docEq(doc, initialDoc) and cursor == 0 and pointEq(port, outA(doc)) and pointEq(portB, outB(doc)))
    .then(applyEvent("redo", 0, 0, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, { x: frac(1050, 13), y: frac(1310, 13) }) and cursor == 1 and pointEq(port, outA(doc)) and pointEq(portB, outB(doc)))
  run movementTest = init
    .then(applyEvent("down", 90, 110, true, 100, 1000, false))
    .then(applyEvent("move", 130, 140, true, 100, 1000, false))
    .expect(safe and pointEq(visible.a, worldPoint(120, 130)) and pointEq(port, worldPoint(220, 160)) and pointEq(portB, worldPoint(360, 130)))
    .then(applyEvent("up", 150, 150, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, worldPoint(140, 140)) and cursor == 1)
  run emptyTravelCancelsTest = init
    .then(applyEvent("down", 90, 110, true, 100, 1000, false))
    .then(applyEvent("move", 130, 140, true, 100, 1000, false))
    .then(applyEvent("undo", 0, 0, true, 100, 1000, false))
    .expect(safe and not(gesture.active) and docEq(visible, doc) and redraw)
    .then(applyEvent("down", 370, 110, true, 100, 1000, false))
    .then(applyEvent("move", 410, 150, true, 100, 1000, false))
    .then(applyEvent("redo", 0, 0, true, 100, 1000, false))
    .expect(safe and not(gesture.active) and docEq(visible, doc) and redraw)
  run cancellationRedoTest = init
    .then(applyEvent("down", 90, 110, true, 100, 1000, false))
    .then(applyEvent("up", 130, 140, true, 100, 1000, false))
    .then(applyEvent("undo", 0, 0, true, 100, 1000, false))
    .then(applyEvent("down", 370, 110, true, 100, 1000, false))
    .then(applyEvent("move", 410, 150, true, 100, 1000, false))
    .then(applyEvent("blur", 0, 0, true, 100, 1000, false))
    .expect(safe and docEq(visible, doc) and not(gesture.active))
    .then(applyEvent("up", 410, 150, true, 100, 1000, false))
    .then(applyEvent("focus", 0, 0, true, 100, 1000, false))
    .then(applyEvent("redo", 0, 0, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, worldPoint(120, 130)) and cursor == 1)
  run allocationRetryTest = init
    .then(applyEvent("limit", 0, 0, true, 100, 3, false))
    .then(applyEvent("down", 90, 110, true, 100, 3, false))
    .then(applyEvent("up", 130, 140, true, 100, 3, false))
    .then(applyEvent("zoom", 100, 100, true, 200, 3, false))
    .then(applyEvent("down", 640, 120, true, 100, 3, false))
    .then(applyEvent("move", 700, 180, true, 100, 3, false))
    .then(applyEvent("up", 700, 180, true, 100, 3, true))
    .expect(safe and status == "out_of_memory" and attempts == 1 and redraw and pointEq(doc.b, initialDoc.b) and docEq(visible, doc) and camera.ticks == 200 and camera.x.n != 0 and camera.y.n != 0)
    .then(applyEvent("down", 640, 120, true, 100, 3, false))
    .then(applyEvent("up", 700, 180, true, 100, 3, false))
    .expect(safe and capacity == 2 and attempts == 1 and pointEq(doc.b, worldPoint(390, 130)))
    .then(applyEvent("undo", 0, 0, true, 100, 3, false))
    .expect(safe and pointEq(doc.b, initialDoc.b) and cursor == 1)
  run zeroLimitTest = initLimit(0)
    .then(applyEvent("down", 90, 110, true, 100, 0, true))
    .then(applyEvent("up", 130, 140, true, 100, 0, true))
    .then(applyEvent("undo", 0, 0, true, 100, 0, true))
    .then(applyEvent("redo", 0, 0, true, 100, 0, true))
    .expect(safe and pairs.length() == 0 and attempts == 0 and pointEq(doc.a, worldPoint(120, 130)))
  run fourthCommitEvictionExhaustionTest = initLimit(3)
    .then(applyEvent("down", 90, 110, true, 100, 3, false))
    .then(applyEvent("up", 100, 110, true, 100, 3, false))
    .expect(safe and capacity == 1 and attempts == 1 and pointEq(port, worldPoint(190, 130)) and pointEq(portB, worldPoint(360, 130)) and camera.ticks == 100 and camera.x == zero and camera.y == zero)
    .then(applyEvent("down", 100, 110, true, 100, 3, false))
    .then(applyEvent("up", 110, 110, true, 100, 3, false))
    .expect(safe and capacity == 2 and attempts == 1 and pointEq(port, worldPoint(200, 130)) and pointEq(portB, worldPoint(360, 130)) and camera.ticks == 100 and camera.x == zero and camera.y == zero)
    .then(applyEvent("down", 110, 110, true, 100, 3, false))
    .then(applyEvent("up", 120, 110, true, 100, 3, false))
    .expect(safe and capacity == 3 and attempts == 1 and pointEq(port, worldPoint(210, 130)) and pointEq(portB, worldPoint(360, 130)) and camera.ticks == 100 and camera.x == zero and camera.y == zero)
    .then(applyEvent("down", 120, 110, true, 100, 3, true))
    .then(applyEvent("up", 130, 110, true, 100, 3, true))
    .expect(safe and capacity == 3 and attempts == 0 and cursor == 3 and fractionEq(doc.a.x, frac(120, 1)) and pointEq(port, worldPoint(220, 130)) and pointEq(portB, worldPoint(360, 130)) and camera.ticks == 100 and camera.x == zero and camera.y == zero)
    .then(applyEvent("undo", 0, 0, true, 100, 3, true))
    .then(applyEvent("undo", 0, 0, true, 100, 3, true))
    .then(applyEvent("undo", 0, 0, true, 100, 3, true))
    .then(applyEvent("undo", 0, 0, true, 100, 3, true))
    .expect(safe and cursor == 0 and fractionEq(doc.a.x, frac(90, 1)) and status == "unchanged" and attempts == 0 and pointEq(port, worldPoint(190, 130)) and pointEq(portB, worldPoint(360, 130)) and camera.ticks == 100 and camera.x == zero and camera.y == zero)
  run resizeHistoryTest = init
    .then(applyEvent("limit", 0, 0, true, 100, 3, false))
    .then(applyEvent("down", 90, 110, true, 100, 3, false))
    .then(applyEvent("up", 100, 110, true, 100, 3, false))
    .then(applyEvent("down", 100, 110, true, 100, 3, false))
    .then(applyEvent("up", 110, 110, true, 100, 3, false))
    .then(applyEvent("down", 110, 110, true, 100, 3, false))
    .then(applyEvent("up", 120, 110, true, 100, 3, false))
    .then(applyEvent("limit", 0, 0, true, 100, 2, true))
    .expect(safe and limit == 2 and capacity == 3 and cursor == 2 and pairs.length() == 2 and attempts == 0 and pointEq(port, worldPoint(210, 130)) and pointEq(portB, worldPoint(360, 130)) and camera.ticks == 100 and camera.x == zero and camera.y == zero)
    .then(applyEvent("down", 120, 110, true, 100, 2, true))
    .then(applyEvent("up", 130, 110, true, 100, 2, true))
    .expect(safe and cursor == 2 and pairs.length() == 2 and attempts == 0 and pointEq(port, worldPoint(220, 130)) and pointEq(portB, worldPoint(360, 130)) and camera.ticks == 100 and camera.x == zero and camera.y == zero)
    .then(applyEvent("undo", 0, 0, true, 100, 2, true))
    .then(applyEvent("undo", 0, 0, true, 100, 2, true))
    .then(applyEvent("undo", 0, 0, true, 100, 2, true))
    .expect(safe and cursor == 0 and status == "unchanged" and attempts == 0 and pointEq(port, worldPoint(200, 130)) and pointEq(portB, worldPoint(360, 130)) and camera.ticks == 100 and camera.x == zero and camera.y == zero)
  run invalidLimitHistoryTest = initLimit(3)
    .then(applyEvent("down", 90, 110, true, 100, 3, false))
    .then(applyEvent("up", 100, 110, true, 100, 3, false))
    .then(applyEvent("down", 100, 110, true, 100, 3, false))
    .then(applyEvent("up", 110, 110, true, 100, 3, false))
    .then(applyEvent("undo", 0, 0, true, 100, 3, false))
    .then(applyEvent("limit", 0, 0, true, 100, -1, true))
    .expect(safe and limit == 3 and capacity == previousCapacity and cursor == previousCursor and pairs == previousPairs and docEq(doc, previous) and docEq(visible, doc) and focus and selection == 1 and gesture == idle and camera == { ticks: 100, x: zero, y: zero } and pointEq(port, outA(doc)) and pointEq(portB, outB(doc)) and status == "unchanged" and not(redraw) and attempts == 0)
    .then(applyEvent("limit", 0, 0, true, 100, 1001, true))
    .expect(safe and limit == 3 and capacity == previousCapacity and cursor == previousCursor and pairs == previousPairs and docEq(doc, previous) and docEq(visible, doc) and focus and selection == 1 and gesture == idle and camera == { ticks: 100, x: zero, y: zero } and pointEq(port, outA(doc)) and pointEq(portB, outB(doc)) and status == "unchanged" and not(redraw) and attempts == 0)
  run resizeMixedHistoryTest = initLimit(3)
    .then(applyEvent("down", 90, 110, true, 100, 3, false))
    .then(applyEvent("up", 100, 110, true, 100, 3, false))
    .then(applyEvent("down", 100, 110, true, 100, 3, false))
    .then(applyEvent("up", 110, 110, true, 100, 3, false))
    .then(applyEvent("down", 110, 110, true, 100, 3, false))
    .then(applyEvent("up", 120, 110, true, 100, 3, false))
    .then(applyEvent("undo", 0, 0, true, 100, 3, false))
    .then(applyEvent("undo", 0, 0, true, 100, 3, false))
    .then(applyEvent("limit", 0, 0, true, 100, 2, true))
    .expect(safe and limit == 2 and capacity == 3 and cursor == 1 and pairs.length() == 2 and attempts == 0 and fractionEq(doc.a.x, frac(90, 1)))
    .then(applyEvent("redo", 0, 0, true, 100, 2, true))
    .then(applyEvent("redo", 0, 0, true, 100, 2, true))
    .expect(safe and cursor == 2 and status == "unchanged" and fractionEq(doc.a.x, frac(100, 1)) and pointEq(doc.b, initialDoc.b))
  run initThreeRetainedStorageTest = initLimit(3)
    .expect(safe and limit == 3 and capacity == 0)
    .then(applyEvent("down", 90, 110, true, 100, 3, false))
    .then(applyEvent("up", 100, 110, true, 100, 3, false))
    .then(applyEvent("limit", 0, 0, true, 100, 0, true))
    .expect(safe and capacity == 1 and pairs.length() == 0)
    .then(applyEvent("limit", 0, 0, true, 100, 3, true))
    .then(applyEvent("down", 100, 110, true, 100, 3, true))
    .then(applyEvent("up", 110, 110, true, 100, 3, true))
    .expect(safe and capacity == 1 and attempts == 0 and cursor == 1 and fractionEq(doc.a.x, frac(100, 1)))
  run branchBInvalidationTest = initLimit(3)
    .then(applyEvent("down", 90, 110, true, 100, 3, false))
    .then(applyEvent("up", 100, 110, true, 100, 3, false))
    .then(applyEvent("undo", 0, 0, true, 100, 3, false))
    .then(applyEvent("down", 370, 110, true, 100, 3, true))
    .then(applyEvent("up", 410, 110, true, 100, 3, true))
    .expect(safe and cursor == 1 and pairs.length() == 1 and fractionEq(doc.b.x, frac(400, 1)) and attempts == 0)
    .then(applyEvent("redo", 0, 0, true, 100, 3, true))
    .expect(safe and status == "unchanged" and pointEq(doc.a, initialDoc.a) and fractionEq(doc.b.x, frac(400, 1)))
  run invalidReleaseRedoTest = initLimit(1000)
    .then(applyEvent("down", 90, 110, true, 100, 1000, false))
    .then(applyEvent("up", 130, 110, true, 100, 1000, false))
    .then(applyEvent("undo", 0, 0, true, 100, 1000, false))
    .then(applyEvent("down", 370, 110, true, 100, 1000, false))
    .then(applyEvent("move", 410, 110, true, 100, 1000, false))
    .then(applyEvent("up", 410, 110, false, 100, 1000, false))
    .expect(safe and status == "invalid" and redraw and cursor == 0 and pairs.length() == 1)
    .then(applyEvent("up", 410, 110, true, 100, 1000, false))
    .expect(safe and status == "unchanged" and cursor == 0 and pairs.length() == 1)
    .then(applyEvent("down", 370, 110, true, 100, 1000, false))
    .then(applyEvent("up", 370, 110, false, 100, 1000, false))
    .expect(safe and status == "invalid" and not(redraw) and cursor == 0 and pairs.length() == 1)
    .then(applyEvent("redo", 0, 0, true, 100, 1000, false))
    .expect(safe and cursor == 1 and fractionEq(doc.a.x, frac(120, 1)))
  run wideCameraHalfTest = init
    .then(applyEvent("zoom", -1, 0, true, 200, 1000, false))
    .expect(safe and camera.x.n * 2 == camera.x.d)
  run zoomClampTest = init
    .then(applyEvent("zoom", -26, 58, true, 200, 1000, false))
    .then(applyEvent("zoom", 74, 126, true, 1200, 1000, false))
    .expect(safe and camera.ticks == 800 and camera.x.n * 4 == -59 * camera.x.d and camera.y.n * 4 == -305 * camera.y.d)
    .then(applyEvent("zoom", 74, 126, true, 1, 1000, false))
    .expect(safe and camera.ticks == 10 and camera.x.n == 716 * camera.x.d and camera.y.n == 1168 * camera.y.d)
    .then(applyEvent("focus", 74, 126, true, 100, 1000, false))
    .expect(safe and anchorX.n == 24 * anchorX.d and anchorY.n == 92 * anchorY.d)
  run transformedMissTest = init
    .then(applyEvent("zoom", 90, 140, true, 10, 1000, false))
    .then(applyEvent("down", 450, 110, true, 100, 1000, false))
    .expect(safe and selection == 0 and not(gesture.active) and status == "unchanged")
  run zoomGrabRegressionTest = init
    .then(applyEvent("zoom", 130, 150, true, 200, 1000, false))
    .then(applyEvent("down", 150, 150, true, 100, 1000, false))
    .expect(safe and selection == 1 and gesture.active and pointEq(gesture.down, worldPoint(140, 150)) and gesture.logicalDown == { x: 150, y: 150 })
    .then(applyEvent("move", 151, 153, true, 100, 1000, false))
    .expect(safe and pointEq(visible.a, { x: frac(80 * 2 + 1, 2), y: frac(101 * 2 + 1, 2) }) and docEq(doc, initialDoc))
    .then(applyEvent("up", 151, 153, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, { x: frac(80 * 2 + 1, 2), y: frac(101 * 2 + 1, 2) }) and cursor == 1)
    .then(applyEvent("undo", 0, 0, true, 100, 1000, false))
    .expect(safe and docEq(doc, initialDoc) and cursor == 0)
    .then(applyEvent("redo", 0, 0, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, { x: frac(80 * 2 + 1, 2), y: frac(101 * 2 + 1, 2) }) and cursor == 1)
    .then(applyEvent("zoom", 130, 150, true, 800, 1000, false))
    .then(applyEvent("down", 131, 151, true, 100, 1000, false))
    .expect(safe and gesture.active and pointEq(gesture.down, { x: frac(130 * 8 + 1, 8), y: frac(150 * 8 + 1, 8) }) and gesture.logicalDown == { x: 131, y: 151 })
    .then(applyEvent("move", 132, 154, true, 100, 1000, false))
    .expect(safe and pointEq(visible.a, { x: frac(80 * 8 + 5, 8), y: frac(101 * 8 + 7, 8) }) and pointEq(doc.a, { x: frac(80 * 2 + 1, 2), y: frac(101 * 2 + 1, 2) }))
    .then(applyEvent("up", 132, 154, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, { x: frac(80 * 8 + 5, 8), y: frac(101 * 8 + 7, 8) }) and cursor == 2)
  run transformedGestureTest = init
    .then(applyEvent("zoom", 0, 0, true, 200, 1000, false))
    .then(applyEvent("down", 200, 220, true, 100, 1000, false))
    .expect(safe and gesture.active and gesture.node == 1 and fractionEq(gesture.down.x, frac(100, 1)) and fractionEq(gesture.down.y, frac(110, 1)) and gesture.logicalDown.x == 200 and gesture.logicalDown.y == 220)
    .then(applyEvent("move", 280, 280, true, 100, 1000, false))
    .expect(safe and pointEq(visible.a, worldPoint(120, 130)) and docEq(doc, initialDoc))
    .then(applyEvent("up", 320, 300, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, worldPoint(140, 140)) and cursor == 1)
    .then(applyEvent("undo", 0, 0, true, 100, 1000, false))
    .expect(safe and docEq(doc, initialDoc) and cursor == 0)
    .then(applyEvent("redo", 0, 0, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, worldPoint(140, 140)) and cursor == 1)
  run invalidReleaseTest = init
    .then(applyEvent("down", 90, 110, true, 100, 1000, false))
    .then(applyEvent("move", 130, 140, true, 100, 1000, false))
    .then(applyEvent("up", 130, 140, false, 100, 1000, false))
    .expect(safe and docEq(doc, initialDoc) and docEq(visible, doc) and not(gesture.active) and status == "invalid")
  run halfOpenOverlapTest = init
    .then(applyEvent("down", 180, 110, true, 100, 1000, false))
    .expect(safe and selection == 0 and not(gesture.active))
    .then(applyEvent("down", 80, 100, true, 100, 1000, false))
    .expect(safe and selection == 1 and gesture.active)
    .then(applyEvent("up", 360, 100, true, 100, 1000, false))
    .expect(safe and pointEq(doc.a, doc.b) and not(gesture.active))
    .then(applyEvent("down", 360, 100, true, 100, 1000, false))
    .expect(safe and selection == 2 and gesture.active)
    .then(applyEvent("up", 360, 100, true, 100, 1000, false))
    .expect(safe and not(gesture.active) and cursor == 1)
    .then(applyEvent("down", 460, 100, true, 100, 1000, false))
    .expect(safe and selection == 0 and not(gesture.active))
    .then(applyEvent("up", 500, 500, true, 100, 1000, false))
    .expect(safe and selection == 0 and cursor == 1)

  run edgeSelectionContractTest = init
    .then(applyEventEdge("down", 270, 130, true, 100, 1000, false, true))
    .expect(safe and selection == 3 and not(gesture.active) and redraw and docEq(doc, initialDoc) and pairs.length() == 0)
    .then(applyEvent("move", 300, 150, true, 100, 1000, false))
    .then(applyEvent("up", 300, 150, true, 100, 1000, false))
    .expect(safe and selection == 3 and docEq(doc, initialDoc) and cursor == 0)
    .then(applyEventEdge("down", 370, 110, true, 100, 1000, false, true))
    .expect(safe and selection == 2 and gesture.active)
    .then(applyEvent("move", 410, 150, true, 100, 1000, false))
    .then(applyEvent("blur", 0, 0, true, 100, 1000, false))
    .then(applyEvent("focus", 0, 0, true, 100, 1000, false))
    .then(applyEvent("up", 410, 150, true, 100, 1000, false))
    .expect(safe and selection == 2 and not(gesture.active) and docEq(doc, initialDoc) and cursor == 0)
    .then(applyEventEdge("down", 270, 130, true, 100, 1000, false, true))
    .then(applyEvent("down", 500, 500, true, 100, 1000, false))
    .expect(safe and selection == 0 and redraw and not(gesture.active) and pairs.length() == 0)
    .then(applyEventEdge("down", 270, 130, false, 100, 1000, false, true))
    .expect(safe and selection == 0 and not(gesture.active))

}
