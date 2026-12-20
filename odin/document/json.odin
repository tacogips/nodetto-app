package document

// JSON_Token spans are absolute byte offsets into the supplied source.
JSON_Token :: struct { span: Span, kind: u8 }
JSON_Scanner :: struct { source: []byte, pos: int, base: int, tokens: ^[dynamic]JSON_Token }

json_hex :: proc(c: u8) -> (int, bool) {
 if c >= '0' && c <= '9' {return int(c-'0'), true}
 if c >= 'a' && c <= 'f' {return int(c-'a')+10, true}
 if c >= 'A' && c <= 'F' {return int(c-'A')+10, true}
 return 0, false
}
json_space :: proc(s: ^JSON_Scanner) {
 for s.pos < len(s.source) && (s.source[s.pos] == ' ' || s.source[s.pos] == '\t' || s.source[s.pos] == '\r' || s.source[s.pos] == '\n') {s.pos += 1}
}
json_code_unit :: proc(s: ^JSON_Scanner) -> (int, bool) {
 if s.pos+4 > len(s.source) {return 0, false}
 n := 0
 for _ in 0..<4 {v, ok := json_hex(s.source[s.pos]); if !ok {return 0, false}; n = n*16+v; s.pos += 1}
 return n, true
}
json_emit_rune :: proc(out: ^[dynamic]u8, n: int) {
 if n < 0x80 {append(out, u8(n))} else if n < 0x800 {
  append(out, u8(0xc0 | (n >> 6)), u8(0x80 | (n & 63)))
 } else if n < 0x10000 {
  append(out, u8(0xe0 | (n >> 12)), u8(0x80 | ((n >> 6) & 63)), u8(0x80 | (n & 63)))
 } else {append(out, u8(0xf0 | (n >> 18)), u8(0x80 | ((n >> 12) & 63)), u8(0x80 | ((n >> 6) & 63)), u8(0x80 | (n & 63)))}
}
json_string :: proc(s: ^JSON_Scanner, out: ^[dynamic]u8) -> bool {
 if s.pos >= len(s.source) || s.source[s.pos] != '"' {return false}
 s.pos += 1
 for s.pos < len(s.source) {
  c := s.source[s.pos]; s.pos += 1
  if c == '"' {return true}
  if c < 0x20 {return false}
  if c == '\\' {
   if s.pos >= len(s.source) {return false}
   e := s.source[s.pos]; s.pos += 1
   switch e {
   case '"', '\\', '/': append(out, e)
   case 'b': append(out, 8)
   case 'f': append(out, 12)
   case 'n': append(out, 10)
   case 'r': append(out, 13)
   case 't': append(out, 9)
   case 'u':
    n, ok := json_code_unit(s); if !ok {return false}
    if n >= 0xd800 && n <= 0xdbff {
     if s.pos+2 > len(s.source) || s.source[s.pos] != '\\' || s.source[s.pos+1] != 'u' {return false}
     s.pos += 2; low, valid := json_code_unit(s)
     if !valid || low < 0xdc00 || low > 0xdfff {return false}
     n = 0x10000 + (n-0xd800)*1024 + low-0xdc00
    } else if n >= 0xdc00 && n <= 0xdfff {return false}
    json_emit_rune(out, n)
   case: return false
   }
  } else if c < 0x80 {append(out, c)} else {
   count := 0; n := 0; minimum := 0
   if c >= 0xc2 && c <= 0xdf {count = 1; n = int(c & 31); minimum = 0x80
   } else if c >= 0xe0 && c <= 0xef {count = 2; n = int(c & 15); minimum = 0x800
   } else if c >= 0xf0 && c <= 0xf4 {count = 3; n = int(c & 7); minimum = 0x10000
   } else {return false}
   if s.pos+count > len(s.source) {return false}
   for _ in 0..<count {b := s.source[s.pos]; s.pos += 1; if b < 0x80 || b > 0xbf {return false}; n = n*64+int(b & 63)}
   if n < minimum || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) {return false}
   json_emit_rune(out, n)
  }
 }
 return false
}
json_value :: proc(s: ^JSON_Scanner, depth: int) -> bool {
 json_space(s); if s.pos >= len(s.source) {return false}
 start := s.pos; c := s.source[s.pos]
 if c == '{' || c == '[' {
  if depth >= MAX_DEPTH {return false}; s.pos += 1; json_space(s)
  keys := make(map[string]bool); defer {for key in keys {delete(key)}; delete(keys)}
  close: u8 = ']'; if c == '{' {close = '}'}
  if s.pos < len(s.source) && s.source[s.pos] == close {s.pos += 1} else {
   for {
    if c == '{' {
     key: [dynamic]u8; ok := json_string(s, &key)
     if !ok {delete(key); return false}
     k := string(key[:]); if k in keys {delete(key); return false}
     owned := make([]u8, len(key)); copy(owned, key[:]); keys[string(owned)] = true; delete(key)
     json_space(s); if s.pos >= len(s.source) || s.source[s.pos] != ':' {return false}; s.pos += 1
    }
    if !json_value(s, depth+1) {return false}; json_space(s)
    if s.pos >= len(s.source) {return false}
    if s.source[s.pos] == close {s.pos += 1; break}
    if s.source[s.pos] != ',' {return false}; s.pos += 1; json_space(s)
   }
  }
 } else if c == '"' {
  decoded: [dynamic]u8; ok := json_string(s, &decoded); delete(decoded); if !ok {return false}
 } else if c == '-' || (c >= '0' && c <= '9') {
  if c == '-' {s.pos += 1}; if s.pos >= len(s.source) {return false}
  if s.source[s.pos] == '0' {s.pos += 1} else {
   if s.source[s.pos] < '1' || s.source[s.pos] > '9' {return false}
   for s.pos < len(s.source) && s.source[s.pos] >= '0' && s.source[s.pos] <= '9' {s.pos += 1}
  }
  if s.pos < len(s.source) && s.source[s.pos] == '.' {s.pos += 1; p := s.pos; for s.pos < len(s.source) && s.source[s.pos] >= '0' && s.source[s.pos] <= '9' {s.pos += 1}; if p == s.pos {return false}}
  if s.pos < len(s.source) && (s.source[s.pos] == 'e' || s.source[s.pos] == 'E') {s.pos += 1; if s.pos < len(s.source) && (s.source[s.pos] == '+' || s.source[s.pos] == '-') {s.pos += 1}; p := s.pos; for s.pos < len(s.source) && s.source[s.pos] >= '0' && s.source[s.pos] <= '9' {s.pos += 1}; if p == s.pos {return false}}
 } else {
  literal := ""; switch c {case 't': literal = "true"; case 'f': literal = "false"; case 'n': literal = "null"; case: return false}
  if s.pos+len(literal) > len(s.source) || string(s.source[s.pos:s.pos+len(literal)]) != literal {return false}; s.pos += len(literal)
 }
 append(s.tokens, JSON_Token{span = {s.base+start, s.base+s.pos}, kind = c})
 return true
}
// Scans one bounded JSON value. Caller owns tokens, including on failure.
scan_json :: proc(source: []byte, base: int, tokens: ^[dynamic]JSON_Token) -> bool {
 if len(source) > MAX_LINE_BYTES || base < 0 || base > MAX_BYTES || len(source) > MAX_BYTES-base {return false}
 s := JSON_Scanner{source = source, base = base, tokens = tokens}
 if !json_value(&s, 0) {return false}; json_space(&s); return s.pos == len(source)
}
