import Std

namespace DocumentCommit

abbrev Position := Int × Int
abbrev View := Nat → Option Position

structure Attempt where
  snapshot : View
  current : View
  target : Nat
  position : Position
  valid : Bool
  unique : Bool
  eligible : Bool
  published : Bool

-- Freshness abstracts identity and exact byte comparison performed under lock.
def fresh (a : Attempt) : Prop := a.current = a.snapshot
def changed (a : Attempt) : Prop := a.snapshot a.target ≠ some a.position

def commit (a : Attempt) : Prop :=
  a.valid = true ∧ a.unique = true ∧ fresh a ∧ a.eligible = true ∧
    changed a ∧ a.published = true

noncomputable def saved (a : Attempt) : View := by
  classical
  exact if commit a then fun id => if id = a.target then some a.position else a.current id
  else a.current

 theorem commit_iff (a : Attempt) : commit a ↔
    a.valid = true ∧ a.unique = true ∧ fresh a ∧ a.eligible = true ∧
      changed a ∧ a.published = true := Iff.rfl

theorem rejected_preserves (a : Attempt) (h : ¬ commit a) : saved a = a.current := by
  simp [saved, h]

theorem noop_preserves (a : Attempt) (h : ¬ changed a) : saved a = a.current := by
  apply rejected_preserves
  intro c
  exact h c.2.2.2.2.1

theorem saved_target (a : Attempt) (h : commit a) :
    saved a a.target = some a.position := by simp [saved, h]

theorem saved_other (a : Attempt) (h : commit a) (id : Nat) (hne : id ≠ a.target) :
    saved a id = a.current id := by simp [saved, h, hne]

theorem inplace_old_snapshot_stale (a : Attempt) (h : commit a) :
    saved a ≠ a.snapshot := by
  intro same
  have target := congrFun same a.target
  rw [saved_target a h] at target
  exact h.2.2.2.2.1 target.symm

#print axioms commit_iff
#print axioms rejected_preserves
#print axioms noop_preserves
#print axioms saved_target
#print axioms saved_other
#print axioms inplace_old_snapshot_stale
end DocumentCommit
