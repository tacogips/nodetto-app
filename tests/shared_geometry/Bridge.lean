-- Checked with the pinned Model.lean and Geometry.lean by check_shared_geometry.py.
namespace Nodetto.Overlap
open Emaki.Diagram

theorem overlap_shared (a b : Box) :
    overlaps a b = true ↔ ivOverlap a.minX a.maxX b.minX b.maxX ∧
      ivOverlap a.minY a.maxY b.minY b.maxY := by
  simp [overlaps, ivOverlap, and_assoc]

theorem overlap_witness (a b : Box) (ax : a.minX ≤ a.maxX) (ay : a.minY ≤ a.maxY)
    (bx : b.minX ≤ b.maxX) (byy : b.minY ≤ b.maxY) :
    overlaps a b = true ↔ ∃ x y,
      (inIv a.minX a.maxX x ∧ inIv a.minY a.maxY y) ∧
      (inIv b.minX b.maxX x ∧ inIv b.minY b.maxY y) :=
  (overlap_shared a b).trans (boxOverlap_iff _ _ _ _ _ _ _ _ ax bx ay byy)

def picks (a : Box) (x y : Int) : Prop :=
  hitAxis a.minX a.maxX x ∧ hitAxis a.minY a.maxY y

theorem picked_is_candidate (a : Box) (x y : Int) (h : picks a x y) :
    overlaps a ⟨x,y,x,y⟩ = true := by
  apply (overlap_shared _ _).mpr
  simp [picks, hitAxis, ivOverlap] at *
  omega

theorem seam_exclusive (a b : Box) (seam : a.maxX = b.minX) (x y : Int) :
    ¬(picks a x y ∧ picks b x y) := by
  intro h
  exact disjoint_at_seam a.minX b.minX b.maxX x ⟨seam ▸ h.1.1, h.2.1⟩
end Nodetto.Overlap
