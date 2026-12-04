//! Pure serve policy corresponding to Nodetto.Serve.Model.
#![allow(dead_code)]
use serde::{Deserialize, Serialize};

pub const MAX_REL_PATH_BYTES: usize = 1024;
pub const MAX_TOKEN_BYTES: usize = 256;
pub const SELF_WRITE_WINDOW_MS: u64 = 500;

pub fn is_safe_segment_char(c: char) -> bool {
    c >= ' ' && c != '\u{7f}' && !matches!(c, '/' | '\\' | ':')
}
pub fn is_valid_segment(s: &str) -> bool {
    !s.is_empty() && s != "." && s != ".." && s.chars().all(is_safe_segment_char)
}
pub fn is_valid_attachment_segment(s: &str) -> bool {
    is_valid_segment(s) && !s.starts_with(' ') && !s.ends_with(' ') && !s.contains(['%', '?', '#'])
}
pub fn normalize_rel_path(raw: &str, allow_empty: bool) -> Option<Vec<String>> {
    if raw.len() > MAX_REL_PATH_BYTES {
        return None;
    }
    if raw.is_empty() {
        return allow_empty.then(Vec::new);
    }
    let parts: Vec<_> = raw.split('/').collect();
    parts
        .iter()
        .all(|s| is_valid_segment(s))
        .then(|| parts.iter().map(|s| (*s).to_owned()).collect())
}
pub fn normalize_attachment_path(raw: &str) -> Option<Vec<String>> {
    let parts = normalize_rel_path(raw, false)?;
    parts
        .iter()
        .all(|s| is_valid_attachment_segment(s))
        .then_some(parts)
}
pub fn is_within_root(root: &[String], target: &[String]) -> bool {
    target.starts_with(root)
}
pub fn is_strict_descendant(root: &[String], target: &[String]) -> bool {
    target.len() > root.len() && is_within_root(root, target)
}
pub fn resolve_in_workspace(root: &[String], raw: &str, allow_empty: bool) -> Option<Vec<String>> {
    let mut result = root.to_vec();
    result.extend(normalize_rel_path(raw, allow_empty)?);
    Some(result)
}
pub fn resolve_attachment_in_workspace(
    root: &[String],
    doc: &str,
    att: &str,
) -> Option<Vec<String>> {
    let mut result = root.to_vec();
    let mut doc = normalize_rel_path(doc, false)?;
    doc.pop();
    result.extend(doc);
    result.extend(normalize_attachment_path(att)?);
    Some(result)
}
pub fn canonical_host(host: &str) -> String {
    host.strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(host)
        .to_ascii_lowercase()
}
pub fn is_loopback_host(host: &str) -> bool {
    matches!(
        canonical_host(host).as_str(),
        "127.0.0.1" | "localhost" | "::1"
    )
}
pub fn is_wildcard_host(host: &str) -> bool {
    matches!(canonical_host(host).as_str(), "0.0.0.0" | "::")
}
pub fn is_valid_token_char(c: char) -> bool {
    ('!'..='~').contains(&c)
}
pub fn is_valid_token(s: &str) -> bool {
    !s.is_empty() && s.len() <= MAX_TOKEN_BYTES && s.chars().all(is_valid_token_char)
}
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServeConfigInput {
    pub host: String,
    pub port: u64,
    pub token: Option<String>,
    pub readonly: bool,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ConfigError {
    EmptyHost,
    PortOutOfRange,
    NonLoopbackRequiresToken,
    InvalidToken,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServePolicy {
    pub bind_host: String,
    pub bound_port: u64,
    pub loopback: bool,
    pub wildcard: bool,
    pub readonly: bool,
    pub disclose_token_in_bootstrap: bool,
}
pub fn validate_serve_config(input: &ServeConfigInput) -> Result<ServePolicy, ConfigError> {
    if input.host.is_empty()
        || input.host.len() > 256
        || !input.host.chars().all(is_valid_token_char)
    {
        return Err(ConfigError::EmptyHost);
    }
    if input.port > 65535 {
        return Err(ConfigError::PortOutOfRange);
    }
    if input.token.as_deref().is_some_and(|t| !is_valid_token(t)) {
        return Err(ConfigError::InvalidToken);
    }
    if !is_loopback_host(&input.host) && input.token.is_none() {
        return Err(ConfigError::NonLoopbackRequiresToken);
    }
    Ok(ServePolicy {
        bind_host: canonical_host(&input.host),
        bound_port: input.port,
        loopback: is_loopback_host(&input.host),
        wildcard: is_wildcard_host(&input.host),
        readonly: input.readonly,
        disclose_token_in_bootstrap: is_loopback_host(&input.host),
    })
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostPort {
    pub host: String,
    pub port: Option<u64>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HttpMethod {
    Get,
    Head,
    Post,
    Put,
    Delete,
    Options,
    Other,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RouteClass {
    PublicStatic,
    Bootstrap,
    ApiRead,
    ApiSession,
    ApiMutate,
    ApiEvents,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AuthDecision {
    Allow,
    DenyHost,
    DenyOrigin,
    DenyToken,
    DenyReadonly,
    DenyMethod,
}
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestContext {
    pub method: HttpMethod,
    pub route: RouteClass,
    pub host_header: Option<String>,
    pub origin_header: Option<String>,
    pub header_token: Option<String>,
    pub query_token: Option<String>,
}
pub fn parse_port(raw: &str) -> Option<u64> {
    if raw.is_empty()
        || (raw.len() > 1 && raw.starts_with('0'))
        || !raw.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    raw.parse::<u64>().ok().filter(|n| (1..=65535).contains(n))
}
// Equivalent to the model's IPv6 grammar, including its embedded IPv4 rules.
fn ipv6_literal(host: &str) -> bool {
    fn group(s: &str) -> bool {
        !s.is_empty() && s.len() <= 4 && s.bytes().all(|b| b.is_ascii_hexdigit())
    }
    fn ipv4(s: &str) -> bool {
        let p: Vec<_> = s.split('.').collect();
        p.len() == 4
            && p.iter().all(|s| {
                !s.is_empty()
                    && s.len() <= 3
                    && (s.len() == 1 || !s.starts_with('0'))
                    && s.bytes().all(|b| b.is_ascii_digit())
                    && s.parse::<u16>().is_ok_and(|n| n <= 255)
            })
    }
    fn units(groups: &[&str]) -> Option<usize> {
        if groups.is_empty() {
            return Some(0);
        }
        let (last, rest) = groups.split_last()?;
        if last.contains('.') {
            (ipv4(last) && rest.iter().all(|s| group(s))).then_some(rest.len() + 2)
        } else {
            groups.iter().all(|s| group(s)).then_some(groups.len())
        }
    }
    let parts: Vec<_> = host.split("::").collect();
    match parts.as_slice() {
        [whole] => units(&whole.split(':').collect::<Vec<_>>()) == Some(8),
        [left, right] => {
            let mut groups: Vec<&str> = if left.is_empty() {
                vec![]
            } else {
                left.split(':').collect()
            };
            if !right.is_empty() {
                groups.extend(right.split(':'));
            }
            !left.contains('.') && units(&groups).is_some_and(|n| n < 8)
        }
        _ => false,
    }
}
pub fn parse_host_port(raw: &str) -> Option<HostPort> {
    let bracketed = raw.starts_with('[');
    let (host, port) = if bracketed {
        let (h, tail) = raw.strip_prefix('[')?.split_once(']')?;
        let port = if tail.is_empty() {
            None
        } else {
            Some(parse_port(tail.strip_prefix(':')?)?)
        };
        (h, port)
    } else {
        let mut parts = raw.split(':');
        let h = parts.next()?;
        let port = match parts.next() {
            Some(p) => Some(parse_port(p)?),
            None => None,
        };
        if parts.next().is_some() {
            return None;
        }
        (h, port)
    };
    if host.is_empty()
        || !host.bytes().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-') || (bracketed && c == b':')
        })
        || (bracketed && !ipv6_literal(host))
    {
        return None;
    }
    Some(HostPort {
        host: host.to_owned(),
        port,
    })
}
pub fn parse_origin(raw: &str) -> Option<(String, HostPort)> {
    let (scheme, authority) = raw.split_once("://")?;
    if scheme != "http" {
        return None;
    }
    Some((scheme.to_owned(), parse_host_port(authority)?))
}
pub fn is_allowed_host(pol: &ServePolicy, hp: &HostPort) -> bool {
    hp.port.unwrap_or(80) == pol.bound_port
        && if pol.loopback {
            is_loopback_host(&hp.host)
        } else {
            pol.wildcard || is_loopback_host(&hp.host) || canonical_host(&hp.host) == pol.bind_host
        }
}
pub fn is_allowed_method(route: RouteClass, method: HttpMethod) -> bool {
    match route {
        RouteClass::PublicStatic => matches!(method, HttpMethod::Get | HttpMethod::Head),
        RouteClass::Bootstrap | RouteClass::ApiRead | RouteClass::ApiEvents => {
            method == HttpMethod::Get
        }
        RouteClass::ApiSession => matches!(method, HttpMethod::Post | HttpMethod::Delete),
        RouteClass::ApiMutate => matches!(method, HttpMethod::Put | HttpMethod::Post),
    }
}
fn token_eq(a: &str, b: &str) -> bool {
    let x = a.as_bytes();
    let y = b.as_bytes();
    let mut diff = x.len() ^ y.len();
    for i in 0..x.len().max(y.len()) {
        diff |= usize::from(x.get(i).copied().unwrap_or(0) ^ y.get(i).copied().unwrap_or(0));
    }
    diff == 0
}
pub fn authorize_request(pol: &ServePolicy, expected: &str, req: &RequestContext) -> AuthDecision {
    let Some(hp) = req.host_header.as_deref().and_then(parse_host_port) else {
        return AuthDecision::DenyHost;
    };
    if !is_allowed_host(pol, &hp) {
        return AuthDecision::DenyHost;
    }
    if let Some(origin) = &req.origin_header {
        if !parse_origin(origin).is_some_and(|(_, o)| {
            o.host.eq_ignore_ascii_case(&hp.host) && o.port.unwrap_or(80) == pol.bound_port
        }) {
            return AuthDecision::DenyOrigin;
        }
    }
    if !is_allowed_method(req.route, req.method) {
        return AuthDecision::DenyMethod;
    }
    if pol.readonly && req.route == RouteClass::ApiMutate {
        return AuthDecision::DenyReadonly;
    }
    if matches!(req.route, RouteClass::PublicStatic | RouteClass::Bootstrap)
        || req
            .header_token
            .as_deref()
            .is_some_and(|t| token_eq(t, expected))
        || (req.route == RouteClass::ApiEvents
            && req
                .query_token
                .as_deref()
                .is_some_and(|t| token_eq(t, expected)))
    {
        AuthDecision::Allow
    } else {
        AuthDecision::DenyToken
    }
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfWrite {
    pub path: Vec<String>,
    pub digest: String,
    pub expires_at_ms: u64,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchState {
    pub watched: Option<Vec<String>>,
    pub last_self_write: Option<SelfWrite>,
}
pub fn watch_set(mut st: WatchState, path: Vec<String>) -> WatchState {
    st.watched = Some(path);
    st.last_self_write = None;
    st
}
pub fn watch_clear(mut st: WatchState) -> WatchState {
    st.watched = None;
    st.last_self_write = None;
    st
}
pub fn record_self_write(
    mut st: WatchState,
    path: Vec<String>,
    digest: String,
    now_ms: u64,
) -> WatchState {
    st.last_self_write = Some(SelfWrite {
        path,
        digest,
        expires_at_ms: now_ms.saturating_add(SELF_WRITE_WINDOW_MS),
    });
    st
}
pub fn on_fs_event(
    mut st: WatchState,
    path: &[String],
    digest: &str,
    now_ms: u64,
) -> (bool, WatchState) {
    if st.watched.as_deref() != Some(path)
        || st
            .last_self_write
            .as_ref()
            .is_some_and(|w| w.path == path && w.digest == digest && now_ms <= w.expires_at_ms)
    {
        return (false, st);
    }
    st.last_self_write = None;
    (true, st)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::collections::BTreeMap;
    fn string(v: &Value, k: &str) -> String {
        v[k].as_str().unwrap().to_owned()
    }
    fn list(v: &Value, k: &str) -> Vec<String> {
        serde_json::from_value(v[k].clone()).unwrap()
    }
    #[test]
    fn serve_policy_vectors() {
        let data: Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../formal/vectors/serve.json"
        )))
        .unwrap();
        let mut counts = BTreeMap::new();
        for (index, case) in data["cases"].as_array().unwrap().iter().enumerate() {
            let name = case["fn"].as_str().unwrap();
            *counts.entry(name).or_insert(0) += 1;
            let input = &case["in"];
            let out = match name {
                "normalizeRelPath" => {
                    json!({"ok": normalize_rel_path(&string(input, "raw"), input["allowEmpty"].as_bool().unwrap())})
                }
                "resolveInWorkspace" => {
                    json!({"ok": resolve_in_workspace(&list(input, "root"), &string(input, "raw"), input["allowEmpty"].as_bool().unwrap())})
                }
                "resolveAttachmentInWorkspace" => {
                    json!({"ok": resolve_attachment_in_workspace(&list(input, "root"), &string(input, "docRaw"), &string(input, "attRaw"))})
                }
                "isWithinRoot" => {
                    json!({"ok": is_within_root(&list(input, "root"), &list(input, "target"))})
                }
                "validateServeConfig" => {
                    match validate_serve_config(&serde_json::from_value(input.clone()).unwrap()) {
                        Ok(p) => json!({"ok": p}),
                        Err(e) => json!({"error": e}),
                    }
                }
                "authorizeRequest" => {
                    json!({"ok": authorize_request(&serde_json::from_value(input["policy"].clone()).unwrap(), &string(input, "expectedToken"), &serde_json::from_value(input["request"].clone()).unwrap())})
                }
                "onFsEvent" => {
                    let (emit, state) = on_fs_event(
                        serde_json::from_value(input["state"].clone()).unwrap(),
                        &list(input, "eventPath"),
                        &string(input, "eventDigest"),
                        input["nowMs"].as_u64().unwrap(),
                    );
                    json!({"ok": {"emit": emit, "state": state}})
                }
                _ => panic!("unknown vector group {name}"),
            };
            assert_eq!(out, case["out"], "vector {index} ({name})");
        }
        assert_eq!(
            counts,
            BTreeMap::from([
                ("normalizeRelPath", 58),
                ("resolveInWorkspace", 29),
                ("resolveAttachmentInWorkspace", 29),
                ("isWithinRoot", 25),
                ("validateServeConfig", 48),
                ("authorizeRequest", 285),
                ("onFsEvent", 20)
            ])
        );
    }
    #[test]
    fn serve_policy_percent_roundtrip() {
        use percent_encoding::{percent_decode_str, utf8_percent_encode, NON_ALPHANUMERIC};
        let original = "local+demo%20&a=b";
        let encoded = utf8_percent_encode(original, NON_ALPHANUMERIC).to_string();
        assert_eq!(
            percent_decode_str(&encoded).decode_utf8().unwrap(),
            original
        );
    }
}
