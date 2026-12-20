#+test
package gekko_adapter

import "core:testing"

@(test)
wheel_conversion :: proc(t: ^testing.T) {
 ticks, ok := wheel_ticks(100, 1, false)
 testing.expect(t, ok && ticks == 102)
 ticks, ok = wheel_ticks(100, -16, true)
 testing.expect(t, ok && ticks == 98)
 _, ok = wheel_ticks(100, 0, true)
 testing.expect(t, !ok)
 ticks, ok = wheel_ticks(100, 1e300, false)
 testing.expect(t, ok && ticks > 100)
}
