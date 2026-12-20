package editor

import "core:os"
import hc "../../vendor/emaki/odin/history_cursor"

MAX_HISTORY_LIMIT :: 1000
DEFAULT_HISTORY_LIMIT :: MAX_HISTORY_LIMIT

// Decimal values only. Zero disables history. Invalid user input must not
// clear an existing history or silently disable it.
parse_history_limit :: proc "contextless" (text: string) -> (limit: int, ok: bool) {
	if text == "" {return 0, false}
	for i in 0..<len(text) {
		c := text[i]
		if c < '0' || c > '9' {return 0, false}
		limit = 10*limit + int(c-'0')
		if limit > MAX_HISTORY_LIMIT {return 0, false}
	}
	return limit, true
}

configured_history_limit :: proc() -> int {
	raw := os.get_env("NODETTO_HISTORY_LIMIT", context.temp_allocator)
	n, ok := parse_history_limit(raw)
	return n if ok else DEFAULT_HISTORY_LIMIT
}

// Change the logical bound without allocating. Keep applied edits first,
// then the closest redo entries. Resizing never moves the current document.
set_history_limit :: proc(e: ^Editor, limit: int) -> bool {
	if limit < 0 || limit > MAX_HISTORY_LIMIT {return false}
	h := &e.history
	drop, pos, count := hc.retain(h.cursor, h.count, limit)
	if count == 0 {
		h.first = 0
	} else if drop != 0 {
		h.first = hc.slot(len(h.slots), h.first, drop)
	}
	h.limit, h.cursor, h.count = limit, pos, count
	return true
}

// Logical index zero always denotes the oldest retained entry.
entry_at :: proc(h: ^History, i: int) -> Entry {
	assert(i >= 0 && i < h.count)
	return h.slots[hc.slot(len(h.slots), h.first, i)]
}
