#+build darwin
package main

import "core:os"
import smoke "../smoke"

main :: proc() {
 code := smoke.run()
 if code != 0 {os.exit(code)}
}
