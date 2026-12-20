import Std

namespace Page
abbrev Id := Nat
abbrev Pages := Id → Option Int

def select (pages : Pages) (id : Id) : Option Int := pages id

def update (pages : Pages) (id : Id) (value : Int) (accept : Bool) : Pages :=
  if accept then fun other => if other = id then some value else pages other else pages

structure Record where
  id : Id
  page : Id
  deriving DecidableEq

structure Scene where
  nodes : List Record
  connectors : List Record

def project (nodes connectors : List Record) (page : Id) : Scene :=
  { nodes := nodes.filter (fun record => record.page == page)
    connectors := connectors.filter (fun record => record.page == page) }

theorem projected_node_membership (nodes connectors : List Record) (page : Id) (record : Record) :
    record ∈ (project nodes connectors page).nodes ↔ record ∈ nodes ∧ record.page = page := by
  simp [project]

theorem projected_connector_membership (nodes connectors : List Record) (page : Id) (record : Record) :
    record ∈ (project nodes connectors page).connectors ↔ record ∈ connectors ∧ record.page = page := by
  simp [project]

theorem accepted_target (pages : Pages) (id : Id) (value : Int) :
    update pages id value true id = some value := by simp [update]

theorem accepted_only_target (pages : Pages) (id other : Id) (value : Int)
    (h : other ≠ id) : update pages id value true other = pages other := by
  simp [update, h]

theorem refusal_preserves (pages : Pages) (id : Id) (value : Int) :
    update pages id value false = pages := rfl

def cancel (pages : Pages) : Pages := pages

theorem cancel_preserves (pages : Pages) : cancel pages = pages := rfl
end Page
