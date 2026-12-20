// Nodetto stores the offset added *before* scaling. Emaki uses the world
// point at the logical origin. The editor owns focus, selection and history.
package viewport

import dg "../../vendor/emaki/odin/diagram"

TICKS_PER_UNIT :: 100
MIN_TICKS :: 10
MAX_TICKS :: 800
MAX_REQUEST :: 400000

zoom_to :: proc "contextless" (
	offset, cursor: [2]f64, ticks, request: int,
) -> (new_offset: [2]f64, new_ticks: int, ok: bool) {
	if ticks < MIN_TICKS || ticks > MAX_TICKS || request < 0 || request > MAX_REQUEST ||
	   !dg.is_finite(cursor.x) || !dg.is_finite(cursor.y) ||
	   !dg.is_finite(offset.x) || !dg.is_finite(offset.y) {
		return offset,ticks,false
	}
	next := clamp(request,MIN_TICKS,MAX_TICKS)
	if next == ticks {return offset,ticks,true}
	origin,valid := dg.camera_reanchor_f64(-offset,cursor,f64(ticks)/TICKS_PER_UNIT,f64(next)/TICKS_PER_UNIT)
	if !valid {return offset,ticks,false}
	return -origin,next,true
}

// Both preview and release use the original position and the zoom at down.
drag_origin :: proc "contextless" (initial, press, cursor: [2]f64, ticks: int) -> ([2]f64,bool) {
	if ticks < MIN_TICKS || ticks > MAX_TICKS {return initial,false}
	return dg.camera_drag_origin(initial,press,cursor,u32(ticks),TICKS_PER_UNIT)
}

// Pointer picking uses half-open extents even when the spatial query is closed.
hit_box :: proc "contextless" (origin, size, point: [2]f64) -> bool {
	end := origin + size
	if !dg.is_finite(origin.x) || !dg.is_finite(origin.y) ||
	   !dg.is_finite(end.x) || !dg.is_finite(end.y) {return false}
	return dg.rect_hit_half_open({origin.x, origin.y, end.x, end.y}, point.x, point.y)
}
