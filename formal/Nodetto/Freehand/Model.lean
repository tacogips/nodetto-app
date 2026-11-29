namespace Nodetto.Freehand

inductive PageKind where
  | freeform | erd | uml | sequence | state | flowchart
  | architecture | bpmn | breadboard | pcb | freehand | cad3d
  deriving Repr, BEq, DecidableEq

inductive PageMode where
  | flow | freehand | app | web | erd | umlClass | component | usecase
  | sequence | state | flowchart | bpmn | breadboard | pcb | cad3d | all
  deriving Repr, BEq, DecidableEq

/-- Mirrors packages/ir/src/types.ts pageModeOf. -/
def dedicatedPageMode : PageKind → Option PageMode
  | .bpmn => some .bpmn | .breadboard => some .breadboard
  | .pcb => some .pcb | .cad3d => some .cad3d | _ => none

/-- Mirrors packages/ir/src/types.ts pageModeOf. -/
def kindPageMode : PageKind → Option PageMode
  | .freehand => some .freehand | .erd => some .erd | .uml => some .umlClass
  | .sequence => some .sequence | .state => some .state | .flowchart => some .flowchart
  | _ => none

/-- Mirrors packages/ir/src/types.ts pageModeOf. -/
def pageModeOf (kind : PageKind) (mode : Option PageMode) : Option PageMode :=
  if kind == .cad3d then some .cad3d
  else if mode == some .freehand then some .freehand
  else (dedicatedPageMode kind).orElse fun _ =>
    (if mode == some .cad3d then none else mode).orElse fun _ => kindPageMode kind

/-- Mirrors packages/ir/src/page-content.ts pageAcceptsElementType. -/
def isCadType (elemType : String) : Bool := elemType.startsWith "cad."

/-- Mirrors packages/ir/src/page-content.ts pageAcceptsElementType. -/
def pageAccepts (kind : PageKind) (elemType : String) (isResource : Bool) : Bool :=
  if isCadType elemType then kind == .cad3d
  else if kind != .cad3d then true else isResource

structure SketchPt where
  payload : Int
  isBreak : Bool
  deriving Repr, BEq, DecidableEq

/-- Mirrors packages/core/src/shapes/sketch.ts strokePointRuns. -/
def strokePointRuns (points : List SketchPt) : List (List Int) :=
  let (runs, cur) := points.foldl (fun (state : List (List Int) × List Int) p =>
    let (runs, cur) := state
    if p.isBreak && !cur.isEmpty then (runs ++ [cur], [p.payload])
    else (runs, cur ++ [p.payload])) ([], [])
  if cur.isEmpty then runs else runs ++ [cur]

/-- Mirrors packages/core/src/freehand/eraser.ts joinSketchPointRuns. -/
def joinRuns (runs : List (List Int)) : List SketchPt :=
  runs.foldl (fun joined run =>
    match run with
    | [] => joined
    | p :: rest => joined ++ [{ payload := p, isBreak := !joined.isEmpty }] ++
        rest.map (fun x => { payload := x, isBreak := false })) []

/-- Mirrors packages/core/src/freehand/eraser.ts phasePreservedDashOffset. -/
def phasePreservedDashOffset (oldOffset sStart cycle : Int) : Int :=
  Int.tmod (Int.tmod (oldOffset + sStart) cycle + cycle) cycle

def maxSketchPoints : Nat := 20000
def maxPathPoints : Nat := 20000

inductive EraserMode where
  | stroke | split
  deriving Repr, BEq, DecidableEq
inductive EraseRejection where
  | capacity | hasReferences
  deriving Repr, BEq, DecidableEq
inductive SketchEraseDecision where
  | noop | updateSketch (erased : Nat) | rejected (reason : EraseRejection)
  deriving Repr, BEq, DecidableEq

def SketchEraseDecision.commandCount : SketchEraseDecision → Nat
  | .updateSketch _ => 1 | _ => 0

/-- Mirrors packages/core/src/freehand/eraser.ts planSketchElement. -/
def decideSketchErase (mode : EraserMode) (changed : Bool)
    (currentTotal nextTotal erased : Nat) : SketchEraseDecision :=
  if !changed then .noop
  else if mode == .split && nextTotal > max maxSketchPoints currentTotal then .rejected .capacity
  else .updateSketch erased

inductive FreehandEraseDecision where
  | noop | deleteOriginal | updateInPlace | splitKeepOriginal (createdCount : Nat)
  | rejected (reason : EraseRejection)
  deriving Repr, BEq, DecidableEq

def FreehandEraseDecision.commandCount : FreehandEraseDecision → Nat
  | .noop => 0 | .deleteOriginal => 1 | .updateInPlace => 2
  | .splitKeepOriginal createdCount => 2 + createdCount | .rejected _ => 0

def FreehandEraseDecision.erasedCount : FreehandEraseDecision → Nat
  | .noop => 0 | .deleteOriginal => 1 | .updateInPlace => 1
  | .splitKeepOriginal _ => 1 | .rejected _ => 0

inductive RunIdSlot where
  | original | fresh (index : Nat)
  deriving Repr, BEq, DecidableEq

def FreehandEraseDecision.runSlots : FreehandEraseDecision → List RunIdSlot
  | .updateInPlace => [.original]
  | .splitKeepOriginal createdCount => .original :: (List.range createdCount).map RunIdSlot.fresh
  | _ => []

/-- Mirrors packages/core/src/freehand/eraser.ts planFreehandElement. -/
def decideFreehandErase (mode : EraserMode) (hit : Bool) (survivingRuns : Nat)
    (hasCascadingReferrers : Bool) (maxRunPoints : Nat) : FreehandEraseDecision :=
  if !hit then .noop
  else if mode == .stroke || survivingRuns == 0 then .deleteOriginal
  else if survivingRuns ≥ 2 && hasCascadingReferrers then .rejected .hasReferences
  else if maxRunPoints > maxPathPoints then .rejected .capacity
  else if survivingRuns == 1 then .updateInPlace
  else .splitKeepOriginal (survivingRuns - 1)

end Nodetto.Freehand
