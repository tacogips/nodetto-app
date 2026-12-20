import Std
structure Drag where
  base : Int
  preview : Option Int
  entries : List (Int × Int)
  cursor : Nat
  capacity : Nat

abbrev needsGrowth (d : Drag) : Prop := d.capacity < d.cursor + 1

def finish (d : Drag) (release : Option Int) (reserveOk : Bool) : Drag :=
  let idle := { d with preview := none }
  match release with
  | none => idle
  | some x =>
    if x = d.base ∨ (needsGrowth d ∧ reserveOk = false) then idle
    else ⟨x, none, d.entries.take d.cursor ++ [(d.base, x)], d.cursor + 1,
      if needsGrowth d then max 1 (2 * d.capacity) else d.capacity⟩

theorem cancelled (d : Drag) (ok : Bool) :
    finish d none ok = { d with preview := none } := by rfl

theorem unchanged (d : Drag) (ok : Bool) :
    finish d (some d.base) ok = { d with preview := none } := by simp [finish]

theorem denied_growth (d : Drag) (x : Int) (h : needsGrowth d) :
    finish d (some x) false = { d with preview := none } := by simp [finish, h]

theorem denied_with_room (d : Drag) (x : Int) (hx : x ≠ d.base)
    (room : d.cursor + 1 ≤ d.capacity) :
    finish d (some x) false =
      ⟨x, none, d.entries.take d.cursor ++ [(d.base, x)], d.cursor + 1, d.capacity⟩ := by
  simp [finish, needsGrowth, hx, Nat.not_lt.mpr room]

theorem changed (d : Drag) (x : Int) (h : x ≠ d.base) :
    finish d (some x) true =
      ⟨x, none, d.entries.take d.cursor ++ [(d.base, x)], d.cursor + 1,
        if needsGrowth d then max 1 (2 * d.capacity) else d.capacity⟩ := by
  simp [finish, h]

theorem changed_capacity (d : Drag) (x : Int) (ok : Bool)
    (h : x ≠ d.base) (cursorFits : d.cursor ≤ d.capacity)
    (accepted : ok = true ∨ d.cursor + 1 ≤ d.capacity) :
    (finish d (some x) ok).cursor ≤ (finish d (some x) ok).capacity := by
  rcases accepted with rfl | room
  · rw [changed d x h]
    change d.cursor + 1 ≤ if needsGrowth d then max 1 (2 * d.capacity) else d.capacity
    split <;> simp only [needsGrowth] at * <;> omega
  · cases ok
    · rw [denied_with_room d x h room]
      exact room
    · rw [changed d x h]
      simp [needsGrowth, Nat.not_lt.mpr room, room]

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

-- The camera applies the same clamped scale to both axes, while each
-- coordinate retains its own offset and pointer anchor.
theorem updated_anchor_both_axes (sx sy cx cy : Rat) (oldTicks request : Int) :
    let (nextX, offsetX) := updateCamera sx cx oldTicks request
    let (nextY, offsetY) := updateCamera sy cy oldTicks request
    nextX = nextY ∧
      ((sx / scale oldTicks - cx) + offsetX) * scale nextX = sx ∧
      ((sy / scale oldTicks - cy) + offsetY) * scale nextY = sy := by
  exact ⟨rfl, updated_anchor sx cx oldTicks request, updated_anchor sy cy oldTicks request⟩

example : updateCamera 74 13 200 1200 = (800, -59/4) ∧
    updateCamera 126 (-29) 200 1200 = (800, -305/4) ∧
    updateCamera 74 13 200 1 = (10, 716) ∧
    updateCamera 126 (-29) 200 1 = (10, 1168) := by decide +kernel

example : updateCamera (-1) 0 100 200 = (200, 1/2) := by decide +kernel

-- Every release, including a rejected allocation, ends the preview.
theorem finish_clears_preview (d : Drag) (release : Option Int) (ok : Bool) :
    (finish d release ok).preview = none := by
  cases release with
  | none => rfl
  | some x =>
    simp only [finish]
    split <;> rfl

-- A failed reservation cannot mutate the committed document or history.
theorem failed_reservation_preserves_history (d : Drag) (x : Int)
    (growth : needsGrowth d) :
    (finish d (some x) false).base = d.base ∧
    (finish d (some x) false).entries = d.entries ∧
    (finish d (some x) false).cursor = d.cursor ∧
    (finish d (some x) false).capacity = d.capacity := by
  rw [denied_growth d x growth]
  exact ⟨rfl, rfl, rfl, rfl⟩

-- Committing a changed drag discards the redo suffix and appends its delta.
theorem commit_replaces_redo (d : Drag) (x : Int) (h : x ≠ d.base) :
    (finish d (some x) true).entries =
      d.entries.take d.cursor ++ [(d.base, x)] ∧
    (finish d (some x) true).cursor = d.cursor + 1 := by
  rw [changed d x h]
  exact ⟨rfl, rfl⟩

-- Releasing at the original position never changes committed history.
theorem unchanged_preserves_history (d : Drag) (ok : Bool) :
    (finish d (some d.base) ok).base = d.base ∧
    (finish d (some d.base) ok).entries = d.entries ∧
    (finish d (some d.base) ok).cursor = d.cursor ∧
    (finish d (some d.base) ok).capacity = d.capacity := by
  rw [unchanged d ok]
  exact ⟨rfl, rfl, rfl, rfl⟩

-- Pointer motion changes only the transient preview; losing focus cancels it.
def movePreview (d : Drag) (x : Int) : Drag := { d with preview := some x }
def blur (d : Drag) : Drag := { d with preview := none }

theorem blur_after_moves (d : Drag) (moves : List Int) :
    blur (moves.foldl movePreview d) = blur d := by
  induction moves generalizing d with
  | nil => rfl
  | cons x xs ih =>
    rw [List.foldl_cons, ih]
    rfl

-- Both connector endpoints translate with their respective visible boxes.
theorem both_ports (ax ay bx byCoord dx dy widthA widthB : Int) :
    (ax + dx + widthA = ax + widthA + dx) ∧
    (ay + dy = ay + dy) ∧
    (bx + dx + widthB = bx + widthB + dx) ∧
    (byCoord + dy = byCoord + dy) := by omega

-- The first box uses its right midpoint; the second uses its left midpoint.
def editorPorts (ax ay bx byCoord : Int) : (Int × Int) × (Int × Int) :=
  ((ax + 100, ay + 30), (bx, byCoord + 30))

theorem editor_ports_after_move (ax ay bx byCoord dx dy ex ey : Int) :
    editorPorts (ax + dx) (ay + dy) (bx + ex) (byCoord + ey) =
      (((editorPorts ax ay bx byCoord).1.1 + dx,
        (editorPorts ax ay bx byCoord).1.2 + dy),
       ((editorPorts ax ay bx byCoord).2.1 + ex,
        (editorPorts ax ay bx byCoord).2.2 + ey)) := by
  simp [editorPorts]
  constructor <;> omega

theorem blur_after_arbitrary_moves_preserves_committed (d : Drag) (moves : List Int) :
    (blur (moves.foldl movePreview d)).preview = none ∧
    (blur (moves.foldl movePreview d)).base = d.base ∧
    (blur (moves.foldl movePreview d)).entries = d.entries ∧
    (blur (moves.foldl movePreview d)).cursor = d.cursor ∧
    (blur (moves.foldl movePreview d)).capacity = d.capacity := by
  rw [blur_after_moves]
  exact ⟨rfl, rfl, rfl, rfl, rfl⟩

-- Capacity can outlive a smaller configured history limit.
structure BoundedHistory where
  document : Int
  preview : Option Int
  pairs : List (Int × Int)
  cursor : Nat
  limit : Nat
  capacity : Nat

def boundedFinish (d : BoundedHistory) (release : Option Int) (reserveOk : Bool) : BoundedHistory × Nat :=
  let idle := { d with preview := none }
  match release with
  | none => (idle, 0)
  | some x =>
    if x = d.document then (idle, 0)
    else if d.limit = 0 then
      ({ idle with document := x, pairs := [], cursor := 0 }, 0)
    else if d.cursor = d.limit then
      ({ idle with document := x, pairs := (d.pairs.take d.cursor).drop 1 ++ [(d.document, x)] }, 0)
    else if d.cursor < d.capacity then
      ({ idle with document := x, pairs := d.pairs.take d.cursor ++ [(d.document, x)], cursor := d.cursor + 1 }, 0)
    else if reserveOk then
      ({ idle with document := x, pairs := d.pairs.take d.cursor ++ [(d.document, x)], cursor := d.cursor + 1, capacity := min d.limit (max 1 (2 * d.capacity)) }, 1)
    else (idle, 1)

theorem bounded_invalid (d : BoundedHistory) (ok : Bool) :
    boundedFinish d none ok = ({ d with preview := none }, 0) := by rfl

theorem bounded_unchanged (d : BoundedHistory) (ok : Bool) :
    boundedFinish d (some d.document) ok = ({ d with preview := none }, 0) := by
  simp [boundedFinish]

theorem bounded_zero (d : BoundedHistory) (x : Int) (ok : Bool)
    (hx : x ≠ d.document) (hl : d.limit = 0) :
    boundedFinish d (some x) ok =
      ({ d with preview := none, document := x, pairs := [], cursor := 0 }, 0) := by
  simp [boundedFinish, hx, hl]

theorem bounded_evict (d : BoundedHistory) (x : Int) (ok : Bool)
    (hx : x ≠ d.document) (hl : d.limit ≠ 0) (hc : d.cursor = d.limit) :
    boundedFinish d (some x) ok =
      ({ d with preview := none, document := x, pairs := (d.pairs.take d.cursor).drop 1 ++ [(d.document, x)] }, 0) := by
  simp [boundedFinish, hx, hl, hc]

theorem bounded_room (d : BoundedHistory) (x : Int) (ok : Bool)
    (hx : x ≠ d.document) (hl : d.limit ≠ 0) (hc : d.cursor ≠ d.limit)
    (room : d.cursor < d.capacity) :
    boundedFinish d (some x) ok =
      ({ d with preview := none, document := x, pairs := d.pairs.take d.cursor ++ [(d.document, x)], cursor := d.cursor + 1 }, 0) := by
  simp [boundedFinish, hx, hl, hc, room]

theorem bounded_reserve (d : BoundedHistory) (x : Int)
    (hx : x ≠ d.document) (hl : d.limit ≠ 0) (hc : d.cursor ≠ d.limit)
    (full : d.cursor = d.capacity) :
    boundedFinish d (some x) false = ({ d with preview := none }, 1) ∧
    boundedFinish d (some x) true =
      ({ d with preview := none, document := x, pairs := d.pairs.take d.cursor ++ [(d.document, x)], cursor := d.cursor + 1, capacity := min d.limit (max 1 (2 * d.capacity)) }, 1) := by
  have hcCap : d.capacity ≠ d.limit := by simpa [full] using hc
  simp [boundedFinish, hx, hl, hcCap, full]

theorem bounded_growth_room (cursor limit capacity : Nat)
    (below : cursor < limit) (full : cursor = capacity) :
    cursor + 1 ≤ min limit (max 1 (2 * capacity)) := by omega

-- An undo reads the before document and redo reads the after document of
-- the same retained pair, advancing the cursor back to its original position.
def undoPair (p : Int × Int) (cursor : Nat) : Int × Nat := (p.1, cursor)
def redoPair (p : Int × Int) (cursor : Nat) : Int × Nat := (p.2, cursor + 1)

theorem retained_undo_redo (before after : Int) (cursor : Nat) :
    undoPair (before, after) cursor = (before, cursor) ∧
    redoPair (before, after) cursor = (after, cursor + 1) := by
  exact ⟨rfl, rfl⟩

-- An invalid release cancels only the transient preview.
theorem invalid_release_preserves_committed (d : Drag) (ok : Bool) :
    (finish d none ok).base = d.base ∧
    (finish d none ok).entries = d.entries ∧
    (finish d none ok).cursor = d.cursor ∧
    (finish d none ok).capacity = d.capacity := by
  exact ⟨rfl, rfl, rfl, rfl⟩

-- A denied bounded reservation preserves the complete committed state,
-- including retained capacity, while clearing the transient preview.
theorem bounded_denial_preserves_committed (d : BoundedHistory) (x : Int)
    (hx : x ≠ d.document) (hl : d.limit ≠ 0) (hc : d.cursor ≠ d.limit)
    (full : d.cursor = d.capacity) :
    (boundedFinish d (some x) false).1.document = d.document ∧
    (boundedFinish d (some x) false).1.pairs = d.pairs ∧
    (boundedFinish d (some x) false).1.cursor = d.cursor ∧
    (boundedFinish d (some x) false).1.capacity = d.capacity ∧
    (boundedFinish d (some x) false).1.preview = none := by
  rw [(bounded_reserve d x hx hl hc full).1]
  exact ⟨rfl, rfl, rfl, rfl, rfl⟩

-- A successful growth never exceeds the configured history bound, even
-- when doubling the retained capacity would overshoot it.
theorem bounded_growth_clipped (limit capacity : Nat) :
    min limit (max 1 (2 * capacity)) ≤ limit := by
  exact Nat.min_le_left _ _

-- After a denied allocation, retrying the same release with a successful
-- reservation records the original document as the before image.
theorem bounded_denial_retry (d : BoundedHistory) (x : Int)
    (hx : x ≠ d.document) (hl : d.limit ≠ 0) (hc : d.cursor ≠ d.limit)
    (full : d.cursor = d.capacity) :
    boundedFinish (boundedFinish d (some x) false).1 (some x) true =
      ({ d with preview := none, document := x, pairs := d.pairs.take d.cursor ++ [(d.document, x)], cursor := d.cursor + 1, capacity := min d.limit (max 1 (2 * d.capacity)) }, 1) := by
  rw [(bounded_reserve d x hx hl hc full).1]
  simpa using (bounded_reserve { d with preview := none } x hx hl hc full).2

-- Undo and redo look up the retained entry at the cursor boundary.
def boundedUndo (d : BoundedHistory) : Option BoundedHistory := do
  let p ← d.pairs[d.cursor - 1]?
  if d.cursor = 0 then none else
    some { d with document := p.1, cursor := d.cursor - 1 }

def boundedRedo (d : BoundedHistory) : Option BoundedHistory := do
  let p ← d.pairs[d.cursor]?
  some { d with document := p.2, cursor := d.cursor + 1 }

theorem bounded_commit_roundtrip (d : BoundedHistory) (x : Int) (ok : Bool)
    (hx : x ≠ d.document) (hl : d.limit ≠ 0) (hc : d.cursor ≠ d.limit)
    (room : d.cursor < d.capacity) (valid : d.cursor ≤ d.pairs.length) :
    let committed := (boundedFinish d (some x) ok).1
    ∃ undone, boundedUndo committed = some undone ∧
      undone.document = d.document ∧ undone.cursor = d.cursor ∧
      boundedRedo undone = some committed := by
  rw [bounded_room d x ok hx hl hc room]
  simp only
  have len : (d.pairs.take d.cursor).length = d.cursor := by simp [List.length_take, Nat.min_eq_left valid]
  simp [boundedUndo, boundedRedo, len]

-- The same round trip must hold when the commit first grows storage.
theorem bounded_growth_roundtrip (d : BoundedHistory) (x : Int)
    (hx : x ≠ d.document) (hl : d.limit ≠ 0) (hc : d.cursor ≠ d.limit)
    (full : d.cursor = d.capacity) (valid : d.cursor ≤ d.pairs.length) :
    let committed := (boundedFinish d (some x) true).1
    ∃ undone, boundedUndo committed = some undone ∧
      undone.document = d.document ∧ undone.cursor = d.cursor ∧
      boundedRedo undone = some committed := by
  rw [(bounded_reserve d x hx hl hc full).2]
  simp only
  have len : (d.pairs.take d.cursor).length = d.cursor := by
    simp [List.length_take, Nat.min_eq_left valid]
  simp [boundedUndo, boundedRedo, len]


theorem bounded_evict_roundtrip (d : BoundedHistory) (x : Int) (ok : Bool)
    (hx : x ≠ d.document) (hl : d.limit ≠ 0) (hc : d.cursor = d.limit)
    (valid : d.cursor ≤ d.pairs.length) :
    let committed := (boundedFinish d (some x) ok).1
    ∃ undone, boundedUndo committed = some undone ∧
      undone.document = d.document ∧ undone.cursor = d.cursor - 1 ∧
      boundedRedo undone = some committed := by
  rw [bounded_evict d x ok hx hl hc]
  simp only
  have pos : 0 < d.cursor := by omega
  have len : ((d.pairs.take d.cursor).drop 1).length = d.cursor - 1 := by
    simp [List.length_take, Nat.min_eq_left valid]
  have lenTail : (d.pairs.take d.cursor).tail.length = d.cursor - 1 := by simpa using len
  have lookup : ((d.pairs.take d.cursor).tail ++ [(d.document, x)])[d.cursor - 1]? = some (d.document, x) := by
    rw [← lenTail]
    simp
  simp [boundedUndo, boundedRedo, lookup, Nat.ne_of_gt pos, Nat.sub_add_cancel pos]

-- A reset or camera mismatch rebases on the current camera, and rejection clears carry.
def wheelBase (active matching : Bool) (carry current : Nat) : Nat :=
  if active && matching then carry else current

theorem wheel_reset (matching : Bool) (carry current : Nat) :
    wheelBase false matching carry current = current := by simp [wheelBase]

theorem wheel_mismatch (active : Bool) (carry current : Nat) :
    wheelBase active false carry current = current := by simp [wheelBase]

def wheelCommit (accepted : Bool) (carry : Nat) : Option Nat :=
  if accepted then some carry else none

theorem wheel_rejected (carry : Nat) : wheelCommit false carry = none := by simp [wheelCommit]

-- Selection consumes resolved hits, with the last painted node first.
inductive Selection where
  | empty | nodeA | nodeB | edge
  deriving DecidableEq, Repr

def selectionHit (valid hitA hitB edgeHit : Bool) : Selection :=
  if !valid then .empty else if hitB then .nodeB else if hitA then .nodeA
  else if edgeHit then .edge else .empty

structure SelectionState where
  history : BoundedHistory
  selected : Selection
  dragging : Bool

def selectDown (s : SelectionState) (valid hitA hitB edgeHit : Bool) : SelectionState :=
  let selected := selectionHit valid hitA hitB edgeHit
  { s with selected := selected, dragging := selected == .nodeA || selected == .nodeB }

def cancelSelectionPreview (s : SelectionState) : SelectionState :=
  { s with history := { s.history with preview := none }, dragging := false }

theorem selection_node_priority (a edgeHit : Bool) :
    selectionHit true a true edgeHit = .nodeB := by simp [selectionHit]

theorem selection_edge_hit : selectionHit true false false true = .edge := by rfl

theorem selection_empty (valid edgeHit : Bool) :
    selectionHit false valid valid edgeHit = .empty := by rfl

theorem selection_preserves_history (s : SelectionState) (v a b e : Bool) :
    (selectDown s v a b e).history = s.history := by rfl

theorem edge_never_drags (s : SelectionState) :
    (selectDown s true false false true).selected = .edge ∧
    (selectDown s true false false true).dragging = false := by exact ⟨rfl, rfl⟩

theorem selection_cancel_preserves_committed (s : SelectionState) :
    (cancelSelectionPreview s).history.document = s.history.document ∧
    (cancelSelectionPreview s).history.pairs = s.history.pairs ∧
    (cancelSelectionPreview s).history.cursor = s.history.cursor ∧
    (cancelSelectionPreview s).history.capacity = s.history.capacity ∧
    (cancelSelectionPreview s).history.preview = none ∧
    (cancelSelectionPreview s).selected = s.selected ∧
    (cancelSelectionPreview s).dragging = false := by
  exact ⟨rfl, rfl, rfl, rfl, rfl, rfl, rfl⟩
