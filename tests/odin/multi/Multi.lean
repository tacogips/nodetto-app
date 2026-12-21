import Std

/-!
Selected-set translation, cancellation and bounded batch history.

The model is over arbitrary identifier predicates and arbitrary pages. It covers
the discrete logic of the native page controller. Floating point rounding, token
byte patching and rendering are covered by the Odin replay and native checks.
-/
namespace Multi

abbrev Id := Nat
abbrev Pos := Int × Int
abbrev Page := Id → Option Pos
abbrev Doc := Nat → Page

def shift (d : Int × Int) (p : Pos) : Pos := (p.1 + d.1, p.2 + d.2)

/-- The correct translation: only identifiers in the selected set move. -/
def move (sel : Id → Bool) (d : Int × Int) (pg : Page) : Page :=
  fun i => if sel i then (pg i).map (shift d) else pg i

/-- A defective variant that also moves outsiders. -/
def badMove (_sel : Id → Bool) (d : Int × Int) (pg : Page) : Page :=
  fun i => (pg i).map (shift d)

/-- Move on one page of a document and leave every other page alone. -/
def moveOn (p : Nat) (sel : Id → Bool) (d : Int × Int) (doc : Doc) : Doc :=
  fun q => if q = p then move sel d (doc q) else doc q

theorem selected_moves (sel : Id → Bool) (d : Int × Int) (pg : Page) (i : Id)
    (h : sel i = true) : move sel d pg i = (pg i).map (shift d) := by
  simp [move, h]

theorem outsider_preserved (sel : Id → Bool) (d : Int × Int) (pg : Page) (i : Id)
    (h : sel i = false) : move sel d pg i = pg i := by
  simp [move, h]

theorem other_pages_preserved (p q : Nat) (sel : Id → Bool) (d : Int × Int) (doc : Doc)
    (h : q ≠ p) : moveOn p sel d doc q = doc q := by
  simp [moveOn, h]

theorem same_page_selected (p : Nat) (sel : Id → Bool) (d : Int × Int) (doc : Doc) (i : Id)
    (h : sel i = true) : moveOn p sel d doc p i = ((doc p) i).map (shift d) := by
  simp [moveOn, move, h]

theorem absent_stays_absent (sel : Id → Bool) (d : Int × Int) (pg : Page) (i : Id)
    (h : pg i = none) : move sel d pg i = none := by
  simp [move, h]

/-- Negative control: the defective variant moves an outsider at a concrete point. -/
theorem bad_move_moves_outsider :
    badMove (fun _ => false) (1, 0) (fun _ => some (0, 0)) 0 ≠ (fun _ : Id => some ((0 : Int), (0 : Int))) 0 := by
  decide

/-- The correct translation keeps the same outsider in place. -/
theorem good_move_keeps_outsider :
    move (fun _ => false) (1, 0) (fun _ => some (0, 0)) 0 = (fun _ : Id => some ((0 : Int), (0 : Int))) 0 := by
  decide

/-- Shift toggles the pressed identifier once, before origins are frozen. -/
def toggle (sel : Id → Bool) (id : Id) : Id → Bool :=
  fun i => if i = id then !sel i else sel i

theorem toggle_involutive (sel : Id → Bool) (id : Id) : toggle (toggle sel id) id = sel := by
  funext i
  by_cases h : i = id
  · subst h
    simp [toggle]
  · simp [toggle, h]

theorem removed_member_does_not_move (sel : Id → Bool) (d : Int × Int) (pg : Page) (id : Id)
    (h : sel id = true) : move (toggle sel id) d pg id = pg id := by
  simp [move, toggle, h]

theorem added_member_moves (sel : Id → Bool) (d : Int × Int) (pg : Page) (id : Id)
    (h : sel id = false) : move (toggle sel id) d pg id = (pg id).map (shift d) := by
  simp [move, toggle, h]

/-! Bounded history. Entries are whole batches, so partial updates cannot be stored. -/

structure Hist (α : Type) where
  past : List α
  future : List α
  limit : Nat
  deriving DecidableEq

def push {α : Type} (h : Hist α) (e : α) : Hist α :=
  { h with past := (e :: h.past).take h.limit, future := [] }

def undo {α : Type} (h : Hist α) : Option (α × Hist α) :=
  match h.past with
  | [] => none
  | e :: r => some (e, { h with past := r, future := e :: h.future })

def redo {α : Type} (h : Hist α) : Option (α × Hist α) :=
  match h.future with
  | [] => none
  | e :: r => some (e, { h with past := e :: h.past, future := r })

theorem push_bounded {α : Type} (h : Hist α) (e : α) : (push h e).past.length ≤ h.limit := by
  show ((e :: h.past).take h.limit).length ≤ h.limit
  rw [List.length_take]
  omega

theorem push_clears_redo {α : Type} (h : Hist α) (e : α) : (push h e).future = [] := rfl

theorem push_zero_retains_nothing {α : Type} (past future : List α) (e : α) :
    (push ⟨past, future, 0⟩ e).past = [] := by
  simp [push]

theorem push_keeps_newest {α : Type} (past future : List α) (n : Nat) (e : α) :
    (push ⟨past, future, n + 1⟩ e).past.head? = some e := by
  first
    | rfl
    | simp [push]

theorem undo_then_redo {α : Type} (e : α) (r f : List α) (n : Nat) :
    (undo ⟨e :: r, f, n⟩).map (fun x => redo x.2) = some (some (e, (⟨e :: r, f, n⟩ : Hist α))) := rfl

/-- Negative control: pushing on cancellation changes a concrete history. -/
theorem push_on_cancel_changes_history :
    push (⟨[], [], 1⟩ : Hist Nat) 0 ≠ ⟨[], [], 1⟩ := by
  decide

/-! Committed state, previews and cancellation. -/

structure State where
  doc : Doc
  hist : Hist (Doc × Doc)

structure Session where
  committed : State
  preview : Option Doc

/-- A failed candidate or an unchanged one leaves the committed state exactly. -/
def commit (s : State) (candidate : Option Doc) (changed : Bool) : State :=
  match candidate with
  | none => s
  | some d => if changed then { doc := d, hist := push s.hist (s.doc, d) } else s

def cancel (s : Session) : Session := { s with preview := none }

def setPreview (s : Session) (d : Doc) : Session := { s with preview := some d }

theorem cancel_preserves_committed (s : Session) : (cancel s).committed = s.committed := rfl

theorem preview_never_commits (s : Session) (d : Doc) : (setPreview s d).committed = s.committed := rfl

theorem failed_batch_identity (s : State) (changed : Bool) : commit s none changed = s := rfl

theorem unchanged_batch_identity (s : State) (d : Doc) : commit s (some d) false = s := rfl

theorem changed_batch_pushes_once (s : State) (d : Doc) :
    (commit s (some d) true).hist = push s.hist (s.doc, d) := rfl

theorem changed_batch_publishes (s : State) (d : Doc) : (commit s (some d) true).doc = d := rfl

def undoS (s : State) : State :=
  match s.hist.past with
  | [] => s
  | e :: r => { doc := e.1, hist := { s.hist with past := r, future := e :: s.hist.future } }

def redoS (s : State) : State :=
  match s.hist.future with
  | [] => s
  | e :: r => { doc := e.2, hist := { s.hist with past := e :: s.hist.past, future := r } }

/-- With room for an entry a whole batch undoes to the exact earlier document. -/
theorem undo_restores_batch (s : State) (d : Doc) (n : Nat) (h : s.hist.limit = n + 1) :
    (undoS (commit s (some d) true)).doc = s.doc := by
  simp [commit, undoS, push, h]

theorem redo_republishes_batch (s : State) (d : Doc) (n : Nat) (h : s.hist.limit = n + 1) :
    (redoS (undoS (commit s (some d) true))).doc = d := by
  simp [commit, undoS, redoS, push, h]

end Multi
