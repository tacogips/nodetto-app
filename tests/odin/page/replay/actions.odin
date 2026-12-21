package main

import "core:os"
import editor "../../../../odin/editor"
import q "../../../../vendor/gekko/vendor/raven/quint-odin"

// Apply one decoded trace action to the same controller used by the host.
// The returned result is observed by the replay's state comparison.
session_apply :: proc(session: ^Session, action: q.Row) -> (result: string, valid: bool) {
 op, ok := action["op"].(string)
 if !ok {return}
 controller := &session.controller
 switch op {
 case "init":
  return "init", true
 case "begin", "move", "release":
  x, xok := q.integer(action["x"])
  y, yok := q.integer(action["y"])
  if !xok || !yok {return}
  point := [2]f64{f64(x), f64(y)}
  accepted := false
  // The single-node model has no brush: movement on an empty press is rejected.
  node := controller.gesture == .Move
  switch op {
  case "begin": accepted = editor.page_begin(controller, point)
  case "move": accepted = editor.page_move(controller, point) && node
  case "release": accepted = editor.page_release(controller, point) && node
  }
  // The model has no brush, so an empty press ends where it began.
  if op == "begin" && !accepted && controller.gesture == .Brush {editor.page_cancel(controller)}
  if accepted {return "ok", true}
  return "rejected", true
 case "focus":
  event, eok := action["event"].(string)
  if !eok {return}
  switch event {
  case "focus": editor.page_focus(controller)
  case "blur": editor.page_blur(controller)
  case: return
  }
  return "ok", true
 case "undo", "redo":
  accepted := false
  if op == "undo" {accepted = editor.page_undo(controller)} else {accepted = editor.page_redo(controller)}
  if accepted {return "ok", true}
  return "rejected", true
 case "save":
  outcome, ook := action["event"].(string)
  if !ook {return}
  if outcome != "saved" && outcome != "stale" && outcome != "failed" && outcome != "postcommit_failed" {return}
  if !controller.focused || editor.page_captured(controller) {return "rejected", true}
  probe := ""
  if outcome == "failed" {probe = "fail_publish"}
  if outcome == "postcommit_failed" {probe = "postcommit_recheck_fail"}
  if len(probe) > 0 && os.set_env("NODETTO_DOCUMENT_PROBE", probe) != nil {return}
  identity := session.source.identity
  if outcome == "stale" {session.source.identity.st_ino = 0}
  saved := session_save(session)
  if outcome == "stale" {session.source.identity = identity}
  if len(probe) > 0 && !os.unset_env("NODETTO_DOCUMENT_PROBE") {return}
  #partial switch saved {
  case .Saved: return "saved", true
  case .Unchanged: return "unchanged", true
  case .Stale: return "stale", true
  case .Publish_Failed: return "failed", true
  case .Postcommit_Failed: return "postcommit_failed", true
  case: return
  }
 case: return
 }
}
