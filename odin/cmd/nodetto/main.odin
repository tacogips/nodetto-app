#+build darwin
package main

import "core:os"
import host "host"

run :: proc() -> int {
 if len(os.args) > 1 {
  return command(os.args[1:])
 }
 return host.run()
}

main :: proc() {
 code := run()
 if code != 0 {os.exit(code)}
}
