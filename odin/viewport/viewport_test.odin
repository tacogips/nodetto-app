#+test
package viewport

import "core:testing"
import "core:math"

@(test)
anchored_limits :: proc(t:^testing.T) {
	start := [2]f64{13,-29}
	cursor := [2]f64{74,126}
	hi,z,valid := zoom_to(start,cursor,200,1200)
	testing.expect(t,valid && z == 800 && hi == [2]f64{-14.75,-76.25})
	same,limit,accepted := zoom_to(hi,{1e300,-1e300},z,1200)
	testing.expect(t,accepted && same == hi && limit == z)
	lo,m,ok := zoom_to(start,cursor,200,1)
	testing.expect(t,ok && m == 10 && lo == [2]f64{716,1168})
	for req in ([]int{-1,400001}) {
		bad,old,pass := zoom_to(start,cursor,200,req)
		testing.expect(t,!pass && bad == start && old == 200)
	}
	for x in ([]f64{math.INF_F64,math.QNAN_F64,1e308}) {
		bad,old,pass := zoom_to(start,{74,x},200,10)
		testing.expect(t,!pass && bad == start && old == 200)
	}
}

@(test)
gesture_translation :: proc(t:^testing.T) {
	pos := [2]f64{80,100}
	start := [2]f64{90,110}
	end,ok := drag_origin(pos,start,{150,150},100)
	testing.expect(t,ok && end == [2]f64{140,140})
	// Bukko's fractional drag scenario at 125%.
	moved,valid := drag_origin(pos,start,{100.25,103.5},125)
	testing.expect(t,valid && moved == [2]f64{88.2,94.8})
	bad,pass := drag_origin(pos,start,{100,math.QNAN_F64},125)
	testing.expect(t,!pass && bad == pos)
}

@(test)
box_bounds :: proc(t: ^testing.T) {
	testing.expect(t, hit_box({0,0},{5,3},{0,0}))
	testing.expect(t, !hit_box({0,0},{5,3},{5,1}))
	testing.expect(t, !hit_box({0,0},{5,3},{1,3}))
	testing.expect(t, !hit_box({0,0},{0,3},{0,1}))
	testing.expect(t, !hit_box({1e308,0},{1e308,3},{1e308,1}))
}
