module Diagram {
  type Fraction = { n: int, d: int }
  type Camera = { ticks: int, offset: Fraction }
  type Scene = { timeline: List[int], cursor: int, capacity: int, visible: int, active: bool }
  var op: str
  var arg: int
  var denied: bool
  var limit: int
  var scene: Scene
  var previous: Scene
  var camera: Camera
  var oldAnchor: Fraction
  var port: int
  var status: str

  pure def sub(a: Fraction, b: Fraction): Fraction =
    { n: a.n * b.d - b.n * a.d, d: a.d * b.d }
  pure def inverse(c: Camera, s: int): Fraction =
    sub({ n: 100 * s, d: c.ticks }, c.offset)

  pure val initial = { timeline: List(80), cursor: 0, capacity: 0, visible: 80, active: false }

  action init = all {
    limit' = 1000, op' = "init", arg' = 0, denied' = false,
    scene' = initial, previous' = initial,
    camera' = { ticks: 100, offset: { n: 0, d: 1 } },
    oldAnchor' = { n: 0, d: 1 }, port' = 180, status' = "unchanged"
  }

  action applyEvent(k: str, a: int, deny: bool): bool = {
    val committed = scene.timeline.nth(scene.cursor)
    val atEnd = scene.cursor + 1 == scene.timeline.length()
    val changed = scene.active and k == "up" and a != committed
    val needsGrowth = scene.cursor < limit and scene.cursor + 1 > scene.capacity
    val failed = changed and needsGrowth and deny
    val target = if (scene.capacity == 0) 1 else 2 * scene.capacity
    val capacity = if (changed and needsGrowth and not(deny))
      (if (target > limit) limit else target) else scene.capacity
    val commit = changed and not(failed)
    val undo = k == "undo" and scene.cursor > 0
    val redo = k == "redo" and not(atEnd)
    val rawCursor = scene.cursor + (if (commit or redo) 1 else if (undo) -1 else 0)
    val rawTimeline = if (commit)
      scene.timeline.slice(0, scene.cursor + 1).append(a) else scene.timeline
    val bound = if (k == "limit") a else limit
    val first = if (rawCursor > bound) rawCursor - bound else 0
    val end = if (first + bound + 1 < length(rawTimeline)) first + bound + 1 else length(rawTimeline)
    val timeline = rawTimeline.slice(first,end)
    val cursor = rawCursor - first
    val active = k == "down" or (scene.active and (k == "move" or k == "zoom" or k == "limit"))
    val visible = if (scene.active and k == "move") a else
      if (active) scene.visible else timeline.nth(cursor)
    val ticks = if (a < 10) 10 else if (a > 800) 800 else a
    val anchor = inverse(camera, 74)
    val zoom = k == "zoom" and not(scene.active) and ticks != camera.ticks
    all {
      limit' = bound, op' = k, arg' = a, denied' = deny,
      previous' = scene,
      scene' = { timeline: timeline, cursor: cursor, capacity: capacity, visible: visible, active: active },
      port' = visible + 100, oldAnchor' = anchor,
      camera' = if (zoom)
        { ticks: ticks, offset: sub({ n: 7400, d: ticks }, anchor) } else camera,
      status' = if (failed) "out_of_memory"
        else if (scene.active and k == "invalid_up") "invalid"
        else if (commit or undo or redo or zoom) "applied" else "unchanged"
    }
  }

  action step = {
    nondet k = Set("limit", "down", "move", "blur", "up", "invalid_up", "undo", "redo", "zoom").oneOf()
    nondet a = Set(1, 80, 120, 160, 1200).oneOf()
    nondet deny = Set(true, false).oneOf()
    nondet bound = Set(0,1,2,3,5,1000).oneOf()
    all { not(scene.active and k == "down"), applyEvent(k, if (k == "limit") bound else a, deny) }
  }

  val safe = {
    val anchor = inverse(camera, 74)
    scene.cursor >= 0 and scene.cursor < scene.timeline.length() and
      scene.timeline.length() - 1 <= limit and scene.timeline.length() - 1 <= scene.capacity and
      port == scene.visible + 100 and
      (scene.active or scene.visible == scene.timeline.nth(scene.cursor)) and
      camera.ticks >= 10 and camera.ticks <= 800 and
      (op != "zoom" or anchor.n * oldAnchor.d == oldAnchor.n * anchor.d) and
      ((status != "out_of_memory" and status != "invalid") or
        (not(scene.active) and scene.timeline == previous.timeline and
         scene.cursor == previous.cursor and scene.capacity == previous.capacity))
  }
  run releaseFailureTest = init
    .then(applyEvent("down", 80, false))
    .then(applyEvent("move", 120, false))
    .then(applyEvent("up", 120, true))
    .expect(status == "out_of_memory" and scene == initial)
    .then(applyEvent("down", 80, false))
    .then(applyEvent("up", 120, false))
    .expect(scene.timeline == List(80, 120) and scene.cursor == 1)
    .then(applyEvent("undo", 0, true))
    .expect(scene.cursor == 0 and scene.visible == 80)
    .then(applyEvent("down", 80, false))
    .then(applyEvent("move", 160, false))
    .then(applyEvent("invalid_up", 0, true))
    .expect(status == "invalid" and not(scene.active) and scene.visible == 80 and
      scene.timeline == List(80, 120) and scene.cursor == 0)
    .then(applyEvent("up", 160, true))
    .then(applyEvent("redo", 0, true))
    .expect(scene.cursor == 1 and scene.visible == 120)
    .then(applyEvent("undo", 0, true))
    .then(applyEvent("down", 80, false))
    .then(applyEvent("up", 160, true))
    .expect(scene.timeline == List(80, 160) and scene.cursor == 1)

  run retainedCapacityTest = init
    .then(applyEvent("down", 80, false))
    .then(applyEvent("up", 120, false))
    .then(applyEvent("down", 120, false))
    .then(applyEvent("up", 160, false))
    .expect(scene.timeline == List(80, 120, 160) and scene.capacity == 2)
    .then(applyEvent("undo", 0, true))
    .then(applyEvent("undo", 0, true))
    .then(applyEvent("down", 80, true))
    .then(applyEvent("up", 100, true))
    .expect(status == "applied" and scene.timeline == List(80, 100) and
      scene.cursor == 1 and scene.capacity == 2)
    .then(applyEvent("down", 100, true))
    .then(applyEvent("up", 140, true))
    .expect(status == "applied" and scene.timeline == List(80, 100, 140) and
      scene.cursor == 2 and scene.capacity == 2)
    .then(applyEvent("down", 140, true))
    .then(applyEvent("move", 180, true))
    .then(applyEvent("up", 180, true))
    .expect(status == "out_of_memory" and scene.timeline == List(80, 100, 140) and
      scene.cursor == 2 and scene.capacity == 2 and scene.visible == 140 and not(scene.active))
    .then(applyEvent("down", 140, false))
    .then(applyEvent("up", 180, false))
    .expect(status == "applied" and scene.timeline == List(80, 100, 140, 180) and
      scene.cursor == 3 and scene.capacity == 4)
    .then(applyEvent("undo", 0, true))
    .expect(scene.visible == 140 and scene.cursor == 2 and scene.capacity == 4)


  run resizeTest = init.then(applyEvent("limit", 2, false))
    .then(applyEvent("down", 0, false)).then(applyEvent("up", 100, false))
    .then(applyEvent("down", 0, false)).then(applyEvent("up", 120, false))
    .then(applyEvent("down", 0, true)).then(applyEvent("up", 140, true))
    .expect(scene.timeline == List(100,120,140))
    .then(applyEvent("undo", 0, true)).then(applyEvent("limit", 1, true))
    .then(applyEvent("redo", 0, true)).expect(scene.timeline == List(100,120) and scene.cursor == 1)
    .then(applyEvent("limit", 0, true)).then(applyEvent("down", 0, true))
    .then(applyEvent("up", 160, true)).expect(scene.timeline == List(160) and scene.cursor == 0)
}
