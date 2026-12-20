#+build darwin
#+test
package main

import "core:testing"

@(test)
open_arguments_validation :: proc(t: ^testing.T) {
 path, page, ok := open_arguments({"open", "diagram.jsonl"})
 testing.expect(t, ok && path == "diagram.jsonl" && page == "")
 path, page, ok = open_arguments({"open", "diagram.jsonl", "--page", "page-1"})
 testing.expect(t, ok && path == "diagram.jsonl" && page == "page-1")
 path, page, ok = open_arguments({"open", "--file", "--page", "--details"})
 testing.expect(t, ok && path == "--file" && page == "--details")
 bad := [][4]string{{"open", "", "--page", "id"}, {"open", "file", "--page", ""}, {"open", "file", "--other", "id"}}
 for &args in bad {_, _, valid := open_arguments(args[:]); testing.expect(t, !valid)}
 _, _, valid := open_arguments({"open", "file", "--page"})
 testing.expect(t, !valid)
 _, _, valid = open_arguments({"open", "file", "--page", "--details", "extra"})
 testing.expect(t, !valid)
}
