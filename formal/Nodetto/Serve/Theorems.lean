import Nodetto.Serve.Model

namespace Nodetto.Serve

theorem authorize_rejects_missing_host (pol : ServePolicy) (tok : String) (req : RequestContext)
    (h : req.hostHeader = none) :
    authorizeRequest pol tok req = .denyHost := by
  simp [authorizeRequest, h]

theorem watch_unwatched_never_emits (st : WatchState) (path : List String) (digest : String)
    (nowMs : Nat) (hw : st.watched = none) :
    (onFsEvent st path digest nowMs).1 = false := by
  simp [onFsEvent, hw]

theorem watch_other_path_never_emits (st : WatchState) (w path : List String) (digest : String)
    (nowMs : Nat) (hw : st.watched = some w) (hne : w ≠ path) :
    (onFsEvent st path digest nowMs).1 = false := by
  simp [onFsEvent, hw, hne]

theorem watch_self_write_suppressed (st : WatchState) (path : List String) (digest : String)
    (writeMs eventMs : Nat) (hle : eventMs ≤ writeMs + selfWriteWindowMs) :
    (onFsEvent (recordSelfWrite (watchSet st path) path digest writeMs) path digest eventMs).1 = false := by
  simp [onFsEvent, recordSelfWrite, watchSet, hle]

theorem watch_external_diff_emits (st : WatchState) (path : List String)
    (selfDigest extDigest : String) (writeMs eventMs : Nat) (hne : selfDigest ≠ extDigest) :
    (onFsEvent (recordSelfWrite (watchSet st path) path selfDigest writeMs) path extDigest eventMs).1 = true := by
  simp [onFsEvent, recordSelfWrite, watchSet, hne]

theorem watch_expired_emits (st : WatchState) (path : List String) (digest : String)
    (writeMs eventMs : Nat) (hgt : writeMs + selfWriteWindowMs < eventMs) :
    (onFsEvent (recordSelfWrite (watchSet st path) path digest writeMs) path digest eventMs).1 = true := by
  simp [onFsEvent, recordSelfWrite, watchSet, Nat.not_le_of_gt hgt]

theorem watch_replace_ignores_old (st : WatchState) (oldPath newPath : List String)
    (digest : String) (nowMs : Nat) (hne : newPath ≠ oldPath) :
    (onFsEvent (watchSet st newPath) oldPath digest nowMs).1 = false := by
  simp [onFsEvent, watchSet, hne]

theorem watch_clear_stops_events (st : WatchState) (path : List String) (digest : String)
    (nowMs : Nat) :
    (onFsEvent (watchClear st) path digest nowMs).1 = false := by
  simp [onFsEvent, watchClear]

theorem isWithinRoot_iff_prefix (root target : List String) :
    isWithinRoot root target = true ↔ root <+: target := by
  induction root generalizing target with
  | nil => simp [isWithinRoot]
  | cons a as ih =>
    cases target with
    | nil => simp [isWithinRoot]
    | cons b bs => simp [isWithinRoot, ih, List.cons_prefix_cons]

theorem resolveInWorkspace_confined (root : List String) (raw : String) (allowEmpty : Bool)
    (resolved : List String) (h : resolveInWorkspace root raw allowEmpty = some resolved) :
    isWithinRoot root resolved = true := by
  simp only [resolveInWorkspace] at h
  cases hn : normalizeRelPath raw allowEmpty with
  | none => simp [hn] at h
  | some segs =>
    simp [hn] at h
    subst resolved
    exact (isWithinRoot_iff_prefix _ _).2 (List.prefix_append _ _)

theorem non_loopback_requires_token (inp : ServeConfigInput)
    (hnot : isLoopbackHost inp.host = false) (hnone : inp.token = none) :
    ∃ e, validateServeConfig inp = .error e := by
  unfold validateServeConfig
  simp [hnot, hnone]
  split <;> simp_all
  split <;> simp_all

theorem non_loopback_never_discloses_bootstrap_token (inp : ServeConfigInput) (pol : ServePolicy)
    (h : validateServeConfig inp = .ok pol) (hnot : pol.loopback = false) :
    pol.discloseTokenInBootstrap = false := by
  unfold validateServeConfig at h
  split at h <;> simp_all
  split at h <;> simp_all
  split at h <;> simp_all
  split at h <;> simp_all
  subst pol
  exact hnot

theorem port_within_u16 (inp : ServeConfigInput) (pol : ServePolicy)
    (h : validateServeConfig inp = .ok pol) :
    pol.boundPort ≤ 65535 := by
  unfold validateServeConfig at h
  split at h <;> simp_all
  split at h <;> simp_all
  split at h <;> simp_all
  split at h <;> simp_all
  subst pol
  assumption

theorem invalid_token_rejected (inp : ServeConfigInput) (tok : String)
    (ht : inp.token = some tok) (hbad : isValidToken tok = false) :
    ∃ e, validateServeConfig inp = .error e := by
  unfold validateServeConfig
  simp [ht, hbad]
  split <;> simp_all
  split <;> simp_all

theorem normalizeRelPath_no_traversal (raw : String) (allowEmpty : Bool) (segs : List String)
    (h : normalizeRelPath raw allowEmpty = some segs) :
    ∀ s ∈ segs, s ≠ "" ∧ s ≠ "." ∧ s ≠ ".." ∧ isValidSegment s = true := by
  unfold normalizeRelPath at h
  split at h <;> simp_all
  split at h <;> simp_all
  simp_all [List.all_eq_true, isValidSegment]

private theorem splitAux_ne (s sep : String) (b i j : String.Pos.Raw) (r : List String) :
    String.splitOnAux s sep b i j r ≠ [] := by
  fun_induction String.splitOnAux s sep b i j r <;>
    first | assumption | (dsimp; simp)

theorem normalizeRelPath_nonempty_when_required (raw : String) (segs : List String)
    (h : normalizeRelPath raw false = some segs) :
    segs ≠ [] := by
  have hs : raw.splitOn "/" ≠ [] := by simp [String.splitOn, splitAux_ne]
  unfold normalizeRelPath at h
  split at h <;> simp_all [List.all_eq_true]

theorem resolveInWorkspace_file_strict (root : List String) (raw : String) (resolved : List String)
    (h : resolveInWorkspace root raw false = some resolved) :
    isStrictDescendant root resolved = true := by
  simp only [resolveInWorkspace] at h
  cases hn : normalizeRelPath raw false with
  | none => simp [hn] at h
  | some segs =>
    simp [hn] at h
    subst resolved
    have hs := normalizeRelPath_nonempty_when_required raw segs hn
    simp [isStrictDescendant, (isWithinRoot_iff_prefix _ _).2 (List.prefix_append _ _), List.length_pos_iff.mpr hs]

theorem resolveAttachment_confined (root : List String) (docRaw attRaw : String)
    (resolved : List String) (h : resolveAttachmentInWorkspace root docRaw attRaw = some resolved) :
    isStrictDescendant root resolved = true ∧
      ∃ docSegs, normalizeRelPath docRaw false = some docSegs ∧
        isStrictDescendant (root ++ docSegs.dropLast) resolved = true := by
  unfold resolveAttachmentInWorkspace at h
  cases hd : normalizeRelPath docRaw false with
  | none => simp [hd] at h
  | some doc =>
    cases ha : normalizeAttachmentPath attRaw with
    | none => simp [hd, ha] at h
    | some att =>
      simp [hd, ha] at h
      subst resolved
      have hn : normalizeRelPath attRaw false = some att := by
        unfold normalizeAttachmentPath at ha
        cases hx : normalizeRelPath attRaw false with
        | none => simp [hx] at ha
        | some xs =>
          simp [hx] at ha
          simp_all
      have hne := normalizeRelPath_nonempty_when_required attRaw att hn
      have hpos : 0 < att.length := List.length_pos_iff.mpr hne
      constructor
      · unfold isStrictDescendant
        simp only [Bool.and_eq_true]
        constructor
        · exact (isWithinRoot_iff_prefix _ _).2 ⟨doc.dropLast ++ att, by simp⟩
        · simp only [decide_eq_true_eq, List.length_append]
          omega
      · refine ⟨doc, rfl, ?_⟩
        unfold isStrictDescendant
        simp only [Bool.and_eq_true]
        constructor
        · exact (isWithinRoot_iff_prefix _ _).2 (by simp)
        · simp only [decide_eq_true_eq, List.length_append]
          omega

theorem authorize_loopback_requires_loopback_host (pol : ServePolicy) (tok : String)
    (req : RequestContext) (hlb : pol.loopback = true)
    (hallow : authorizeRequest pol tok req = .allow) :
    ∃ raw hp, req.hostHeader = some raw ∧ parseHostPort raw = some hp ∧
      isLoopbackHost hp.host = true ∧ hp.port.getD 80 = pol.boundPort := by
  cases hhost : req.hostHeader with
  | none =>
    simp [authorizeRequest, hhost] at hallow
  | some raw =>
    cases hparse : parseHostPort raw with
    | none =>
      simp [authorizeRequest, hhost, hparse] at hallow
    | some hp =>
      have hall : isAllowedHost pol hp = true := by
        cases hok : isAllowedHost pol hp
        · simp [authorizeRequest, hhost, hparse, hok] at hallow
        · rfl
      simp [isAllowedHost, hlb] at hall
      exact ⟨raw, hp, rfl, hparse, hall.2, hall.1⟩

theorem authorize_rejects_cross_origin (pol : ServePolicy) (tok : String)
    (req : RequestContext) (orig : String) (horig : req.originHeader = some orig)
    (hallow : authorizeRequest pol tok req = .allow) :
    ∃ raw hp ohp, req.hostHeader = some raw ∧ parseHostPort raw = some hp ∧
      parseOrigin orig = some ("http", ohp) ∧
      asciiLower ohp.host = asciiLower hp.host ∧
      ohp.port.getD 80 = pol.boundPort := by
  cases hhost : req.hostHeader with
  | none =>
    simp [authorizeRequest, hhost] at hallow
  | some raw =>
    cases hparse : parseHostPort raw with
    | none =>
      simp [authorizeRequest, hhost, hparse] at hallow
    | some hp =>
      cases hok : isAllowedHost pol hp with
      | false =>
        simp [authorizeRequest, hhost, hparse, hok] at hallow
      | true =>
        cases horigp : parseOrigin orig with
        | none =>
          simp [authorizeRequest, hhost, hparse, hok, horig, horigp] at hallow
        | some p =>
          rcases p with ⟨scheme, ohp⟩
          have hm : (scheme == "http" && asciiLower ohp.host == asciiLower hp.host &&
              ohp.port.getD 80 == pol.boundPort) = true := by
            cases hchk : (scheme == "http" && asciiLower ohp.host == asciiLower hp.host &&
                ohp.port.getD 80 == pol.boundPort)
            · simp [authorizeRequest, hhost, hparse, hok, horig, horigp, hchk] at hallow
            · rfl
          simp only [Bool.and_eq_true, beq_iff_eq] at hm
          rcases hm with ⟨⟨hscheme, hlower⟩, hport⟩
          subst hscheme
          exact ⟨raw, hp, ohp, rfl, hparse, rfl, hlower, hport⟩

private theorem authorizeRequest_tail_ne_allow (pol : ServePolicy) (tok : String)
    (req : RequestContext) (origOk : Bool)
    (hro : pol.readonly = true) (hmut : req.route = .apiMutate) :
    (if !origOk then AuthDecision.denyOrigin
     else if !isAllowedMethod req.route req.method then .denyMethod
     else if pol.readonly && req.route == .apiMutate then .denyReadonly
     else if req.route == .publicStatic || req.route == .bootstrap then .allow
     else if req.headerToken == some tok || (req.route == .apiEvents && req.queryToken == some tok) then .allow
     else .denyToken) ≠ .allow := by
  cases origOk
  · simp
  · cases hm : isAllowedMethod req.route req.method
    · simp
    · have hEq : (RouteClass.apiMutate == RouteClass.apiMutate) = true := rfl
      simp [hro, hmut, hEq]

theorem authorize_readonly_blocks_mutations (pol : ServePolicy) (tok : String)
    (req : RequestContext) (hro : pol.readonly = true) (hmut : req.route = .apiMutate) :
    authorizeRequest pol tok req ≠ .allow := by
  unfold authorizeRequest
  cases req.hostHeader.bind parseHostPort with
  | none => simp
  | some hp =>
    simp only
    cases isAllowedHost pol hp
    · simp
    · simp only [Bool.not_true, Bool.false_eq_true, ↓reduceIte]
      exact authorizeRequest_tail_ne_allow pol tok req _ hro hmut

private theorem authorizeRequest_tail_api_token (pol : ServePolicy) (tok : String)
    (req : RequestContext) (origOk : Bool)
    (hroute : req.route = .apiRead ∨ req.route = .apiSession ∨ req.route = .apiMutate)
    (hallow : (if !origOk then AuthDecision.denyOrigin
     else if !isAllowedMethod req.route req.method then .denyMethod
     else if pol.readonly && req.route == .apiMutate then .denyReadonly
     else if req.route == .publicStatic || req.route == .bootstrap then .allow
     else if req.headerToken == some tok || (req.route == .apiEvents && req.queryToken == some tok) then .allow
     else .denyToken) = .allow) :
    req.headerToken = some tok := by
  cases origOk
  · simp at hallow
  · cases hm : isAllowedMethod req.route req.method
    · simp [hm] at hallow
    · rcases hroute with hr | hr | hr <;> cases hro : pol.readonly <;>
        (simp [hr, hro, show (RouteClass.apiRead == .apiMutate) = false from rfl,
          show (RouteClass.apiRead == .publicStatic) = false from rfl,
          show (RouteClass.apiRead == .bootstrap) = false from rfl,
          show (RouteClass.apiRead == .apiEvents) = false from rfl,
          show (RouteClass.apiSession == .apiMutate) = false from rfl,
          show (RouteClass.apiSession == .publicStatic) = false from rfl,
          show (RouteClass.apiSession == .bootstrap) = false from rfl,
          show (RouteClass.apiSession == .apiEvents) = false from rfl,
          show (RouteClass.apiMutate == .apiMutate) = true from rfl,
          show (RouteClass.apiMutate == .publicStatic) = false from rfl,
          show (RouteClass.apiMutate == .bootstrap) = false from rfl,
          show (RouteClass.apiMutate == .apiEvents) = false from rfl] at hallow)
      all_goals (split at hallow <;> simp_all)

theorem authorize_api_requires_token (pol : ServePolicy) (tok : String) (req : RequestContext)
    (hroute : req.route = .apiRead ∨ req.route = .apiSession ∨ req.route = .apiMutate)
    (hallow : authorizeRequest pol tok req = .allow) :
    req.headerToken = some tok := by
  unfold authorizeRequest at hallow
  cases hbind : req.hostHeader.bind parseHostPort with
  | none => simp [hbind] at hallow
  | some hp =>
    simp only [hbind] at hallow
    cases hhost : isAllowedHost pol hp
    · simp [hhost] at hallow
    · simp only [hhost, Bool.not_true, Bool.false_eq_true, ↓reduceIte] at hallow
      exact authorizeRequest_tail_api_token pol tok req _ hroute hallow

private theorem authorizeRequest_tail_events_token (pol : ServePolicy) (tok : String)
    (req : RequestContext) (origOk : Bool)
    (hroute : req.route = .apiEvents)
    (hallow : (if !origOk then AuthDecision.denyOrigin
     else if !isAllowedMethod req.route req.method then .denyMethod
     else if pol.readonly && req.route == .apiMutate then .denyReadonly
     else if req.route == .publicStatic || req.route == .bootstrap then .allow
     else if req.headerToken == some tok || (req.route == .apiEvents && req.queryToken == some tok) then .allow
     else .denyToken) = .allow) :
    req.headerToken = some tok ∨ req.queryToken = some tok := by
  cases origOk
  · simp at hallow
  · cases hm : isAllowedMethod req.route req.method
    · simp [hm] at hallow
    · simp [hroute,
        show (RouteClass.apiEvents == .apiMutate) = false from rfl,
        show (RouteClass.apiEvents == .publicStatic) = false from rfl,
        show (RouteClass.apiEvents == .bootstrap) = false from rfl,
        show (RouteClass.apiEvents == .apiEvents) = true from rfl] at hallow
      split at hallow <;> simp_all
      by_cases h : req.headerToken = some tok
      · exact Or.inl h
      · exact Or.inr (hallow h)

theorem authorize_events_requires_token (pol : ServePolicy) (tok : String) (req : RequestContext)
    (hroute : req.route = .apiEvents) (hallow : authorizeRequest pol tok req = .allow) :
    req.headerToken = some tok ∨ req.queryToken = some tok := by
  unfold authorizeRequest at hallow
  cases hbind : req.hostHeader.bind parseHostPort with
  | none => simp [hbind] at hallow
  | some hp =>
    simp only [hbind] at hallow
    cases hhost : isAllowedHost pol hp
    · simp [hhost] at hallow
    · simp only [hhost, Bool.not_true, Bool.false_eq_true, ↓reduceIte] at hallow
      exact authorizeRequest_tail_events_token pol tok req _ hroute hallow

end Nodetto.Serve
