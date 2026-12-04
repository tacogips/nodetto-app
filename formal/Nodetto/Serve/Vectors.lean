import Nodetto.Serve.Model
import Nodetto.Json

open Nodetto.Serve Nodetto.Json

private def charToUtf16Units (c : Char) : List Nat :=
  let n := c.toNat
  if n < 0x10000 then [n] else [0xD800 + (n - 0x10000) / 1024, 0xDC00 + (n - 0x10000) % 1024]
private def s (x : String) : Value := .str (x.toList.flatMap charToUtf16Units)
private def n (x : Nat) : Value := .num (Int.ofNat x)
private def b (x : Bool) : Value := .bool x
private def strings (xs : List String) : Value := .arr (xs.map s)
private def optString : Option String → Value | none => .null | some x => s x
private def optPaths : Option (List String) → Value | none => .null | some xs => strings xs
private def obj (xs : List (String × Value)) : Value := .obj xs
private def repeatChar (c : Char) (count : Nat) : String := String.ofList (List.replicate count c)
private def paths : List String :=
  ["", "a", "a/b", "/a", "a/", "a//b", ".", "..", "a/../b", "a/./b", "a\\b", "C:x",
   "a\u0000b", "a b", "a%20b", "a?b", "a#b", " x", "x ", "漢", "🚀", "é",
   repeatChar 'é' 512, repeatChar 'é' 513,
   String.intercalate "/" (List.replicate 10 (repeatChar 'é' 56)),
   repeatChar '漢' 341, repeatChar '漢' 342, repeatChar '🚀' 256, repeatChar '🚀' 257]
private def normalizeCases : List (String × Value × Value) :=
  paths.flatMap fun raw => [false, true] |>.map fun allow =>
    ("normalizeRelPath", obj [("raw", s raw), ("allowEmpty", b allow)], ok (optPaths (normalizeRelPath raw allow)))
private def resolveCases : List (String × Value × Value) :=
  paths.map fun raw =>
    let root := ["tmp", "ws"]
    ("resolveInWorkspace", obj [("root", strings root), ("raw", s raw), ("allowEmpty", b false)], ok (optPaths (resolveInWorkspace root raw false)))
private def attachmentCases : List (String × Value × Value) :=
  paths.map fun raw =>
    let root := ["tmp", "ws"]
    ("resolveAttachmentInWorkspace", obj [("root", strings root), ("docRaw", s "dir/a.jsonl"), ("attRaw", s raw)], ok (optPaths (resolveAttachmentInWorkspace root "dir/a.jsonl" raw)))
private def rootCases : List (String × Value × Value) :=
  let roots := [[], ["tmp"], ["tmp", "ws"], ["a"], ["a", "b"]]
  let targets := [[], ["tmp"], ["tmp", "ws"], ["tmp", "ws2"], ["a", "b", "c"]]
  roots.flatMap fun root => targets.map fun target =>
    ("isWithinRoot", obj [("root", strings root), ("target", strings target)], ok (b (isWithinRoot root target)))
private def errorName : ConfigError → String
  | .emptyHost => "emptyHost" | .portOutOfRange => "portOutOfRange"
  | .nonLoopbackRequiresToken => "nonLoopbackRequiresToken" | .invalidToken => "invalidToken"
private def policyJson (p : ServePolicy) : Value :=
  obj [("bindHost", s p.bindHost), ("boundPort", n p.boundPort), ("loopback", b p.loopback),
    ("wildcard", b p.wildcard), ("readonly", b p.readonly), ("discloseTokenInBootstrap", b p.discloseTokenInBootstrap)]
private def configCases : List (String × Value × Value) :=
  let hosts := ["", "127.0.0.1", "localhost", "[::1]", "0.0.0.0", "::", "example.com", "bad host"]
  let tokens := [none, some "local+demo%20&a=b", some "", some "a b"]
  hosts.flatMap fun host => tokens.map fun token =>
    let inp : ServeConfigInput := {host, port := 4747, token, readonly := false}
    let output := match validateServeConfig inp with | .ok p => ok (policyJson p) | .error e => err (errorName e)
    ("validateServeConfig", obj [("host", s host), ("port", n inp.port), ("token", optString token), ("readonly", b inp.readonly)], output)
private def methodName : HttpMethod → String
  | .get => "get" | .head => "head" | .post => "post" | .put => "put" | .delete => "delete" | .options => "options" | .other => "other"
private def routeName : RouteClass → String
  | .publicStatic => "publicStatic" | .bootstrap => "bootstrap" | .apiRead => "apiRead" | .apiSession => "apiSession" | .apiMutate => "apiMutate" | .apiEvents => "apiEvents"
private def decisionName : AuthDecision → String
  | .allow => "allow" | .denyHost => "denyHost" | .denyOrigin => "denyOrigin" | .denyToken => "denyToken" | .denyReadonly => "denyReadonly" | .denyMethod => "denyMethod"
private def requestJson (r : RequestContext) : Value :=
  obj [("method", s (methodName r.method)), ("route", s (routeName r.route)), ("hostHeader", optString r.hostHeader),
    ("originHeader", optString r.originHeader), ("headerToken", optString r.headerToken), ("queryToken", optString r.queryToken)]
private def authCases : List (String × Value × Value) :=
  let pol : ServePolicy := {bindHost := "127.0.0.1", boundPort := 4747, loopback := true, wildcard := false, readonly := false, discloseTokenInBootstrap := true}
  let hosts := [none, some "localhost:4747", some "[::1]:4747", some "evil.example:4747", some "localhost:80"]
  let origins := [none, some "http://localhost:4747", some "null", some "https://localhost:4747", some "http://localhost:4747/path"]
  let routes : List RouteClass := [.publicStatic, .bootstrap, .apiRead, .apiSession, .apiMutate, .apiEvents]
  hosts.flatMap fun host => origins.flatMap fun origin => routes.map fun route =>
    let req : RequestContext := {method := .get, route, hostHeader := host, originHeader := origin, headerToken := some "local+demo%20&a=b", queryToken := none}
    ("authorizeRequest", obj [("policy", policyJson pol), ("expectedToken", s "local+demo%20&a=b"), ("request", requestJson req)], ok (s (decisionName (authorizeRequest pol "local+demo%20&a=b" req))))
private def selfJson : Option SelfWrite → Value
  | none => .null
  | some sw => obj [("path", strings sw.path), ("digest", s sw.digest), ("expiresAtMs", n sw.expiresAtMs)]
private def stateJson (st : WatchState) : Value := obj [("watched", optPaths st.watched), ("lastSelfWrite", selfJson st.lastSelfWrite)]
private def watchCases : List (String × Value × Value) :=
  let paths := [["a"], ["b"]]
  let digests := ["one", "two"]
  let times := [0, 499, 500, 501, 1000]
  paths.flatMap fun path => digests.flatMap fun digest => times.map fun now =>
    let st : WatchState := {watched := some ["a"], lastSelfWrite := some {path := ["a"], digest := "one", expiresAtMs := 500}}
    let (emit, next) := onFsEvent st path digest now
    ("onFsEvent", obj [("state", stateJson st), ("eventPath", strings path), ("eventDigest", s digest), ("nowMs", n now)], ok (obj [("emit", b emit), ("state", stateJson next)]))
private def moreConfigCases : List (String × Value × Value) :=
  let ports := [0, 80, 65535, 65536]
  let tokens := [none, some (repeatChar 'a' 256), some (repeatChar 'a' 257), some "é"]
  ports.flatMap fun port => tokens.map fun token =>
    let inp : ServeConfigInput := {host := "localhost", port, token, readonly := true}
    let output := match validateServeConfig inp with | .ok p => ok (policyJson p) | .error e => err (errorName e)
    ("validateServeConfig", obj [("host", s inp.host), ("port", n port), ("token", optString token), ("readonly", b true)], output)
private def moreAuthCases : List (String × Value × Value) :=
  let routes : List RouteClass := [.apiRead, .apiSession, .apiMutate, .apiEvents]
  let methods : List HttpMethod := [.get, .post, .put, .delete, .options]
  let tokens := [none, some "wrong", some "local+demo%20&a=b"]
  [false, true].flatMap fun readonly => routes.flatMap fun route => methods.flatMap fun method => tokens.map fun token =>
    let pol : ServePolicy := {bindHost := "127.0.0.1", boundPort := 4747, loopback := true, wildcard := false, readonly, discloseTokenInBootstrap := true}
    let req : RequestContext := {method, route, hostHeader := some "localhost:4747", originHeader := none, headerToken := token, queryToken := some "local+demo%20&a=b"}
    ("authorizeRequest", obj [("policy", policyJson pol), ("expectedToken", s "local+demo%20&a=b"), ("request", requestJson req)], ok (s (decisionName (authorizeRequest pol "local+demo%20&a=b" req))))
private def ipv6AuthCases : List (String × Value × Value) :=
  let hosts := ["[::1]:4747", "[::]:4747", "[2001:db8::1]:4747", "[1:2:3:4:5:6:7:8]:4747",
    "[::ffff:192.0.2.1]:4747", "[::::]:4747", "[1::2::3]:4747", "[1:2:3:4:5:6:7]:4747",
    "[1:2:3:4:5:6:7:8:9]:4747", "[gg::1]:4747", "[12345::1]:4747", "[::ffff:256.0.0.1]:4747",
    "[192.0.2.1::]:4747", "[::ffff:192.00.2.1]:4747", "[::1]:04747"]
  let pol : ServePolicy := {bindHost := "::", boundPort := 4747, loopback := false, wildcard := true, readonly := false, discloseTokenInBootstrap := false}
  hosts.map fun host =>
    let req : RequestContext := {method := .get, route := .apiRead, hostHeader := some host, originHeader := none, headerToken := some "token", queryToken := none}
    ("authorizeRequest", obj [("policy", policyJson pol), ("expectedToken", s "token"), ("request", requestJson req)], ok (s (decisionName (authorizeRequest pol "token" req))))
def main : IO Unit := IO.print (document "serve" ["apps/cli/src/serve-policy.ts", "apps/cli/native/src/serve_policy.rs"] "formal/Nodetto/Serve/Vectors.lean" (normalizeCases ++ resolveCases ++ attachmentCases ++ rootCases ++ configCases ++ moreConfigCases ++ authCases ++ moreAuthCases ++ ipv6AuthCases ++ watchCases))
