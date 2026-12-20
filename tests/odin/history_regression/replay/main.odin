#+feature dynamic-literals
package main

import "base:runtime"
import "core:encoding/json"
import "core:math"
import "core:os"
import ed "../../../../odin/editor"
import q "../../../../vendor/gekko/vendor/raven/quint-odin"

Gate :: struct {inner: runtime.Allocator, denied: bool, calls: int}

allocate :: proc(data: rawptr, mode: runtime.Allocator_Mode, size, alignment: int,
                 old: rawptr, old_size: int, loc := #caller_location) -> ([]byte, runtime.Allocator_Error) {
	g := (^Gate)(data)
	#partial switch mode {
	case .Alloc, .Alloc_Non_Zeroed, .Resize, .Resize_Non_Zeroed:
		g.calls += 1
		if g.denied {return nil, .Out_Of_Memory}
	}
	return g.inner.procedure(g.inner.data, mode, size, alignment, old, old_size, loc)
}

State :: struct {editor: ed.Editor, gate: Gate, result: ed.Result, ready: bool}

start :: proc(s: ^State, row: q.Row) -> bool {
	if s.ready {return false}
	s.gate.inner = context.allocator
	s.editor = ed.init({procedure=allocate, data=&s.gate}, ed.DEFAULT_HISTORY_LIMIT)
	s.ready = true
	return true
}

event :: proc(s: ^State, row: q.Row) -> bool {
	k := row["op"].(string)
	arg, ok := q.integer(row["arg"])
	deny, valid := row["denied"].(bool)
	if !s.ready || !ok || !valid {return false}
	e := &s.editor
	s.gate.denied, s.gate.calls = deny, 0
	s.result = {}
	scale := f64(e.ticks)/100
	origin := e.document.origins[0]
	p := e.press + [2]f64{(f64(arg)-origin.x)*scale,0}
	need := k == "up" && e.dragging && abs(f64(arg)-origin.x) > 1e-8 &&
	        e.history.cursor < e.history.limit && e.history.cursor == len(e.history.slots)
	displaced := e.dragging && e.preview != e.original
	switch k {
	case "limit":
		if !ed.set_history_limit(e,int(arg)) {return false}
	case "down":
		if !ed.begin(e, (origin + e.offset + [2]f64{10,10})*scale) {return false}
	case "up", "invalid_up":
		if k == "invalid_up" {p.x = math.QNAN_F64}
		s.result = ed.finish(e,p)
		if s.result.redraw != (s.result.outcome == .Applied || displaced) {return false}
	case "move":
		if ed.move(e,p) != e.dragging {return false}
	case "blur":
		// This projection models blur followed by refocus without a new press.
		ed.blur(e)
		if e.focused || e.dragging {return false}
		ed.focus(e)
	case "undo", "redo":
		s.result = ed.travel(e,.Undo if k == "undo" else .Redo)
		if s.result.redraw != (s.result.outcome == .Applied || displaced) {return false}
	case "zoom":
		before := e.ticks
		if ed.zoom(e,{74,0},int(arg)) && e.ticks != before {s.result.outcome = .Applied}
	case: return false
	}
	return s.gate.calls == (1 if need else 0)
}

same :: proc(v: json.Value, x: f64) -> bool {
	n, ok := q.integer(v)
	return ok && abs(f64(n)-x) < 1e-8
}

matches :: proc(s: ^State, row: q.Row) -> bool {
	e := &s.editor
	scene, ok := row["scene"].(q.Row)
	camera, cam := row["camera"].(q.Row)
	if !ok || !cam {return false}
	h := &e.history
	xs, list := scene["timeline"].(json.Array)
	active, valid := scene["active"].(bool)
	status, str := row["status"].(string)
	names := [ed.Outcome]string{.No_Change="unchanged",.Applied="applied",
	                            .Invalid_Input="invalid",.Out_Of_Memory="out_of_memory"}
	if !same(row["limit"],f64(h.limit)) || !list || !valid || !str || status != names[s.result.outcome] ||
	   active != e.dragging || len(xs) != h.count+1 || !same(scene["cursor"],f64(h.cursor)) ||
	   !same(scene["capacity"],f64(len(h.slots))) || !same(camera["ticks"],f64(e.ticks)) ||
	   abs(74*100/f64(e.ticks)-e.offset.x-74) > 1e-8 {return false}
	for i in 0..<h.count {
		entry := ed.entry_at(h, i)
		if !same(xs[i],entry.before.origins[0].x) || !same(xs[i+1],entry.after.origins[0].x) {return false}
	}
	a,b := ed.ports(e)
	return same(xs[h.cursor],e.document.origins[0].x) && same(scene["visible"],ed.visible_origin(e,0).x) &&
	       same(row["port"],a.x) && a.y == 130 && b == [2]f64{360,130}
}

main :: proc() {
	if len(os.args) < 2 {os.exit(2)}
	model := q.Model(State){selector="op", matches=matches, actions={
		"limit"=event,"init"=start,"down"=event,"up"=event,"invalid_up"=event,"move"=event,
		"blur"=event,"zoom"=event,"undo"=event,"redo"=event}}
	defer delete(model.actions)
	for file in os.args[1:] {
		s: State
		defer free_all(context.temp_allocator)
		ok := q.replay(model,&s,file)
		ed.destroy(&s.editor)
		if !ok {os.exit(1)}
	}
}
