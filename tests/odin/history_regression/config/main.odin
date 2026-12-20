package main

import "core:fmt"
import ed "../../../../odin/editor"

main :: proc() {
	e := ed.init()
	defer ed.destroy(&e)
	fmt.println(e.history.limit)
}
