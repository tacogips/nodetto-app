package editor

import "base:runtime"
import hc "../../vendor/emaki/odin/history_cursor"

Entry :: struct {before, after: Document}
History :: struct {
	slots: []Entry,
	cursor, count, first, limit: int,
	allocator: runtime.Allocator,
}

Outcome :: enum {No_Change, Applied, Invalid_Input, Out_Of_Memory}
Result :: struct {outcome: Outcome, redraw: bool}

// The editor is an owner. Do not copy it after the first committed edit.
destroy :: proc(e: ^Editor) {
	if e.history.slots != nil {delete(e.history.slots, e.history.allocator)}
	e^ = {}
}

@(private)
reserve :: proc(h: ^History) -> bool {
	n := len(h.slots)
	if h.cursor < n {return true}
	if n > max(int) / size_of(Entry) / 2 {return false}
	slots, err := make([]Entry, min(h.limit, max(1, 2*n)), h.allocator)
	if err != nil {return false}
	for i in 0..<h.count {slots[i] = entry_at(h, i)}
	h.first = 0
	if n > 0 {delete(h.slots, h.allocator)}
	h.slots = slots
	return true
}

finish :: proc(e: ^Editor, point: [2]f64) -> Result {
	if !e.focused || !e.dragging {return {}}
	displaced := e.preview != e.original
	defer cancel(e)
	if !move(e, point) {return {.Invalid_Input, displaced}}
	if e.preview == e.original {return {.No_Change, displaced}}
	h := &e.history
	if h.cursor < h.limit && !reserve(h) {return {.Out_Of_Memory, displaced}}
	next := e.document
	next.origins[e.selected] = e.preview
	if h.limit > 0 {
		if h.cursor == h.limit {
			h.first = 0 if h.first+1 == len(h.slots) else h.first+1
			h.cursor -= 1
		}
		h.slots[hc.slot(len(h.slots), h.first, h.cursor)] = {e.document, next}
		h.cursor += 1
		h.count = h.cursor
	}
	e.document = next
 e.revision += 1
	return {.Applied, true}
}

travel :: proc(e: ^Editor, direction: hc.Direction) -> Result {
	if !e.focused {return {}}
	displaced := e.dragging && e.preview != e.original
	cancel(e)
	h := &e.history
	i, next, ok := hc.seek(h.cursor, h.count, direction)
	if !ok {return {.No_Change, displaced}}
	entry := entry_at(h, i)
	e.document = entry.before if direction == .Undo else entry.after
	h.cursor = next
 e.revision += 1
	return {.Applied, true}
}

undo :: proc(e: ^Editor) -> bool {return travel(e, .Undo).outcome == .Applied}
redo :: proc(e: ^Editor) -> bool {return travel(e, .Redo).outcome == .Applied}

release :: proc(e: ^Editor, point: [2]f64) -> bool {
	if !e.dragging || !e.focused {return false}
	outcome := finish(e, point).outcome
	return outcome == .Applied || outcome == .No_Change
}
