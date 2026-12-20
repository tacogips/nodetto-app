#+test
package document_replay

import document "../../../odin/document"
import "core:testing"

// Exercise the public transition using the same action inputs as the directed
// first-writer trace. The saved coordinates are updated only on publication.
@(test)
first_writer_transitions :: proc(t: ^testing.T) {
 nodes := [2]document.Node{
  {id = "a", page_id = "page", origin = {0, 0}, size = {1, 1}},
  {id = "b", page_id = "page", origin = {10, 10}, size = {1, 1}},
 }
 snapshot := document.Snapshot{nodes = nodes[:]}
 plan := document.plan_move(&snapshot, "page", "a", {20, 0})
 decision := document.decide_publication(plan, true, true, true)
 testing.expect(t, decision.action == .Publish)
 if decision.action == .Publish {nodes[plan.node_index].origin = plan.origin}
 plan = document.plan_move(&snapshot, "page", "b", {20, 10})
 decision = document.decide_publication(plan, false, true, true)
 testing.expect(t, decision.diagnostic == .Stale)
 testing.expect(t, nodes[1].origin == [2]f64{10, 10})
 plan = document.plan_move(&snapshot, "page", "a", {20, 0})
 decision = document.decide_publication(plan, true, true, true)
 testing.expect(t, decision.action == .Unchanged)
 testing.expect(t, nodes[0].origin == [2]f64{20, 0})
}
