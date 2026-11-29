import Nodetto.Freehand.Model

namespace Nodetto.Freehand

theorem pageModeOf_freehand_default :
    pageModeOf .freehand none = some .freehand := by
  rfl

theorem pageModeOf_freehand_selectable (kind : PageKind) (h : kind ≠ .cad3d) :
    pageModeOf kind (some .freehand) = some .freehand := by
  cases kind <;> simp_all [pageModeOf] <;> rfl

theorem pageModeOf_cad3d_locked (mode : Option PageMode) :
    pageModeOf .cad3d mode = some .cad3d := by
  rfl

theorem pageModeOf_non_cad3d_never_cad3d (kind : PageKind) (mode : Option PageMode)
    (h : kind ≠ .cad3d) :
    pageModeOf kind mode ≠ some .cad3d := by
  cases kind <;> simp_all [pageModeOf, dedicatedPageMode, kindPageMode] <;>
    split <;> simp_all <;> try rfl
  all_goals constructor
  all_goals try rfl
  all_goals cases mode with
    | none => decide
    | some m =>
      by_cases hm : m = .cad3d
      · subst m; decide
      · (try (split <;> simp_all)) <;> simp_all

private theorem n1 : isCadType "draw.sketch" = false := by
  simp [isCadType, String.startsWith_string_eq_false_iff]

private theorem n2 : isCadType "draw.freehand" = false := by
  simp [isCadType, String.startsWith_string_eq_false_iff]

theorem freehand_shapes_accepted_non_cad3d (kind : PageKind) (elemType : String)
    (hk : kind ≠ .cad3d) (ht : elemType = "draw.sketch" ∨ elemType = "draw.freehand") :
    pageAccepts kind elemType false = true := by
  rcases ht with rfl | rfl <;> cases kind <;> simp_all [pageAccepts, n1, n2] <;> rfl

theorem freehand_shapes_rejected_on_cad3d (elemType : String)
    (ht : elemType = "draw.sketch" ∨ elemType = "draw.freehand") :
    pageAccepts .cad3d elemType false = false := by
  rcases ht with rfl | rfl <;> simp [pageAccepts, n1, n2] <;> rfl

theorem freehand_page_rejects_cad (elemType : String) (isResource : Bool)
    (hcad : isCadType elemType = true) :
    pageAccepts .freehand elemType isResource = false := by
  simp [pageAccepts, hcad] <;> rfl


private def step (state : List (List Int) × List Int) (p : SketchPt) : List (List Int) × List Int :=
  let (runs, cur) := state
  if p.isBreak && !cur.isEmpty then (runs ++ [cur], [p.payload])
  else (runs, cur ++ [p.payload])

private theorem fold_flat (points : List SketchPt) (rs : List (List Int)) (cur : List Int) :
    let res := points.foldl step (rs, cur)
    res.1.flatten ++ res.2 = rs.flatten ++ cur ++ points.map SketchPt.payload := by
  induction points generalizing rs cur with
  | nil => simp
  | cons p ps ih =>
    simp only [List.foldl_cons, step]
    split <;> simp_all [List.flatten_append, List.append_assoc]

theorem strokePointRuns_flatten (points : List SketchPt) :
    (strokePointRuns points).flatten = points.map SketchPt.payload := by
  change (let (rs, cur) := points.foldl step ([], [])
    if cur.isEmpty then rs else rs ++ [cur]).flatten = _
  have h := fold_flat points [] []
  cases he : points.foldl step ([], []) with
  | mk rs cur =>
    simp only [he, Prod.fst, Prod.snd, List.nil_append] at h
    simp only [he]
    by_cases hc : cur = [] <;> simp_all [List.flatten_append]

theorem strokePointRuns_total_points (points : List SketchPt) :
    ((strokePointRuns points).map List.length).sum = points.length := by
  have h := congrArg List.length (strokePointRuns_flatten points)
  simpa [List.length_flatten] using h

private theorem fold_nonempty (points : List SketchPt) (rs : List (List Int)) (cur : List Int)
    (h : ∀ r ∈ rs, r ≠ []) :
    ∀ r ∈ (points.foldl step (rs, cur)).1, r ≠ [] := by
  induction points generalizing rs cur with
  | nil => simpa using h
  | cons p ps ih =>
    simp only [List.foldl_cons, step]
    split
    next hc =>
      have hc' : cur ≠ [] := by
        intro he
        subst cur
        simp at hc
      apply ih
      simp only [List.mem_append, List.mem_singleton]
      intro r hr
      rcases hr with hr | rfl
      · exact h r hr
      · exact hc'
    next hc => exact ih rs (cur ++ [p.payload]) h

theorem strokePointRuns_nonempty (points : List SketchPt) :
    ∀ r ∈ strokePointRuns points, r ≠ [] := by
  change ∀ r ∈ (let (rs, cur) := points.foldl step ([], [])
    if cur.isEmpty then rs else rs ++ [cur]), r ≠ []
  have h := fold_nonempty points [] [] (by simp)
  cases he : points.foldl step ([], []) with
  | mk rs cur =>
    simp only [he] at h
    by_cases hc : cur = []
    · simp_all
    · simp only [List.isEmpty_iff, hc, ↓reduceIte, List.mem_append, List.mem_singleton]
      intro r hr
      rcases hr with hr | rfl
      · exact h r hr
      · exact hc


private def joinStep (joined : List SketchPt) (run : List Int) : List SketchPt :=
    match run with
    | [] => joined
    | p :: rest => joined ++ [{ payload := p, isBreak := !joined.isEmpty }] ++
        rest.map (fun x => { payload := x, isBreak := false })

private theorem fold_join_head (runs : List (List Int)) (joined : List SketchPt)
    (h : ∀ p rest, joined = p :: rest → p.isBreak = false) :
    ∀ p rest, runs.foldl joinStep joined = p :: rest → p.isBreak = false := by
  induction runs generalizing joined with
  | nil => simpa using h
  | cons run runs ih =>
    simp only [List.foldl_cons]
    apply ih
    cases run with
    | nil => simpa [joinStep] using h
    | cons a as =>
      cases joined with
      | nil => simp [joinStep]
      | cons q qs =>
        simp only [joinStep, List.cons_append]
        intro p rest he
        cases he
        exact h q qs rfl

theorem joinRuns_no_leading_break (runs : List (List Int))
    (p : SketchPt) (rest : List SketchPt) (h : joinRuns runs = p :: rest) :
    p.isBreak = false := by
  change runs.foldl joinStep [] = p :: rest at h
  exact fold_join_head runs [] (by simp) p rest h


private theorem fold_false (xs : List Int) (rs : List (List Int)) (cur : List Int) :
    (xs.map (fun x => SketchPt.mk x false)).foldl step (rs, cur) = (rs, cur ++ xs) := by
  induction xs generalizing cur with
  | nil => simp
  | cons x xs ih =>
    simp only [List.map_cons, List.foldl_cons, step]
    simp only [Bool.false_and, Bool.false_eq_true, ↓reduceIte]
    rw [ih]
    simp [List.append_assoc]

private theorem join_append_fold (joined : List SketchPt) (rs : List (List Int))
    (cur : List Int) (x : Int) (xs : List Int)
    (hfold : joined.foldl step ([], []) = (rs, cur))
    (hempty : joined.isEmpty = cur.isEmpty) :
    (joinStep joined (x :: xs)).foldl step ([], []) =
      (if cur.isEmpty then rs else rs ++ [cur], x :: xs) := by
  simp only [joinStep, List.foldl_append, hfold, List.foldl_cons, List.foldl_nil, step]
  rw [hempty]
  cases cur with
  | nil => simp [fold_false]
  | cons c cs => simp [fold_false]

private def finish (state : List (List Int) × List Int) : List (List Int) :=
    if state.2.isEmpty then state.1 else state.1 ++ [state.2]

private theorem fold_join_roundtrip (runs : List (List Int)) (joined : List SketchPt)
    (rs : List (List Int)) (cur : List Int)
    (hfold : joined.foldl step ([], []) = (rs, cur))
    (hempty : joined.isEmpty = cur.isEmpty)
    (h : ∀ r ∈ runs, r ≠ []) :
    finish ((runs.foldl joinStep joined).foldl step ([], [])) = finish (rs, cur) ++ runs := by
  induction runs generalizing joined rs cur with
  | nil => simp [hfold]
  | cons run runs ih =>
    have hrun : run ≠ [] := h run (by simp)
    have htail : ∀ r ∈ runs, r ≠ [] := by
      intro r hr
      exact h r (by simp [hr])
    cases run with
    | nil => contradiction
    | cons x xs =>
      simp only [List.foldl_cons]
      have hfold' := join_append_fold joined rs cur x xs hfold hempty
      have hempty' : (joinStep joined (x :: xs)).isEmpty = (x :: xs).isEmpty := by
        cases joined <;> simp [joinStep]
      have hr := ih (joinStep joined (x :: xs)) (if cur.isEmpty then rs else rs ++ [cur])
        (x :: xs) hfold' hempty' htail
      rw [hr]
      cases cur <;> simp [finish, List.append_assoc]

theorem strokePointRuns_joinRuns (runs : List (List Int))
    (h : ∀ r ∈ runs, r ≠ []) :
    strokePointRuns (joinRuns runs) = runs := by
  change finish ((runs.foldl joinStep []).foldl step ([], [])) = runs
  simpa [finish] using fold_join_roundtrip runs [] [] [] rfl rfl h


private theorem bridge (x c : Int) (hc : 0 < c) : Int.tmod (Int.tmod x c + c) c = x % c := by
  have ha : (c.natAbs : Int) = c := Int.natAbs_of_nonneg (by omega)
  have hx := Int.emod_nonneg x (by omega : c ≠ 0)
  have hl := Int.emod_lt_of_pos x hc
  by_cases h : 0 ≤ x ∨ c ∣ x
  · rw [Int.tmod_eq_emod (a := x), if_pos h]
    change (x % c - (0 : Int) + c).tmod c = x % c
    simp only [Int.sub_zero]
    rw [Int.tmod_eq_emod_of_nonneg (by omega : 0 ≤ x % c + c)]
    simp
  · rw [Int.tmod_eq_emod (a := x), if_neg h, ha]
    have heq : x % c - c + c = x % c := by omega
    rw [heq, Int.tmod_eq_emod_of_nonneg hx, Int.emod_emod]

theorem phasePreservedDashOffset_bounds (oldOffset sStart cycle : Int) (hc : 0 < cycle) :
    0 ≤ phasePreservedDashOffset oldOffset sStart cycle ∧
      phasePreservedDashOffset oldOffset sStart cycle < cycle := by
  simp only [phasePreservedDashOffset, bridge _ _ hc]
  exact ⟨Int.emod_nonneg _ (by omega), Int.emod_lt_of_pos _ hc⟩

theorem phasePreservedDashOffset_compose (oldOffset s1 s2 cycle : Int) (hc : 0 < cycle) :
    phasePreservedDashOffset (phasePreservedDashOffset oldOffset s1 cycle) s2 cycle =
      phasePreservedDashOffset oldOffset (s1 + s2) cycle := by
  simp only [phasePreservedDashOffset, bridge _ _ hc]
  rw [Int.add_emod, Int.add_emod, Int.emod_emod]
  simp [Int.add_assoc]

theorem phasePreservedDashOffset_zero_shift (oldOffset cycle : Int)
    (hc : 0 < cycle) (hlo : 0 ≤ oldOffset) (hhi : oldOffset < cycle) :
    phasePreservedDashOffset oldOffset 0 cycle = oldOffset := by
  simp only [phasePreservedDashOffset, bridge _ _ hc, Int.add_zero]
  exact Int.emod_eq_of_lt hlo hhi

theorem phasePreservedDashOffset_cycle_multiple (oldOffset sStart k cycle : Int)
    (hc : 0 < cycle) :
    phasePreservedDashOffset oldOffset (sStart + k * cycle) cycle =
      phasePreservedDashOffset oldOffset sStart cycle := by
  simp only [phasePreservedDashOffset, bridge _ _ hc]
  rw [← Int.add_assoc, Int.add_mul_emod_self_right]

private theorem stroke_not_split : (EraserMode.stroke == EraserMode.split) = false := by decide
private theorem split_not_stroke : (EraserMode.split == EraserMode.stroke) = false := by decide
private theorem split_eq_split : (EraserMode.split == EraserMode.split) = true := by decide

theorem sketchErase_wholeStroke_always_allowed (currentTotal nextTotal erased : Nat) :
    decideSketchErase .stroke true currentTotal nextTotal erased = .updateSketch erased := by
  simp [decideSketchErase, decideFreehandErase, stroke_not_split, split_not_stroke, split_eq_split, SketchEraseDecision.commandCount]

theorem sketchErase_split_succeeds_iff (currentTotal nextTotal erased : Nat) :
    decideSketchErase .split true currentTotal nextTotal erased = .updateSketch erased ↔
      nextTotal ≤ max maxSketchPoints currentTotal := by
  simp [decideSketchErase, decideFreehandErase, stroke_not_split, split_not_stroke, split_eq_split, SketchEraseDecision.commandCount]

theorem sketchErase_split_rejects_atomic (currentTotal nextTotal erased : Nat)
    (h : nextTotal > max maxSketchPoints currentTotal) :
    decideSketchErase .split true currentTotal nextTotal erased = .rejected .capacity ∧
      (decideSketchErase .split true currentTotal nextTotal erased).commandCount = 0 := by
  simp [decideSketchErase, decideFreehandErase, stroke_not_split, split_not_stroke, split_eq_split, SketchEraseDecision.commandCount, h]

theorem freehandErase_zero_runs_deletes (mode : EraserMode)
    (hasCascadingReferrers : Bool) (maxRunPoints : Nat) :
    decideFreehandErase mode true 0 hasCascadingReferrers maxRunPoints = .deleteOriginal := by
  cases mode <;> simp [stroke_not_split, split_not_stroke, split_eq_split, decideFreehandErase]

theorem freehandErase_one_run_updates_in_place
    (hasCascadingReferrers : Bool) (maxRunPoints : Nat)
    (hcap : maxRunPoints ≤ maxPathPoints) :
    decideFreehandErase .split true 1 hasCascadingReferrers maxRunPoints = .updateInPlace := by
  simp [decideSketchErase, decideFreehandErase, stroke_not_split, split_not_stroke, split_eq_split, SketchEraseDecision.commandCount, hcap]

theorem freehandErase_multi_run_refs_rejects_atomic
    (survivingRuns maxRunPoints : Nat) (hge : 2 ≤ survivingRuns) :
    decideFreehandErase .split true survivingRuns true maxRunPoints = .rejected .hasReferences ∧
      (decideFreehandErase .split true survivingRuns true maxRunPoints).commandCount = 0 := by
  have h0 : survivingRuns ≠ 0 := by omega
  have h1 : survivingRuns ≠ 1 := by omega
  simp [h0, h1, stroke_not_split, split_not_stroke, split_eq_split, decideFreehandErase, FreehandEraseDecision.commandCount, hge] <;> omega

theorem freehandErase_multi_run_no_refs_splits
    (survivingRuns maxRunPoints : Nat) (hge : 2 ≤ survivingRuns)
    (hcap : maxRunPoints ≤ maxPathPoints) :
    decideFreehandErase .split true survivingRuns false maxRunPoints =
      .splitKeepOriginal (survivingRuns - 1) := by
  have h0 : survivingRuns ≠ 0 := by omega
  have h1 : survivingRuns ≠ 1 := by omega
  simp [h0, h1, stroke_not_split, split_not_stroke, split_eq_split, decideFreehandErase, FreehandEraseDecision.commandCount, FreehandEraseDecision.runSlots, FreehandEraseDecision.erasedCount, hge, hcap] <;> omega

theorem freehandErase_split_run_slots
    (survivingRuns maxRunPoints : Nat) (hge : 2 ≤ survivingRuns)
    (hcap : maxRunPoints ≤ maxPathPoints) :
    (decideFreehandErase .split true survivingRuns false maxRunPoints).runSlots =
      .original :: (List.range (survivingRuns - 1)).map RunIdSlot.fresh ∧
      (decideFreehandErase .split true survivingRuns false maxRunPoints).erasedCount = 1 := by
  rw [freehandErase_multi_run_no_refs_splits survivingRuns maxRunPoints hge hcap]
  constructor <;> rfl

end Nodetto.Freehand
