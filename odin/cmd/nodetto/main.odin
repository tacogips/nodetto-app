#+build darwin
package main

import "core:os"
import host "host"

run :: proc() -> int {return host.run()}

main :: proc() {
 code := run()
 if code != 0 {os.exit(code)}
}
