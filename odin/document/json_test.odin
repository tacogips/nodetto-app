#+test
package document
import "core:testing"

@(test)
json_duplicate_and_malformed :: proc(t: ^testing.T) {
 bad := []string{`{"a":1,"\u0061":2}`, `{"x":{"a":1,"a":2}}`, `"\ud800"`, `"\udc00"`, `[1,]`, `01`, `"\q"`, `{}x`}
 for input in bad {tokens: [dynamic]JSON_Token; testing.expect(t, !scan_json(transmute([]byte)input, 0, &tokens)); delete(tokens)}
 tokens: [dynamic]JSON_Token
 valid: string = `{ "x":"\ud83d\ude00","n":-1.2e3}`
 testing.expect(t, scan_json(transmute([]byte)valid, 10, &tokens))
 testing.expect(t, len(tokens) == 3 && tokens[2].span.start == 10)
 delete(tokens)
}
