namespace Nodetto.Serve

def maxRelPathBytes : Nat := 1024
def maxTokenBytes : Nat := 256
def selfWriteWindowMs : Nat := 500

/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs charUtf8Bytes. -/
def charUtf8Bytes (c : Char) : Nat :=
  let n := c.toNat
  if n ≤ 0x7F then 1 else if n ≤ 0x7FF then 2 else if n ≤ 0xFFFF then 3 else 4
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs utf8ByteLen. -/
def utf8ByteLen (s : String) : Nat := s.toList.foldl (fun acc c => acc + charUtf8Bytes c) 0
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs asciiLowerChar. -/
def asciiLowerChar (c : Char) : Char :=
  if 65 ≤ c.toNat && c.toNat ≤ 90 then Char.ofNat (c.toNat + 32) else c
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs asciiLower. -/
def asciiLower (s : String) : String := String.ofList (s.toList.map asciiLowerChar)
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs isSafeSegmentChar. -/
def isSafeSegmentChar (c : Char) : Bool :=
  c.toNat ≥ 0x20 && c.toNat != 0x7F && c != '/' && c != '\\' && c != ':'
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs isValidSegment. -/
def isValidSegment (seg : String) : Bool :=
  !seg.isEmpty && seg != "." && seg != ".." && seg.toList.all isSafeSegmentChar
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs isValidAttachmentSegment. -/
def isValidAttachmentSegment (seg : String) : Bool :=
  isValidSegment seg && seg.toList.all (fun c => c != '%' && c != '?' && c != '#') &&
    seg.toList.head? != some ' ' && seg.toList.getLast? != some ' '
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs normalizeRelPath. -/
def normalizeRelPath (raw : String) (allowEmpty : Bool) : Option (List String) :=
  if utf8ByteLen raw > maxRelPathBytes then none
  else if raw.isEmpty then if allowEmpty then some [] else none
  else let segs := raw.splitOn "/"
       if segs.all isValidSegment then some segs else none
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs normalizeAttachmentPath. -/
def normalizeAttachmentPath (raw : String) : Option (List String) := do
  let segs ← normalizeRelPath raw false
  if segs.all isValidAttachmentSegment then some segs else none
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs isWithinRoot. -/
def isWithinRoot : List String → List String → Bool
  | [], _ => true
  | _ :: _, [] => false
  | r :: rs, t :: ts => (r == t) && isWithinRoot rs ts
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs isStrictDescendant. -/
def isStrictDescendant (root target : List String) : Bool :=
  isWithinRoot root target && decide (root.length < target.length)
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs resolveInWorkspace. -/
def resolveInWorkspace (root : List String) (rawRel : String) (allowEmpty : Bool) : Option (List String) :=
  (normalizeRelPath rawRel allowEmpty).map (root ++ ·)
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs resolveAttachmentInWorkspace. -/
def resolveAttachmentInWorkspace (root : List String) (docRaw attRaw : String) : Option (List String) := do
  let doc ← normalizeRelPath docRaw false
  let att ← normalizeAttachmentPath attRaw
  pure (root ++ doc.dropLast ++ att)
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs canonicalHost. -/
def canonicalHost (host : String) : String :=
  let cs := host.toList
  let cs := if cs.head? == some '[' && cs.getLast? == some ']' then cs.drop 1 |>.dropLast else cs
  asciiLower (String.ofList cs)
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs isLoopbackHost. -/
def isLoopbackHost (host : String) : Bool :=
  let h := canonicalHost host
  h == "127.0.0.1" || h == "localhost" || h == "::1"
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs isWildcardHost. -/
def isWildcardHost (host : String) : Bool :=
  let h := canonicalHost host
  h == "0.0.0.0" || h == "::"
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs isValidTokenChar. -/
def isValidTokenChar (c : Char) : Bool := 0x21 ≤ c.toNat && c.toNat ≤ 0x7E
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs isValidToken. -/
def isValidToken (tok : String) : Bool :=
  !tok.isEmpty && utf8ByteLen tok ≤ maxTokenBytes && tok.toList.all isValidTokenChar

structure ServeConfigInput where
  host : String
  port : Nat
  token : Option String
  readonly : Bool
inductive ConfigError | emptyHost | portOutOfRange | nonLoopbackRequiresToken | invalidToken
  deriving Repr, BEq
structure ServePolicy where
  bindHost : String
  boundPort : Nat
  loopback : Bool
  wildcard : Bool
  readonly : Bool
  discloseTokenInBootstrap : Bool
  deriving Repr, BEq
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs validateServeConfig. -/
def validateServeConfig (inp : ServeConfigInput) : Except ConfigError ServePolicy :=
  if inp.host.isEmpty || utf8ByteLen inp.host > 256 || !inp.host.toList.all isValidTokenChar then .error .emptyHost
  else if inp.port > 65535 then .error .portOutOfRange
  else if inp.token.any (fun t => !isValidToken t) then .error .invalidToken
  else if !isLoopbackHost inp.host && inp.token.isNone then .error .nonLoopbackRequiresToken
  else .ok {
    bindHost := canonicalHost inp.host
    boundPort := inp.port
    loopback := isLoopbackHost inp.host
    wildcard := isWildcardHost inp.host
    readonly := inp.readonly
    discloseTokenInBootstrap := isLoopbackHost inp.host
  }
structure HostPort where
  host : String
  port : Option Nat
  deriving Repr, BEq
inductive HttpMethod | get | head | post | put | delete | options | other
  deriving Repr, BEq
inductive RouteClass | publicStatic | bootstrap | apiRead | apiSession | apiMutate | apiEvents
  deriving Repr, BEq
inductive AuthDecision | allow | denyHost | denyOrigin | denyToken | denyReadonly | denyMethod
  deriving Repr, BEq
structure RequestContext where
  method : HttpMethod
  route : RouteClass
  hostHeader : Option String
  originHeader : Option String
  headerToken : Option String
  queryToken : Option String
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs parsePort. -/
def parsePort (raw : String) : Option Nat :=
  if raw.isEmpty || (raw.toList.length > 1 && raw.toList.head? == some '0') ||
      !raw.toList.all (fun c => '0' ≤ c && c ≤ '9') then none
  else match raw.toNat? with
    | some n => if 1 ≤ n && n ≤ 65535 then some n else none
    | none => none

private def ipv4Part (s : String) : Bool :=
  !s.isEmpty && s.toList.length ≤ 3 &&
    (s.toList.length == 1 || s.toList.head? != some '0') &&
    s.toList.all (fun c => '0' ≤ c && c ≤ '9') &&
    (s.toNat?.getD 256 ≤ 255)

private def ipv4Literal (s : String) : Bool :=
  let parts := s.splitOn "."
  parts.length == 4 && parts.all ipv4Part

private def ipv6Group (s : String) : Bool :=
  !s.isEmpty && s.toList.length ≤ 4 && s.toList.all (fun c =>
    ('0' ≤ c && c ≤ '9') || ('a' ≤ c && c ≤ 'f') || ('A' ≤ c && c ≤ 'F'))

private def ipv6Units (groups : List String) : Option Nat :=
  match groups.reverse with
  | [] => some 0
  | last :: rest =>
    if last.toList.contains '.' then
      if ipv4Literal last && rest.all ipv6Group then some (rest.length + 2) else none
    else if groups.all ipv6Group then some groups.length else none

private def ipv6Literal (host : String) : Bool :=
  match host.splitOn "::" with
  | [whole] => (ipv6Units (whole.splitOn ":")) == some 8
  | [left, right] =>
    let lhs := if left.isEmpty then [] else left.splitOn ":"
    let rhs := if right.isEmpty then [] else right.splitOn ":"
    match ipv6Units (lhs ++ rhs) with
    | some count => count < 8 && !(left.toList.contains '.')
    | none => false
  | _ => false
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs parseHostPort. -/
def parseHostPort (raw : String) : Option HostPort := do
  let parts := raw.splitOn ":"
  let bracketed := raw.toList.head? == some '['
  let (host, port) ← if raw.toList.head? == some '[' then
    match raw.splitOn "]" with
    | [h, tail] =>
      if h.toList.length ≤ 1 then none
      else if tail == "" then some (String.ofList (h.toList.drop 1), none)
      else if tail.toList.head? == some ':' then do
        let p ← parsePort (String.ofList (tail.toList.drop 1))
        some (String.ofList (h.toList.drop 1), some p)
      else none
    | _ => none
  else match parts with
    | [h] => some (h, none)
    | [h, p] => do let n ← parsePort p; some (h, some n)
    | _ => none
  let validChar := fun c : Char =>
    ('a' ≤ c && c ≤ 'z') || ('A' ≤ c && c ≤ 'Z') || ('0' ≤ c && c ≤ '9') || c == '.' || c == '-' || (bracketed && c == ':')
  if host.isEmpty || !host.toList.all validChar || (bracketed && !ipv6Literal host) then none
  else some { host := host, port := port }
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs parseOrigin. -/
def parseOrigin (raw : String) : Option (String × HostPort) := do
  match raw.splitOn "://" with
  | [scheme, authority] =>
    let hp ← parseHostPort authority
    if scheme == "http" then some (scheme, hp) else none
  | _ => none
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs isAllowedHost. -/
def isAllowedHost (pol : ServePolicy) (hp : HostPort) : Bool :=
  hp.port.getD 80 == pol.boundPort &&
    (if pol.loopback then isLoopbackHost hp.host
     else pol.wildcard || isLoopbackHost hp.host || canonicalHost hp.host == pol.bindHost)
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs isAllowedMethod. -/
def isAllowedMethod (route : RouteClass) (method : HttpMethod) : Bool :=
  match route with
  | .publicStatic => method == .get || method == .head
  | .bootstrap | .apiRead | .apiEvents => method == .get
  | .apiSession => method == .post || method == .delete
  | .apiMutate => method == .put || method == .post
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs authorizeRequest. -/
def authorizeRequest (pol : ServePolicy) (expectedToken : String) (req : RequestContext) : AuthDecision :=
  match req.hostHeader.bind parseHostPort with
  | none => .denyHost
  | some hp =>
    if !isAllowedHost pol hp then .denyHost
    else if !(match req.originHeader with
      | none => true
      | some raw => match parseOrigin raw with
        | some (scheme, ohp) => scheme == "http" && asciiLower ohp.host == asciiLower hp.host && ohp.port.getD 80 == pol.boundPort
        | none => false) then .denyOrigin
    else if !isAllowedMethod req.route req.method then .denyMethod
    else if pol.readonly && req.route == .apiMutate then .denyReadonly
    else if req.route == .publicStatic || req.route == .bootstrap then .allow
    else if req.headerToken == some expectedToken || (req.route == .apiEvents && req.queryToken == some expectedToken) then .allow
    else .denyToken
structure SelfWrite where
  path : List String
  digest : String
  expiresAtMs : Nat
  deriving Repr, BEq
structure WatchState where
  watched : Option (List String)
  lastSelfWrite : Option SelfWrite
  deriving Repr, BEq
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs watchSet. -/
def watchSet (st : WatchState) (path : List String) : WatchState := { st with watched := some path, lastSelfWrite := none }
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs watchClear. -/
def watchClear (st : WatchState) : WatchState := { st with watched := none, lastSelfWrite := none }
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs recordSelfWrite. -/
def recordSelfWrite (st : WatchState) (path : List String) (digest : String) (nowMs : Nat) : WatchState :=
  { st with lastSelfWrite := some { path, digest, expiresAtMs := nowMs + selfWriteWindowMs } }
/-- Mirrors apps/cli/src/serve-policy.ts and apps/cli/native/src/serve_policy.rs onFsEvent. -/
def onFsEvent (st : WatchState) (eventPath : List String) (eventDigest : String) (nowMs : Nat) : Bool × WatchState :=
  if st.watched != some eventPath then (false, st)
  else if st.lastSelfWrite.any (fun sw => sw.path == eventPath && sw.digest == eventDigest && nowMs ≤ sw.expiresAtMs) then (false, st)
  else (true, { st with lastSelfWrite := none })
end Nodetto.Serve
