#+test
package shared_geometry

import "core:testing"
import "core:encoding/json"
import dg "../../vendor/emaki/odin/diagram"

// Compare unordered candidate pairs. Traversal order depends on the index.
@(test)
overlap_vectors :: proc(t: ^testing.T) {
	Fixture :: struct {
		input: struct {boxes: [][4]f64} `json:"in"`,
		out: struct {ok: struct {visits: [][2]int}},
	}
	fixtures: struct {cases: []Fixture}
	data := #load("../../formal/vectors/overlap.json")
	err := json.unmarshal(data, &fixtures, allocator=context.temp_allocator)
	testing.expect(t, err == nil && len(fixtures.cases) >= 219)
	for c in fixtures.cases {
		boxes := c.input.boxes
		expected := make(map[[2]int]bool, context.temp_allocator)
		for pair in c.out.ok.visits {
			i, j := min(pair.x,pair.y), max(pair.x,pair.y)
			testing.expect(t, i >= 0 && i < j && j < len(boxes))
			expected[{i,j}] = true
		}
		for a,i in boxes {
			for j in i+1..<len(boxes) {
				b := boxes[j]
				found := dg.rect_intersects({a.x,a.y,a.z,a.w}, {b.x,b.y,b.z,b.w})
				testing.expect(t, found == expected[{i,j}])
			}
		}
	}
}
