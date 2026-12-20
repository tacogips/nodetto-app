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

example : updateCamera 74 13 200 1200 = (800, -59/4) ∧
    updateCamera 126 (-29) 200 1200 = (800, -305/4) ∧
    updateCamera 74 13 200 1 = (10, 716) ∧
    updateCamera 126 (-29) 200 1 = (10, 1168) := by decide +kernel

example : updateCamera (-1) 0 100 200 = (200, 1/2) := by decide +kernel

-- The original finish lemma describes an uncapped append. The production
-- editor additionally clips each reserve and rotates a full history.
def reserveSize (capacity limit : Nat) := min limit (max 1 (2 * capacity))

theorem clippedGrowth (cursor capacity limit : Nat)
    (full : cursor = capacity) (room : cursor < limit) :
    cursor + 1 ≤ reserveSize capacity limit ∧ reserveSize capacity limit ≤ limit := by
  unfold reserveSize
  omega

-- When the logical bound is reached, appending the new value while
-- dropping the oldest leaves the last committed document undoable.
theorem atLimit {α : Type} (past : List α) (prior : α) (limit : Nat)
    (full : past.length = limit) (positive : 0 < limit) :
    (past.drop 1 ++ [prior]).length = limit ∧
    (past.drop 1 ++ [prior]).getLast? = some prior := by
  simp
  omega

theorem disabled {α : Type} (prior : α) :
    ([prior].take 0 : List α) = [] := rfl
