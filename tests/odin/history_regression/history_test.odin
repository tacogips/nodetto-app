#+test
package history_regression

import "core:testing"
import editor "../../../odin/editor"

// A committed gesture must remain undoable beyond the old 64-entry limit.
@(test)
growable_history_preserves_all_commits :: proc(t: ^testing.T) {
 e := editor.init(history_limit = 1000)
 defer editor.destroy(&e)
 for i in 0..<65 {
  x := f64(90 + i)
  testing.expect(t, editor.begin(&e, {x, 110}))
  testing.expect(t, editor.release(&e, {x + 1, 110}))
 }
 for _ in 0..<65 {
  if !editor.undo(&e) {
   testing.expect(t, false, "history lost a committed gesture")
   return
  }
 }
 testing.expect(t, e.document.origins[0] == [2]f64{80, 100})
}
