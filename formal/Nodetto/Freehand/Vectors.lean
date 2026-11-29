import Nodetto.Freehand.Model
import Nodetto.Json

open Nodetto.Freehand Nodetto.Json
private def n (x : Int) : Value := .num x
private def s (x : String) : Value := ofAscii x
private def b (x : Bool) : Value := .bool x
private def obj (xs : List (String × Value)) : Value := .obj xs
private def arr (xs : List Value) : Value := .arr xs

private def kinds : List (PageKind × String) :=
  [(.freeform,"freeform"),(.erd,"erd"),(.uml,"uml"),(.sequence,"sequence"),
   (.state,"state"),(.flowchart,"flowchart"),(.architecture,"architecture"),
   (.bpmn,"bpmn"),(.breadboard,"breadboard"),(.pcb,"pcb"),(.freehand,"freehand"),(.cad3d,"cad3d")]
private def modes : List (Option PageMode × Value) :=
  [(none,.null),(some .freehand,s "freehand"),(some .cad3d,s "cad3d"),
   (some .flow,s "flow"),(some .bpmn,s "bpmn"),(some .all,s "all"),(some .umlClass,s "class")]
private def modeJson : Option PageMode → Value
  | none => .null
  | some m => s (match m with
    | .flow => "flow" | .freehand => "freehand" | .app => "app" | .web => "web"
    | .erd => "erd" | .umlClass => "class" | .component => "component" | .usecase => "usecase"
    | .sequence => "sequence" | .state => "state" | .flowchart => "flowchart" | .bpmn => "bpmn"
    | .breadboard => "breadboard" | .pcb => "pcb" | .cad3d => "cad3d" | .all => "all")
private def pageCases : List (String × Value × Value) :=
  kinds.flatMap fun (k, name) => modes.map fun (m, mj) =>
    ("pageModeOf", obj [("kind",s name),("mode",mj)], ok (modeJson (pageModeOf k m)))
private def acceptCases : List (String × Value × Value) :=
  let types := [("draw.sketch",false),("draw.freehand",false),("cad.sketch",false),
    ("cad.extrude",false),("design.token",true),("node.generic",false)]
  kinds.flatMap fun (k, name) => types.map fun (t, r) =>
    ("pageAccepts",obj [("kind",s name),("type",s t),("isResource",b r)],ok (b (pageAccepts k t r)))
private def ptJson (p : SketchPt) : Value := obj [("payload",n p.payload),("break",b p.isBreak)]
private def intList (xs : List Int) : Value := arr (xs.map n)
private def points (i : Nat) : List SketchPt :=
  (List.range (i % 7)).map fun j =>
    { payload := Int.ofNat (lcg (i * 11 + j) % 101), isBreak := lcg (i + j * 13) % 3 == 0 }
private def strokeVector (ps : List SketchPt) : String × Value × Value :=
  ("strokePointRuns",obj [("points",arr (ps.map ptJson))],ok (arr ((strokePointRuns ps).map intList)))
private def strokeCase (i : Nat) : String × Value × Value := strokeVector (points i)
private def consecutiveCases : List (String × Value × Value) :=
  [strokeVector [{payload := 1, isBreak := true}, {payload := 2, isBreak := true}, {payload := 3, isBreak := false}],
   strokeVector [{payload := 4, isBreak := false}, {payload := 5, isBreak := true}, {payload := 6, isBreak := true}, {payload := 7, isBreak := false}],
   strokeVector [{payload := 8, isBreak := true}, {payload := 9, isBreak := true}]]
private def runs (i : Nat) : List (List Int) :=
  (List.range (i % 5)).map fun j =>
    (List.range (lcg (i + j) % 4)).map fun k => Int.ofNat (lcg (i * 17 + j * 7 + k) % 101)
private def joinCase (i : Nat) : String × Value × Value :=
  let rs := if i == 1 then [[],[1,2]] else runs i
  ("joinRuns",obj [("runs",arr (rs.map intList))],ok (arr ((joinRuns rs).map ptJson)))
private def phaseCase (i : Nat) : String × Value × Value :=
  let old : Int := if i == 0 then 9007199254740991 else if i == 1 then -9007199254740991 else if i == 2 then 0 else if i == 3 then -2048 else Int.ofNat (i * 317) - 7000
  let shift : Int := if i < 4 then 0 else Int.ofNat (i * 97) - 2000
  let cycle : Int := if i < 2 then 4503599627370496 else if i < 4 then 1024 else Int.ofNat (i % 9 + 1) * 1024
  ("phasePreservedDashOffset",obj [("oldOffsetScaled",n old),("sStartScaled",n shift),
    ("cycleScaled",n cycle),("scale",n 1024)],ok (n (phasePreservedDashOffset old shift cycle)))
private def rejection : EraseRejection → Value
  | .capacity => s "capacity" | .hasReferences => s "has-references"
private def sketchCase (i : Nat) : String × Value × Value :=
  let split := i % 3 != 0
  let changed := i % 7 != 0
  let current := [2, 19998, 20000, 20002, 20004][i % 5]!
  let erased := if changed then 1 else 0
  let next := if !changed then current else if !split then current - 2
    else if i % 3 == 1 then current + 2 else if i % 2 == 0 then current else current - 2
  let d := decideSketchErase (if split then .split else .stroke) changed current next erased
  let (kind, rej) := match d with
    | .noop => ("noop", Value.null) | .updateSketch _ => ("updateSketch", Value.null)
    | .rejected r => ("rejected", rejection r)
  let erasedOut := match d with | .updateSketch e => e | _ => 0
  ("decideSketchErase",obj [("splitMode",b split),("changed",b changed),("currentTotal",n current),
    ("nextTotal",n next),("erased",n erased)],ok (obj [("kind",s kind),
    ("commandCount",n d.commandCount),("erased",n erasedOut),("rejected",rej)]))
private def slotJson : RunIdSlot → Value
  | .original => s "original" | .fresh i => s ("fresh:" ++ toString i)
private def freehandCase (i : Nat) : String × Value × Value :=
  let split := i % 2 == 0
  let hit := i % 11 != 0
  let count := (i / 2) % 6
  let refs := (i / 12) % 2 == 1
  let size := if (i / 24) % 2 == 0 then 2 else 20001
  let d := decideFreehandErase (if split then .split else .stroke) hit count refs size
  let (kind, created, rej) := match d with
    | .noop => ("noop",0,Value.null) | .deleteOriginal => ("deleteOriginal",0,Value.null)
    | .updateInPlace => ("updateInPlace",0,Value.null)
    | .splitKeepOriginal c => ("splitKeepOriginal",c,Value.null)
    | .rejected r => ("rejected",0,rejection r)
  ("decideFreehandErase",obj [("splitMode",b split),("hit",b hit),("survivingRuns",n count),
    ("hasCascadingReferrers",b refs),("maxRunPoints",n size)],ok (obj [("kind",s kind),
    ("commandCount",n d.commandCount),("erased",n d.erasedCount),("createdCount",n created),
    ("runSlots",arr (d.runSlots.map slotJson)),("rejected",rej)]))

def main : IO Unit := do
  let cases := pageCases ++ acceptCases ++ (List.range 28).map strokeCase ++ consecutiveCases ++
    (List.range 28).map joinCase ++ (List.range 48).map phaseCase ++
    (List.range 35).map sketchCase ++ (List.range 96).map freehandCase
  IO.print (document "freehand" ["packages/ir/src/types.ts", "packages/ir/src/page-content.ts",
    "packages/core/src/shapes/sketch.ts", "packages/core/src/freehand/eraser.ts"]
    "formal/Nodetto/Freehand/Vectors.lean" cases)
