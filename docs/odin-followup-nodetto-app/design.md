# Native diagram slice | revised design

Design revision for the local macOS fixture on Odin dev-2026-12. The checkout contains the editor, viewport, adapter, host and a partial test gate. Reuse those paths. The current gate includes the shared geometry script and still has a failing acceptance placeholder. The current one-axis diagram model includes a limit, while the diagram Lean finish witness still describes uncapped append. The migration scope comes from docs/odin-migration.md. The legacy references are packages/core/src/camera.ts for the additive camera, packages/ir/src/types.ts for stable element identity, packages/ui-solid/src/interaction/pointer.ts for cancellation, and apps/desktop/src/history-shortcuts.ts for shortcut routing. The z-order design in design-docs/specs/design-z-order.md and impl-plans/{active,progress}/zorder-05-canvas.md agree on reverse paint order for hits. The progress note reports a successful typecheck retry and a JSX configuration issue on an earlier test run. Neither establishes native behavior.

## Invariant and minimal change

Use two stable IDs A and B, top-left origins (80,100) and (360,100), each 100 by 60. Paint a straight connector from A's right midpoint to B's left midpoint, then A then B, then selection. These fixed ports are a slice decision. Derive both ports from the same visible boxes used for hits and drawing on every transition. Never persist a second copy of connector geometry. Follow packages/ir/src/types.ts Element identity, packages/core/src/{rotation-picking,rotated-connectors}.test.ts geometry consistency and design-docs/specs/design-connector-routing-arranging.md scope. Defer rotation, obstacle routing and stroke hits until the parallel Gekko work is reviewed, pinned and exercised.

* Use `odin/editor` for the value-owned document, camera, selection, focus, gesture and history. Use `odin/gekko_adapter` for hooks, redraw and painting, and `odin/cmd/nodetto` for composition and `window.run`. Replay imports the same public editor transitions as the adapter. Reuse `odin/viewport` for both preview and release via `drag_origin`, and for camera changes via `zoom_to`. It translates Nodetto’s additive camera offset to Emaki’s world origin convention. Require the editor and replay to reach Emaki’s pure diagram helpers through that viewport package. Resolve Gekko through the tracked `vendor/gekko` link and recursive Emaki pin. Borrow Gekko frame and event data only during callbacks. Keep draw storage alive until safe reuse. Use Gekko GPU pass aliases and quad encoding. Check that editor and replay compiler closures exclude Gekko, host requires Gekko, and production excludes test packages and files. Reject direct production Metal, AppKit and webview imports.
* Complete the existing `tests/odin/{replay,smoke,proofs,model}` and `tests/odin/verify_diagram.sh` gate invoked by `mise.toml`. Keep editor unit tests in `odin/editor`. Preserve the legacy test task verbatim and keep the desktop entry point.

### Gesture and history

While focused and idle, primary down scans B then A with half-open boxes (inclusive left/top and exclusive right/bottom). Background down clears selection. A hit stores the ID, committed origin, logical down point and inverse-transformed grab point. Compute preview origin through `viewport.drag_origin` as committed origin plus (current logical point minus down point) divided by the gesture scale. Camera stays fixed throughout the gesture. A finite release uses its own coordinate even if it is outside the viewport or there was no last move. A stationary release or return to the original stored position creates no history entry. A nonfinite move or nonfinite transformed result leaves the last valid preview. An invalid release always clears the gesture and restores the committed view, returns `Invalid_Input`, and redraws if the preview was visible at a different position. Blur does the same cancellation, preserves selection and camera, and prevents any move or up from starting a new gesture. Refocus requires a fresh primary down.

Retain the editor-owned ring of before/after documents and Emaki’s `history_cursor`. Maintain 0 ≤ limit ≤ 1000, 0 ≤ cursor ≤ count ≤ min(limit, capacity), ordered joins between retained entries, and cursor alignment with the committed document whenever entries exist. The prefix is undo, the suffix is redo in next-to-redo order. Initialize count, cursor and capacity to zero. Keep `NODETTO_HISTORY_LIMIT` and the default of 1000 for missing or invalid input. Explicit valid limits override the environment. Pair every `editor.init` with `editor.destroy`.

For a valid changed release, use exactly these cases:

| Precondition | Commit and history effect |
| --- | --- |
| Limit is zero | Commit and return `Applied`. Count and cursor remain zero. Reuse existing storage as-is. There is no allocation attempt. |
| Cursor equals a positive limit | The cursor is at the end. Advance the ring start by one and write the new pair at the new logical tail, wrapping by allocated capacity. Count and cursor remain at the limit and capacity stays fixed. There is no allocation attempt. |
| Cursor below limit and below capacity | Write the pair into existing storage, truncate redo, and set count and cursor to the old cursor plus one. There is no allocation attempt. |
| Cursor below limit and equal to capacity | Reserve exactly `min(limit, max(1, 2 × capacity))` logical slots using checked count and byte arithmetic. Copy retained entries before publishing the new buffer. After reserve succeeds, append and truncate as above. Treat overflow as reserve failure. |

Logical capacity is the requested slot count regardless of allocator rounding. Invalid and unchanged releases leave history and capacity intact and make zero allocation attempts. Undo, redo and truncation retain capacity. The existing setter in `odin/editor/limit.odin` remains available. For a valid new limit `L`, retain `U = min(cursor, L)` recent undo pairs and `R = min(count - cursor, L - U)` nearest redo pairs. The logical slice starts at the old cursor minus U and contains U + R entries, with new cursor U. Resizing preserves the current document and allocated slots, attempts no allocation and cannot recover discarded entries after a later increase. Reject out-of-range limits with all state intact. Reuse `history.odin` and `limit.odin` as the production contract. Update the diagram witnesses and gate around those transitions.

Reserve failure returns `Out_Of_Memory`, clears the gesture, restores the committed view and preserves committed document, every history entry, cursor, capacity, selection and camera. Redraw iff the cancelled preview differs from committed. The failed release has ended the gesture. A fresh drag can retry it and commit exactly once. Destroy the buffer with the supplied allocator at editor teardown. Replay toggles denial on the editor's history allocator for the duration of each decoded action; traces and observation storage use a different allocator. The driver derives status and capacity from the transition and checks allocation-attempt deltas for the directed capacity cases.

Undo/redo first cancel any active preview, then restore one pair's before/after document and move the cursor by one without allocation. Empty commands return `No_Change` and redraw only if cancellation changed the view. A successful command returns `Applied` and redraws. Selection and camera survive undo/redo. Test both commands with an allocator that denies all allocations, both boundaries and cancellation while at a boundary. Test a changed release with a displaced preview at a nonempty tail with exhausted capacity and cursor below the limit under denial. Require one refused allocation, then a fresh successful retry with one allocation, one new entry and one undo back to the pre-failure committed document. Also commit twice, undo twice and replace the first edit under denial. The next changed tail release under continued denial must append with zero allocation attempts into the retained second slot. Require exact cursor, length and capacity after each branch. Test a new changed edit with redo present under denied allocation and verify it succeeds exactly once and removes redo. Test invalid releases with redo present, both with and without a displaced preview, followed by stale up and then redo. Route Cmd/Ctrl-Z, Cmd/Ctrl-Shift-Z or Cmd/Ctrl-Y per the desktop shortcut, consuming each accepted key-down once.

### Connector paint contract

The editor supplies the two current visible ports in world coordinates. In `odin/gekko_adapter`, project each port with the same camera snapshot and transform used for the node boxes. Rasterize the projected segment as a four-logical-point opaque stroke with hard edges and ends cut at the endpoint coordinates on the major axis. This is the first slice's visual policy. Gekko's pinned `gpu.Quad` is axis-aligned. Use a private strip generator in the adapter to form the stroke from quads. Keep the generator independent of window handles so package-local `#+test` tests in `odin/gekko_adapter` can exercise it with fixture metrics. The production draw hook supplies `frame.metrics` logical size and actual drawable pixel dimensions. Backing scale changes strip resolution and does not enter editor state or hit tests.

Replace the capped decoration loop in `odin/cmd/nodetto/main.odin` with the shared adapter paint path. The culling fix belongs in the adapter strip preparation next to the projection helpers in `odin/gekko_adapter/geometry.odin`. Extend the package-local geometry tests and carry the in-bounds overflow fixture into `tests/odin/smoke`. The culling change requires no editor transition, Lean or Quint model changes.

* Pick X as the major axis when `abs(dx) >= abs(dy)`, otherwise Y. Order the endpoints by increasing major coordinate. Coincident projected endpoints emit no stroke and succeed. Let `M` be the positive major delta, `m` the signed minor delta, and `slope = m/M`. The half-width along the minor axis is `2 * sqrt(1 + slope²)` logical points. This gives a perpendicular half-width of two points away from the ends before pixel sampling.
* Intersect the half-open major extent `[startMajor,endMajor)` with the content extent `[0,L)`. Empty intersections succeed with zero strips. For the drawable's actual major pixel count `N`, use Gekko's `gpu.edge_to_pixel` on the clipped endpoints to obtain `[first,pastLast)`. If `first == pastLast`, succeed with zero strips. For candidate index `i`, evaluate the original centerline at `u = ((i + 0.5)/N) * L` using `t = (u - startMajor)/M` and `center(i) = startMinor + t * m`.
* Before checking capacity, evaluate `center(first)` and `center(pastLast - 1)` with the same f64 formula and operation order used for strip emission. The centers are monotonic in `i` because the slope has fixed sign. The entire sampled stroke band lies between `min(center(first), center(pastLast - 1)) - halfWidth` and `max(center(first), center(pastLast - 1)) + halfWidth`. Validate the interpolation and these bounds as finite. If the band's upper bound is `<= 0` or its lower bound is `>=` the logical minor extent, succeed with zero strips. Equality is empty under half-open clipping. This check takes constant time, works for either major axis and either slope sign, and keeps a crossing segment when its two extreme strips are outside opposite edges.
* For a surviving band, reject `pastLast - first > 8192` before iterating. The limit counts the full major candidate range after whole-band culling. Per-strip clipping does not reduce that count. For each candidate in range, the pixel-wide strip spans logical cell edges `(i/N)*L` and `((i+1)/N)*L`. Intersect `[center(i) - halfWidth, center(i) + halfWidth)` with the content minor extent and skip empty intersections. Emit each surviving rectangle in X/Y order with the content clip. Each candidate index produces at most one quad, so major pixels are neither duplicated nor bridged by a bounding rectangle.
* Allocate fixed adapter-owned storage for 8192 connector strips, two fills, four selection-border quads and 128 overlay quads. Check total writes against capacity. Validate finite positive metrics, projected points, deltas, interpolation and emitted bounds before encoding. Numeric failure, capacity overflow after culling and Gekko encoder error are terminal for this slice. Before returning false from the shared draw hook, latch the first failure in adapter-owned storage. Distinguish invalid geometry or metrics, connector capacity (with the actual candidate count and limit), and encoder rejection (with the original Gekko error). A surviving band with 8,193 candidates fails before strip iteration or calling the encoder. Gekko abandons the frame, emits an uncommitted disposition for that candidate, records `.Draw_Rejected`, and stops the window. Never submit a partial scene, modify editor state or replace the stroke with a bounding rectangle. The quad encoder copies records into its own vertex batches during the call, so adapter storage can be reused after the callback returns.
* Append connector strips first, then A and B fills, then the selection border and finally the optional overlay. Submit the combined batch once through Gekko. No additional pass, vendor change, or stroke-hit dependency is needed.

The adapter acceptance tests in `odin/gekko_adapter` use Gekko's pixel-box conversion to check the positive centerline and negative off-line samples at 1x and 2x, including the directed drag diagonal and a steep diagonal with reversed endpoints. Check horizontal, vertical and coincident endpoints, a segment clipped at each axis, both endpoints outside with the segment crossing content, fully offscreen input and nonfinite projection. Verify clipped rectangles stay in content, have disjoint major pixel ranges and leave pixels outside the prescribed stroke at background. Verify failure leaves the editor revision and history intact and the shared hook returns false before publishing partial geometry. The Lean and Quint obligations below continue to cover the source ports and state transitions. The culling decision depends on drawable metrics and Gekko's pixel sampling, so adapter and native frame checks exercise it.

Use one 9,000 by 400 logical and pixel drawable at 1x for the matched capacity tests. In each row the start major coordinate is zero.

| End major coordinate | Both minor coordinates | Expected connector result |
| --- | --- | --- |
| 8193 | −10 | Success with zero strips and no latched failure. |
| 8193 | −2 or 402 | Success with zero strips at exact lower or upper edge contact. |
| 8193 | −1 or 401 | Capacity rejection with candidate count 8193. The stroke overlaps content even though its centerline lies outside. |
| 8193 | 100 | Capacity rejection with candidate count 8193 before strip iteration or encoding. |
| 8192 | 100 | Success with 8192 strips. |

Transpose the fixture and its metrics to exercise the Y-major branch. Add `(0, -10)` to `(8193, 410)` and its descending counterpart in the original drawable. Both extreme strips are outside opposite minor edges, so the band survives and capacity rejects the frame. The shared Gekko hook continues painting the scene for a culled connector. The native capacity failure case below uses the in-bounds 8,193 fixture.

Keep the paint result and its owning storage in `odin/gekko_adapter`. In `odin/cmd/nodetto`, run the window inside a procedure returning an exit status to `main`. After `window.run` returns, report both the adapter's original cause and the Gekko result and diagnostic. An adapter failure or unsuccessful Gekko result returns nonzero. Let Gekko drain and release its renderer before `window.run` returns. Release any adapter resources that borrow the renderer in the close hook while it is still valid. Destroy the editor and remaining host-owned resources in the owning scope before `main` calls `os.exit`. The draw reads editor state without mutating it. Check state immediately after the rejected draw, before close handling. A previously completed input transition remains committed.

Under `tests/odin/smoke`, add separate Gekko lifecycle cases for capacity overflow and encoder rejection, using the production draw callback and disposition path. Start from a committed, settled baseline and record its submission count. In the capacity case, supply an 8,193-candidate strip-preparation fixture on the next draw. If the display cannot provide that drawable width, a test-only wrapper may substitute sampling metrics for preparation alone, passing the genuine Gekko frame to the shared draw path. The real capacity check must produce the false draw result before encoding. Use a matched 8,192-candidate preparation test that emits all 8,192 strips for an in-bounds horizontal segment. The failure fixture leaves the renderer target and Gekko frame metadata untouched. In the encoder case, use an isolated test build to pass a nil pass descriptor to `gpu.encode_quads` after successful preparation. Require the actual encoder diagnostic `nil command buffer or pass descriptor`. For each failing candidate require exactly one disposition with its sequence and `committed == false`, no increase over the baseline submission count, no later draw, the original adapter cause, and a returned Gekko result with `failure == .Draw_Rejected` and `reason == .Failure`. Require close and owner teardown to finish exactly once and the child to exit with its designated nonzero draw-failure status. The foreground verifier must match that status and the case-specific diagnostics. Use Gekko's public window runner and counters for this check. A direct call of the hook covers the adapter only.

### Wheel and replay contract

Keep the legacy Cmd/Ctrl-wheel modifier, exponential response and 16 logical points per line. Ignore unmodified wheel, horizontal-only wheel, and scroll while unfocused or dragging. This slice has no wheel pan. Use Gekko's signed vertical delta with positive AppKit scrolling delta zooming in and negative zooming out (the opposite sign convention to DOM deltaY). Do not apply the natural-scrolling preference again. Multiply line deltas by 16 and use precise deltas directly. After rejecting nonfinite values, saturate the normalized delta to ±4096 logical points before exponentiation. With current scale z, calculate z × exp(0.0015 × normalizedDy), convert to hundredth ticks by rounding to nearest integer with positive ties up, and send `zoom_to(anchor, requested_ticks)`. Quantization is a slice behavior change. The adapter emits requests in [0, 400000]; the pure API takes a signed integer and validates [0,400000] before clamping to [10,800]. Out-of-range requests and nonfinite anchors/results return `Invalid_Input`. A request clamped to current ticks is an exact no-op, and zero wheel is ignored before mapping. Store ticks as camera scale identity and use z = ticks/100 as f64. In logical points s, world w = s/z − c, then use `viewport.zoom_to` to publish new c = s/z′ − w using the **clamped** z′, atomically for both axes. Backing scale affects rasterization only.

Record operation, raw logical pointer x/y, validity flags and the same signed tick request plus raw logical anchor x/y for zoom in Quint post-states. Decode invalid-coordinate variants into a nonfinite input in the replay driver, never into expected state. Quint computes geometry with exact integer rational pairs of positive denominator, using cross multiplication for equality and order. Replay compares discrete state, ticks, cursor, IDs, status, redraw and presence flags exactly. Compare finite document and preview origins, both ports, camera offsets, and gesture coordinates (down point and world grab included) to expected rational values with absolute error at most 1e-8 in the bounded fixture. Use |logical inputs| ≤ 2048, at most 30 actions per random trace. Use the actual half-open comparisons and exact stored-origin equality to decide hits and no-op status in Odin. Random traces keep candidate hits and changed drags at least 1e-6 away from decision boundaries in the relevant coordinate space, except exact logical return-to-down cases. Directed traces cover exact boundaries at binary-exact scales (including overlap) and identical logical down/up across non-dyadic scales. Tolerance applies only to observed numeric fields. Adapter tests separately check modifier, signed axes, lines versus pixels, zero, overflow guard, rounding and end clamps using independent expected ticks (from 100 ticks, +16 precise points and +1 line both produce 102, −16 produces 98).

Decode each rational numerator and denominator through Raven `quint-odin`'s `Value` / `expect_big` path. Use the generated typed decoder for bounded scalar fields where applicable and a custom rational decoder for these records. Canonical signed decimal magnitudes are borrowed for the row and must be consumed before the next row. Reject missing fields, malformed integers and denominators ≤ 0. For f64 comparison, extract up to the leading 17 decimal digits of each nonzero magnitude, normalize each prefix into [1,10), divide the normalized mantissas and scale by 10 to the power of the difference in total digit counts. Apply the numerator sign and handle zero separately. This avoids intermediate overflow from parsing each entire magnitude into f64. Reject nonfinite expected results. For the bounded samples, check conversion against independent constants under the same 1e-8 tolerance. The full replay gate must exercise a valid wide rational in an expected camera field, e.g. encode an exact offset of 1/2 as 10^350 / (2 × 10^350) in a known camera checkpoint (old ticks 100, new ticks 200, x anchor −1 and old x offset 0). Both operands overflow f64 separately. Require the unaltered action to produce x offset 0.5, the equivalent wide ITF row to pass and a companion row with a wide numerator encoding 3/4 to fail on x offset. Also reject zero and negative denominators.

From offset (13,−29), old ticks 200, anchor (74,126) the world anchor is (24,92). Request 1200 must yield ticks 800 and offset (−14.75,−76.25). Request 1 from the same initial camera must yield ticks 10 and offset (716,1168). Assert the actual offsets and both inverse projections against those independent values. Re-requesting 1200 at 800 must preserve the entire camera exactly. These vectors catch reversed offset signs, pre-clamp offset computation and axis swaps.

## Executable design witnesses

Lean checks the exact anchor formula using the clamped ticks in the returned camera. The scalar rational lemma applies independently to both axes. Odin parity vectors and replay check the f64 implementation. The drag witness models one scalar position and the logical list of retained pairs. The zero and full branches bypass the reserve decision. Physical ring indexing and allocation attempts are checked separately through public Odin transitions.

```lean
import Std
structure Drag where
  base : Int
  preview : Option Int
  entries : List (Int × Int)
  cursor : Nat
  capacity : Nat
  limit : Nat

abbrev needsGrowth (d : Drag) : Prop :=
  d.cursor < d.limit ∧ d.capacity < d.cursor + 1

def reserveSize (capacity limit : Nat) := min limit (max 1 (2 * capacity))

def finish (d : Drag) (release : Option Int) (reserveOk : Bool) : Drag :=
  let idle := { d with preview := none }
  match release with
  | none => idle
  | some x =>
    if x = d.base ∨ (needsGrowth d ∧ reserveOk = false) then idle
    else if d.limit = 0 then { idle with base := x }
    else if d.cursor = d.limit then
      { idle with base := x, entries := d.entries.drop 1 ++ [(d.base, x)] }
    else
      ⟨x, none, d.entries.take d.cursor ++ [(d.base, x)], d.cursor + 1,
        if needsGrowth d then reserveSize d.capacity d.limit else d.capacity, d.limit⟩

theorem cancelled (d : Drag) (ok : Bool) :
    finish d none ok = { d with preview := none } := by rfl

theorem unchanged (d : Drag) (ok : Bool) :
    finish d (some d.base) ok = { d with preview := none } := by simp [finish]

theorem denied_growth (d : Drag) (x : Int) (h : needsGrowth d) :
    finish d (some x) false = { d with preview := none } := by simp [finish, h]

theorem disabled (d : Drag) (x : Int) (hx : x ≠ d.base) (h : d.limit = 0) :
    finish d (some x) false = { d with preview := none, base := x } := by
  simp [finish, needsGrowth, hx, h]

theorem full_rotates (d : Drag) (x : Int) (hx : x ≠ d.base) (pos : 0 < d.limit)
    (full : d.cursor = d.limit) :
    finish d (some x) false =
      { d with preview := none, base := x, entries := d.entries.drop 1 ++ [(d.base, x)] } := by
  simp [finish, needsGrowth, hx, Nat.ne_of_gt pos, full]

theorem rotated_length (d : Drag) (x : Int) (pos : 0 < d.limit)
    (full : d.entries.length = d.limit) :
    (d.entries.drop 1 ++ [(d.base, x)]).length = d.limit := by
  simp
  omega

theorem denied_with_room (d : Drag) (x : Int) (hx : x ≠ d.base)
    (below : d.cursor < d.limit) (room : d.cursor + 1 ≤ d.capacity) :
    finish d (some x) false =
      ⟨x, none, d.entries.take d.cursor ++ [(d.base, x)], d.cursor + 1, d.capacity, d.limit⟩ := by
  have pos : d.limit ≠ 0 := by omega
  simp [finish, needsGrowth, hx, pos, Nat.ne_of_lt below, Nat.not_lt.mpr room]

theorem clipped_growth (cursor capacity limit : Nat)
    (exhausted : cursor = capacity) (room : cursor < limit) :
    cursor + 1 ≤ reserveSize capacity limit ∧ reserveSize capacity limit ≤ limit := by
  unfold reserveSize
  omega

theorem port (x delta width : Int) :
    x + delta + width = x + width + delta := by omega

def clampTicks (request : Int) : Int := min 800 (max 10 request)
def scale (ticks : Int) : Rat := (ticks : Rat) / 100
def updateCamera (s c : Rat) (oldTicks request : Int) : Int × Rat :=
  let next := clampTicks request
  (next, s / scale next - (s / scale oldTicks - c))

theorem clamp_bounds (request : Int) :
    10 ≤ clampTicks request ∧ clampTicks request ≤ 800 := by
  exact ⟨Int.le_min.mpr ⟨by decide, Int.le_max_left ..⟩, Int.min_le_left ..⟩

theorem updated_anchor (s c : Rat) (oldTicks request : Int) :
    let (next, offset) := updateCamera s c oldTicks request
    ((s / scale oldTicks - c) + offset) * scale next = s := by
  have hn : scale (clampTicks request) ≠ 0 := by
    intro h
    have he := Rat.div_mul_cancel
      (a := (clampTicks request : Rat)) (b := 100) (by decide)
    change ((clampTicks request : Rat) / 100) = 0 at h
    rw [h, Rat.zero_mul] at he
    have hz := Rat.intCast_eq_zero_iff.mp he.symm
    have hb := (clamp_bounds request).1
    omega
  dsimp [updateCamera]
  rw [Rat.add_comm (s / scale oldTicks - c), Rat.sub_add_cancel,
    Rat.div_mul_cancel hn]

example : updateCamera 74 13 200 1200 = (800, -59/4) ∧
    updateCamera 126 (-29) 200 1200 = (800, -305/4) ∧
    updateCamera 74 13 200 1 = (10, 716) ∧
    updateCamera 126 (-29) 200 1 = (10, 1168) := by decide +kernel

example : updateCamera (-1) 0 100 200 = (200, 1/2) := by decide +kernel
```

Quint projects the drag result onto one selected node and one world axis. The document timeline stores positions whose adjacent values represent before/after pairs. The camera projection uses exact rationals, with the pre-update inverse anchor independently recorded for the invariant. The witness tracks the same logical capacity as production. Its timeline starts with the oldest retained baseline, so history count is timeline length minus one. Its fixed-limit runs use 3 for ordinary and full-ring cases and 0 for disabled history. Blur projects cancellation followed by immediate refocus. Use the separate production history regression for live resizing and ring-index coverage. Allocation attempts in this witness count the growth branch, while replay must count actual allocator calls.

```quint
module Diagram {
  type Fraction = { n: int, d: int }
  type Camera = { ticks: int, offset: Fraction }
  type Scene = { timeline: List[int], cursor: int, capacity: int, visible: int, active: bool }
  var limit: int
  var attempts: int
  var op: str
  var arg: int
  var denied: bool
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

  action initWith(bound: int): bool = all {
    limit' = bound, attempts' = 0,
    op' = "init", arg' = 0, denied' = false,
    scene' = initial, previous' = initial,
    camera' = { ticks: 100, offset: { n: 0, d: 1 } },
    oldAnchor' = { n: 0, d: 1 }, port' = 180, status' = "unchanged"
  }

  action init = initWith(3)

  action applyEvent(k: str, a: int, deny: bool): bool = {
    val committed = scene.timeline.nth(scene.cursor)
    val atEnd = scene.cursor + 1 == scene.timeline.length()
    val changed = scene.active and k == "up" and a != committed
    val grow = changed and scene.cursor < limit and scene.cursor == scene.capacity
    val failed = grow and deny
    val nextCapacity = if (scene.capacity == 0) 1 else 2 * scene.capacity
    val capacity = if (grow and not(deny))
      (if (nextCapacity > limit) limit else nextCapacity) else scene.capacity
    val commit = changed and not(failed)
    val undo = k == "undo" and scene.cursor > 0
    val redo = k == "redo" and not(atEnd)
    val cursor = scene.cursor + (if ((commit and scene.cursor < limit) or redo) 1
      else if (undo) -1 else 0)
    val timeline = if (not(commit)) scene.timeline
      else if (limit == 0) List(a)
      else if (scene.cursor == limit) scene.timeline.slice(1, scene.timeline.length()).append(a)
      else scene.timeline.slice(0, scene.cursor + 1).append(a)
    val active = k == "down" or (scene.active and (k == "move" or k == "zoom"))
    val visible = if (scene.active and k == "move") a else
      if (active) scene.visible else timeline.nth(cursor)
    val ticks = if (a < 10) 10 else if (a > 800) 800 else a
    val anchor = inverse(camera, 74)
    val zoom = k == "zoom" and not(scene.active) and ticks != camera.ticks
    all {
      limit' = limit, attempts' = if (grow) 1 else 0,
      op' = k, arg' = a, denied' = deny,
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
    nondet k = Set("down", "move", "blur", "up", "invalid_up", "undo", "redo", "zoom").oneOf()
    nondet a = Set(1, 80, 120, 160, 1200).oneOf()
    nondet deny = Set(true, false).oneOf()
    all { not(scene.active and k == "down"), applyEvent(k, a, deny) }
  }

  val safe = {
    val anchor = inverse(camera, 74)
    scene.cursor >= 0 and scene.cursor < scene.timeline.length() and
      limit >= 0 and limit <= 1000 and
      scene.timeline.length() - 1 <= limit and
      scene.timeline.length() - 1 <= scene.capacity and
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
      scene.cursor == 3 and scene.capacity == 3 and attempts == 1)
    .then(applyEvent("undo", 0, true))
    .expect(scene.visible == 140 and scene.cursor == 2 and scene.capacity == 3)
    .then(applyEvent("redo", 0, true))
    .then(applyEvent("down", 180, true))
    .then(applyEvent("up", 200, true))
    .expect(status == "applied" and attempts == 0 and scene.cursor == 3 and
      scene.capacity == 3 and scene.timeline == List(100, 140, 180, 200))
    .then(applyEvent("undo", 0, true))
    .then(applyEvent("undo", 0, true))
    .then(applyEvent("undo", 0, true))
    .then(applyEvent("undo", 0, true))
    .expect(status == "unchanged" and attempts == 0 and scene.visible == 100 and
      scene.cursor == 0 and scene.capacity == 3)

  run disabledHistoryTest = initWith(0)
    .then(applyEvent("down", 80, true))
    .then(applyEvent("up", 120, true))
    .expect(status == "applied" and attempts == 0 and scene.timeline == List(120) and
      scene.cursor == 0 and scene.capacity == 0 and scene.visible == 120)
    .then(applyEvent("undo", 0, true))
    .then(applyEvent("redo", 0, true))
    .expect(status == "unchanged" and attempts == 0 and scene.visible == 120)

}
```

## Acceptance gate for implementation

1. Run mise run build:raven then mise run verify:diagram with the local pinned CLI. Make `mise exec -- python3 -B scripts/check_shared_geometry.py` a mandatory stage inside `verify:diagram` after Raven is built. For any native editor transition change, also run `mise run verify:history` as a required foreground acceptance check. A failed or skipped required stage blocks acceptance. Run Raven Lean proof checks from a verification directory exposing the pinned Raven `lean-odin` auditor at its expected relative path, with build output under Raven. Require proofs without placeholders or added axioms. Extend the witnesses to prove unchanged release, invalid release and reserve failure preserve committed state and cursor, blur after arbitrary moves, changed commit followed by undo/redo round trip, and both ports. Prove exact camera anchor preservation with clamped ticks, then verify the f64 implementation separately. Run the bounded Lean witness for disabled commit, full-tail eviction, retained capacity, denied growth and clipped reserve. Compare independent boundary vectors against production transitions. Check any exported fixed-width ABI for overflow separately.
2. Expand Quint to both IDs, both axes, full history pairs, exact rational camera, focus and selection. Start with empty history and reach nonempty redo by editing then undoing. Include directed failure and retry traces with full before/after history and camera checks as specified above. Record op and every input including raw pointer position in each post-state. Generate directed ITF plus at least 100 seeded random traces of 30 steps. Require nonempty traces, all directed checkpoints and coverage of every operation. Replay init and every row through public editor code using inputs alone. Compare committed and visible boxes, both endpoints, gesture and grab, selection, camera, undo and redo contents, limit, cursor, logical capacity and allocator attempts. Pass fixture limits explicitly to `editor.init` in replay and native smoke. Use replay cases at 0 and 3 and smoke at 3. Treat fixture limits as decoded inputs or fixed driver configuration, independent of observed history and the launch environment. Include retained-capacity success, exhausted-capacity rollback and retry, and the wide-rational ITF fixture. Require zero-limit commit under denial with no undo or redo, limit-3 capacity progression 0 → 1 → 2 → 3, a fourth commit at capacity 3 under denial with zero allocation attempts, and undo exhaustion at the oldest retained baseline. Require resize under denial to preserve the current document and storage, prioritize recent undo then nearest redo, and reject out-of-range updates. Exercise configuration boundaries 0 and 1000 and fallback for invalid values in `verify:history`. Reject unknown actions, missing fields, truncation and mismatched row counts. Retain seed, ITF and first differing row. Require deliberate wrong init, stale port, changed input with unchanged expected result, malformed trace, pre-clamp camera offset and failed-release history mutation each to fail for the intended reason.
3. Run the viewport, editor and adapter Odin tests in debug and -o:speed, check positive test counts and build the host. Down (90,110), move (130,140) must show A (120,130), port (220,160), B port (360,130). Up (150,150) yields A (140,140) and exactly one undo. Undo, drag B, blur, late up, refocus, redo must restore that A and unchanged B. Repeat with a genuine B commit after undo to invalidate redo. Also test empty stacks, no-op drag, overlap, outside release, background deselect, noncentral zoom at both clamps, drag at 2x and 1x/2x backing scales.
4. Run the native smoke, the two negative controls, and the Gekko draw-failure cases through the foreground verifier below. Require clean close, nonzero settled submissions and no GPU failures in the positive smoke. Check the intended failure and terminal status of every control.
5. Before the implementation gate, run the pinned checkout CLI's `.raven/raven home` from the repository root after `mise run --jobs 1 build:raven`. Require a nonempty existing directory with the same filesystem identity as checkout `.raven`. Create a uniquely named run directory and write its initial log there. Record the resolved destination and any artifact-write error. Pass that run directory to each gate for logs, binaries, traces and captures. A failed lookup or archive write blocks verification. `RIELA_VERIFICATION_DIR` is a runner archive hint and does not configure Raven home. The supplied value names a missing directory beneath Emaki, so use the verified Nodetto Raven home for this gate. Leave runner configuration and the Emaki directory alone. Keep disposable probe sources in the private `TMPDIR` with unique names and leave cleanup to the runner.

### Native smoke driver and frame oracle

Build a test-only executable in `tests/odin/smoke` against the same adapter hook table as `odin/cmd/nodetto`. Decorate input and disposition hooks to count observed dispatch and record the editor's state revision. The draw wrapper records the candidate frame sequence and revision, calls the exact production draw function with the same arguments and returns its result to Gekko. The adapter owns an optional bounded list of overlay quads in logical content coordinates, copied into adapter storage on the main loop. The shipping host supplies an empty list. The smoke driver supplies marker quads before requesting redraw and freezes the input state and overlay until capture matches. The production draw function prepares the scene quads, appends the overlay after the scene, calls Gekko `gpu.encode_quads` once with the combined batch and clear color, and returns that call’s success to Gekko. Gekko owns attachment, commit and presentation. Keep test accounting, marker construction and bridge code in the smoke package. Link an Objective-C test bridge there for AppKit, CoreGraphics and ScreenCaptureKit (macOS 14+). Keep the bridge and all instrumentation out of the production closure. Run one blocking Gekko window with activation enabled. The bridge starts a main-run-loop timer in init, advances a bounded state machine one tick at a time, and invalidates the timer and releases test objects in close. All AppKit operations run on main. Asynchronous capture completions publish results on main and use a run token so callbacks from expired requests cannot use closed objects. No waits inside hooks or nested window loops.

* **Pointer and keys.** Wait for Gekko's focus-true hook and valid metrics. Send down/drag/up via `send_synthetic_mouse(through_window = true)` and shortcuts via `send_synthetic_key`. Assert actual hook counts, event coordinates, modifiers and expected editor transitions before advancing.
* **Focus.** While a displaced preview is held, create a small ordinary AppKit NSWindow in the same process, place it outside the Gekko content area, and call `makeKeyAndOrderFront:`. Wait for the Gekko focus-false callback and capture the cancelled frame before further actions. Send the stale up via the Gekko test helper and require no commit or preview (the callback may be suppressed while blurred). Order the auxiliary window out, make the Gekko NSWindow key again and call Gekko `request_focus` to restore the view responder. Require the focus-true callback and an inert stale up after refocus. Neither auxiliary window nor timer owns a separate run loop.
* **Scroll.** Use the test bridge to convert logical anchor (120,137) through the view-to-window and window-to-screen conversions and then to CoreGraphics global coordinates using the main display's height for the Y-origin flip. Require the fixture window to fit onscreen and be frontmost and unobscured at the anchor. Post a CoreGraphics mouse move to that position and wait for the real Gekko move hook at the target. Then create a one-axis pixel `CGEventCreateScrollWheelEvent2` (+120 vertical), set its global location and Command modifier, and post at `kCGHIDEventTap`. Require `CGPreflightPostEventAccess` and an interactive unlocked WindowServer session. Require exactly one actual Gekko scroll callback at the noncentral anchor (within one logical point), positive measured native delta, precise flag and Command, followed by the matching editor request and preserved world point. Use the actual delivered delta to check mapping and separately compare it to the wrapped NSEvent's native delta. Ignore incidental hover events in scroll counts. Do not count either synthetic-scroll helper as window-routed evidence.
* **Presentation and pixels.** Record the host PID and borrowed NSWindow's `windowNumber` in init. Use `SCShareableContent` to match PID and window ID and `SCContentFilter(desktopIndependentWindow:)` with `SCScreenshotManager` to capture that window, ignoring the shadow and global clipping. Require Screen Recording permission in the runner, checked with `CGPreflightScreenCaptureAccess`; capture must return a usable image. Locate the content rectangle within the window image using the NSWindow/view geometry and filter content bounds, accounting for the title bar and backing scale. Before each checkpoint, assign a new checkpoint ID and request redraw. Encode the opaque binary checkpoint ID in the overlay at fixed content coordinates outside all scene sample regions. Pair that draw's editor revision and frame sequence with the disposition hook and require committed disposition and a settled GPU snapshot with submission count at or beyond the checkpoint commit. Hold the scene and input until an asynchronous capture shows the requested marker and independent scene samples. Retry images with older markers while the main loop runs. A GPU completion alone is insufficient evidence that WindowServer shows the frame.
* **Checkpoints and failure.** Require initial, selected, moved before release, cancelled before refocus, committed, undo, redo and zoom images. Use independent expected node interiors, connector corridor, selection border and vacated background at each relevant checkpoint. Run the fixture at an initial camera of 100 ticks and zero offset with explicit history limit 3 and content at least 640 by 400 logical points. At the directed live move, with down (90,110) and move (130,140), check the pixel containing logical (290,145) for connector color and the pixel containing (290,155) for clear color. From the expected endpoints (220,160) and (360,130), the midpoint is (290,145). The second sample is inside the segment's bounding box, well outside the four-point stroke and outside both nodes and the overlay. Take both samples from the same capture after matching the move checkpoint marker. Use fixture coordinates and expected colors independent of adapter output. Save PNG, sample coordinates/colors, observed input, revision, frame sequence and GPU counts under the Raven run directory. Keep a five-second deadline inside the driver for each focus, input and capture checkpoint. Enforce the 60-second process deadline in the foreground verifier. Report the missing permission, focus notification, event, committed/settled frame, marker or pixel mismatch as appropriate and exit nonzero after requesting clean close. A missing screen, protected session or failed readback blocks acceptance.
* **Blank-scene control.** Build the same smoke executable against an isolated copy of the adapter source with a single mutation in the production draw function: zero the scene quad count after scene preparation and before appending the overlay. Require the mutation to match exactly one site and record it with the negative-control evidence. Use the same hook table, clear, pass encoding, Gekko commit and capture sequence. In the blank-scene run, collect scene mismatches through the directed move checkpoint before evaluating the expected failure. Require the current marker, committed and settled disposition and zero GPU failures at the initial and move checkpoints. The initial node and horizontal connector samples and the move node and diagonal centerline samples must show clear color instead of their expected scene colors. The off-line move sample must still show clear color. Keep normal input assertions and checkpoint timeouts active. Exit nonzero specifically for scene pixel mismatch after collecting both checkpoints. A timeout, missing marker, capture failure or failed GPU submission fails the negative-control gate itself.

* **Disconnected-input control.** Use the same smoke hook table and draw path and omit only forwarding the first primary down from the counted native pointer hook to the adapter. Require the initial marker and pixel checks to pass and the expected down to reach the hook with the correct coordinates. At its state checkpoint require the missing selection and gesture transition to be diagnosed as the intended failure, request clean close and exit with a dedicated nonzero input-routing status. A missing callback, deadline expiry, failed capture or unrelated exit fails the control.

### Foreground smoke deadline

Add a standard-library Python verifier in `tests/odin/smoke/verify.py`, invoked synchronously from `tests/odin/verify_diagram.sh` after the binaries are built. For each smoke executable or control, open a separate Raven log, record the command, and take a monotonic timestamp immediately before launching the executable directly with `subprocess.Popen`. The executable runs in the foreground verifier's process lifecycle with no shell, new session or helper processes. The test bridge uses in-process AppKit and capture callbacks. Redirect both streams directly to the run log and flush child diagnostics as they are emitted. The verifier waits for the owned child with the remaining time to the absolute 60-second deadline. The ceiling includes startup, AppKit callbacks and teardown. There is no post-deadline grace period for the child. On deadline expiry send SIGKILL if the child is live and wait for its terminal status, handling the exit race. Reap it on verifier interruption or error as well. Only classify the run and close the log after reaping. Record elapsed time, the timeout flag, the child's actual exit code or signal (or the spawn error), the verifier status and the complete log path. A timeout fails even if the child exits concurrently with a status otherwise expected by the control.

Exercise this verifier with short injected test deadlines and disposable child fixtures that stall before the first checkpoint and after logging a close request. Require bounded termination, a reaped child, retained output through the last flushed marker and a timeout classification that cannot pass either negative control. Also check a normal zero exit, the reason-specific expected nonzero exits and rejection of unrelated nonzero exits. Production smoke invocations always use 60 seconds. Lean and Quint retain their editor-only obligations. Frame ownership, Gekko failure propagation and child termination are runtime acceptance obligations.

### Toolkit findings

The pinned quad API lacks rotated quads. The adapter's clipped pixel strips provide diagonal painting through the existing quad pass. Gekko exposes disposition and GPU accounting but no public window drawable readback was found in `window.Frame` or `gpu/pass.odin`. Its backing-scale fixture documents holding presentation ready for external capture. This design uses a checkpoint marker in externally captured pixels as the presentation witness. Gekko's untargeted scroll helper sends directly to the view and its targeted branch calls hook delivery directly. Neither route exercises WindowServer scroll. Gekko has no synthetic resign helper. The native test bridge covers these gaps without vendor edits. Stroke picking stays with the concurrent Gekko task.

## Verification evidence

The bounded-history revision passed its foreground witness run with terminal exit 0. Raven compiled and audited 21 Lean theorems. Raven Quint typecheck, three directed cases, and 100 seeded samples of up to 30 steps at seed 42 passed. The complete log is `.raven/diagram-design-bounded-k0bsq01n/verification.log`. Its directory also contains the directed ITFs and sampled ITF. The initial run rebuilt pinned Raven successfully and exited 1 on Lean syntax, corrected in the passing rerun. Its complete log is `.raven/diagram-design-bounded-5g7_fkqg/verification.log`. The revision exercised the embedded witnesses. Full production replay and native acceptance remain pending.

An earlier foreground run is recorded in `.raven/diagram-strips-2q5dpbml/verification.log` (final exit 0). The pinned Raven build, Lean compilation and axiom audit, Quint typecheck, 100 seeded samples of up to 30 steps at seed 42, both directed Quint cases, and both existing viewport tests in debug and speed exited 0. The sample ITF and debug symbol bundle are present in the run directory. The logged viewport executable paths are absent after the test commands exit. The unchanged Lean and Quint sources were extracted into a unique subdirectory of the runner’s private TMPDIR. The arithmetic check in `.raven/diagram-strips-2q5dpbml/pixel-oracle.log` (final exit 0) confirmed the centerline and off-line sample coordinates distinguish the proposed strips from a filled bounding box at 1x and 2x.

The previous run at `.raven/diagram-capacity-zujmyrnu/verification.log` also recorded final exit 0. Its trace and debug symbol bundle remain. Its logged debug and speed executables are absent.

Earlier runs are retained in `.raven/diagram-capacity-ll3zankr/verification.log` (final exit 1, Lean decidability declaration corrected) and `.raven/diagram-capacity-lmxoagli/verification.log` (final exit 2, Raven’s relative auditor path corrected). The prior review's standalone witness log is `.raven/diagram-revision.rgb5bzwn` (final exit 0).

The earlier destination check ran `mise run --jobs 1 build:raven` and checkout `.raven/raven home`, both with exit 0. Home resolved to `/Users/taco/gits/tacogips/nodetto-app/.raven`, where the probe created and wrote the complete log at `.raven/diagram-design-destination.igcl5f7v/verification.log` (final exit 0). The supplied Riela archive directory was absent. Mise reported a cache write denial outside Raven during bootstrap. The pinned build and the Raven evidence write succeeded.

The culling revision confirmed the same Raven home and the absent Riela archive directory. A foreground `python3 -B -` arithmetic oracle exited 0 after checking 36 matched and reversed fixtures, an empty candidate pixel range and 2,000 seeded comparisons against per-candidate clipping. The complete log is `/Users/taco/gits/tacogips/nodetto-app/.raven/diagram-design-culling.TffxZVym/verification.log`. The oracle exercises the proposed sampling and capacity decision. Native acceptance remains pending.

This revision changes only `design.md`. The full editor replay, wide-rational replay fixture, native smoke, Gekko failure checks, deadline controls and passing `verify:diagram` remain implementation acceptance work. For each required gate, record its command, terminal exit status and complete log path. Keep complete foreground logs, commands, final statuses, traces, binaries and native captures under the resolved `.raven` target. An incomplete log cannot pass.
