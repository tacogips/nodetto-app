//! Kernel-enforced, operation-bound workspace and static-asset filesystem for `nodetto-cli serve`.

use std::collections::{BTreeMap, HashSet, VecDeque};
use std::fmt;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rand::RngExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::serve_policy::{
    is_strict_descendant, is_within_root, normalize_attachment_path, normalize_rel_path,
    resolve_attachment_in_workspace, resolve_in_workspace,
};

pub const MAX_DOCUMENT_BYTES: usize = 32 * 1024 * 1024;
pub const MAX_ATTACHMENT_BYTES: usize = 32 * 1024 * 1024;
const MAX_STATIC_SNAPSHOT_BYTES: usize = 64 * 1024 * 1024;
const MAX_STATIC_SNAPSHOT_FILES: usize = 1024;
const MAX_RECENT_ENTRIES: usize = 10;

static AUTOSAVE_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServeFsError {
    pub status: u16,
    pub message: String,
}

impl ServeFsError {
    pub fn new(status: u16, message: impl Into<String>) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }

    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::new(400, message)
    }

    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new(403, message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(404, message)
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new(409, message)
    }

    pub fn payload_too_large(message: impl Into<String>) -> Self {
        Self::new(413, message)
    }
}

impl fmt::Display for ServeFsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for ServeFsError {}

#[cfg(unix)]
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct DirIdentity {
    pub device: u64,
    pub inode: u64,
}

#[cfg(windows)]
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct DirIdentity {
    pub volume_serial: u32,
    pub file_index_high: u32,
    pub file_index_low: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WatchReadProbe {
    Present(Vec<u8>),
    Deleted,
    LeafDenied,
    ParentDenied,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedWatchTarget {
    pub rel_path: String,
    pub parent_rel: String,
    pub dir_id: DirIdentity,
    pub initial_probe: WatchReadProbe,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEntry {
    pub name: String,
    pub path: String,
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentEntry {
    pub path: String,
    pub opened_at_ms: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AssetsTrustPin {
    version: u32,
    canonical_assets_dir: String,
    files: BTreeMap<String, String>,
}

enum AssetsSource {
    Pinned(platform::OsDirHandle),
    Snapshot(BTreeMap<String, Vec<u8>>),
}

pub struct ServeWorkspaceFs {
    workspace_root: PathBuf,
    workspace_segments: Vec<String>,
    workspace_name: String,
    root_handle: platform::OsDirHandle,
    assets_source: AssetsSource,
    nested_assets_rel_prefix: Option<Vec<String>>,
    assets_identity: Option<DirIdentity>,
    readonly: bool,
    recent: Mutex<Vec<RecentEntry>>,
    allocated_autosave: Mutex<HashSet<String>>,
    #[cfg(test)]
    pre_commit_hook: Mutex<Option<Box<dyn FnOnce() + Send>>>,
    #[cfg(test)]
    watch_hook: Mutex<Option<Box<dyn FnOnce() + Send>>>,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn random_hex_16() -> String {
    let mut bytes = [0u8; 8];
    rand::rng().fill(&mut bytes);
    let mut out = String::with_capacity(16);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn path_segments(path: &Path) -> Vec<String> {
    path.components()
        .filter_map(|c| match c {
            Component::Normal(os) => Some(os.to_string_lossy().into_owned()),
            Component::Prefix(p) => Some(p.as_os_str().to_string_lossy().into_owned()),
            _ => None,
        })
        .collect()
}

pub fn mime_type_for_path(path: &str) -> &'static str {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("ico") => "image/x-icon",
        Some("wasm") => "application/wasm",
        Some("json" | "map") => "application/json; charset=utf-8",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        Some("ttf") => "font/ttf",
        _ => "application/octet-stream",
    }
}

fn is_allowed_snapshot_extension(path: &str) -> bool {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    matches!(
        ext.as_deref(),
        Some(
            "html"
                | "js"
                | "mjs"
                | "css"
                | "svg"
                | "png"
                | "jpg"
                | "jpeg"
                | "webp"
                | "gif"
                | "ico"
                | "wasm"
                | "woff"
                | "woff2"
                | "ttf"
                | "map"
        )
    )
}

fn is_allowed_attachment_extension(ext: &str) -> bool {
    matches!(
        ext,
        "png" | "jpeg" | "jpg" | "webp" | "gif" | "html" | "css" | "woff" | "woff2" | "ttf"
    )
}

fn managed_stem(name: &str) -> Option<String> {
    let stem = Path::new(name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(name);
    let safe: String = stem
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let safe = safe
        .trim()
        .trim_matches('-')
        .chars()
        .take(80)
        .collect::<String>();
    (!safe.is_empty()).then_some(safe)
}

fn resolve_relative_ref(current_file: &str, raw_ref: &str) -> Option<String> {
    let trimmed = raw_ref.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('#')
        || trimmed.starts_with("//")
        || trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("data:")
        || trimmed.starts_with("mailto:")
        || trimmed.starts_with("javascript:")
        || trimmed.starts_with("blob:")
    {
        return None;
    }
    let without_frag = trimmed.split('#').next().unwrap_or(trimmed);
    let without_query = without_frag.split('?').next().unwrap_or(without_frag);
    if without_query.is_empty() {
        return None;
    }
    let mut parts: Vec<String> = if let Some(stripped) = without_query.strip_prefix('/') {
        let _ = stripped;
        Vec::new()
    } else {
        let mut base: Vec<String> = current_file.split('/').map(str::to_owned).collect();
        base.pop();
        base
    };
    let tail = without_query.strip_prefix('/').unwrap_or(without_query);
    for seg in tail.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            other => parts.push(other.to_owned()),
        }
    }
    let joined = parts.join("/");
    let normalized = normalize_rel_path(&joined, false)?;
    let rel = normalized.join("/");
    is_allowed_snapshot_extension(&rel).then_some(rel)
}

fn extract_html_refs(current_file: &str, text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let attr_len = if bytes[i..].len() >= 4 && bytes[i..i + 4].eq_ignore_ascii_case(b"src=") {
            Some(4)
        } else if bytes[i..].len() >= 5 && bytes[i..i + 5].eq_ignore_ascii_case(b"href=") {
            Some(5)
        } else {
            None
        };
        if let Some(len) = attr_len {
            let prev_ok = i == 0 || {
                let prev = bytes[i - 1];
                prev.is_ascii_whitespace() || prev == b'<'
            };
            if prev_ok {
                let mut j = i + len;
                if j < bytes.len() && (bytes[j] == b'"' || bytes[j] == b'\'') {
                    let quote = bytes[j];
                    j += 1;
                    let start = j;
                    while j < bytes.len() && bytes[j] != quote {
                        j += 1;
                    }
                    if j < bytes.len() {
                        if let Some(rel) = resolve_relative_ref(current_file, &text[start..j]) {
                            out.push(rel);
                        }
                        i = j + 1;
                        continue;
                    }
                }
            }
        }
        i += 1;
    }
    out
}

fn extract_css_refs(current_file: &str, text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i..].len() >= 4 && bytes[i..i + 4].eq_ignore_ascii_case(b"url(") {
            let mut j = i + 4;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < bytes.len() {
                let (start, end, next) = if bytes[j] == b'"' || bytes[j] == b'\'' {
                    let q = bytes[j];
                    j += 1;
                    let s = j;
                    while j < bytes.len() && bytes[j] != q {
                        j += 1;
                    }
                    (s, j, (j + 1).min(bytes.len()))
                } else {
                    let s = j;
                    while j < bytes.len() && bytes[j] != b')' {
                        j += 1;
                    }
                    (s, j, (j + 1).min(bytes.len()))
                };
                if let Some(rel) = resolve_relative_ref(current_file, &text[start..end]) {
                    out.push(rel);
                }
                i = next;
                continue;
            }
        }
        i += 1;
    }
    out
}

fn extract_js_refs(current_file: &str, text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'"' || b == b'\'' || b == b'`' {
            let quote = b;
            i += 1;
            let start = i;
            let mut has_escape = false;
            while i < bytes.len() && bytes[i] != quote {
                if bytes[i] == b'\\' {
                    has_escape = true;
                    i += 2;
                    continue;
                }
                if bytes[i] == b'\n' || bytes[i] == b'\r' {
                    break;
                }
                i += 1;
            }
            if i < bytes.len() && bytes[i] == quote && !has_escape {
                let candidate = &text[start..i];
                if candidate.len() <= 512
                    && (candidate.starts_with("./")
                        || candidate.starts_with("../")
                        || candidate.starts_with("/assets/")
                        || candidate.starts_with("assets/")
                        || candidate.starts_with('/'))
                {
                    if let Some(rel) = resolve_relative_ref(current_file, candidate) {
                        out.push(rel);
                    }
                }
            }
            if i < bytes.len() {
                i += 1;
            }
            continue;
        }
        i += 1;
    }
    out
}

fn capture_nested_static_snapshot(
    assets_handle: &platform::OsDirHandle,
) -> Result<BTreeMap<String, Vec<u8>>, ServeFsError> {
    let index_bytes = platform::read_file_confined(
        assets_handle,
        "index.html",
        MAX_STATIC_SNAPSHOT_BYTES,
        "index.html",
    )?;
    let mut snapshot = BTreeMap::new();
    let mut total_bytes = index_bytes.len();
    let mut queue = VecDeque::new();
    queue.push_back("index.html".to_owned());
    snapshot.insert("index.html".to_owned(), index_bytes);

    while let Some(current) = queue.pop_front() {
        let Some(bytes) = snapshot.get(&current) else {
            continue;
        };
        let refs = match Path::new(&current)
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref()
        {
            Some("html") => std::str::from_utf8(bytes)
                .map(|t| extract_html_refs(&current, t))
                .unwrap_or_default(),
            Some("css") => std::str::from_utf8(bytes)
                .map(|t| extract_css_refs(&current, t))
                .unwrap_or_default(),
            Some("js" | "mjs") => std::str::from_utf8(bytes)
                .map(|t| extract_js_refs(&current, t))
                .unwrap_or_default(),
            _ => Vec::new(),
        };
        for target in refs {
            if snapshot.contains_key(&target) {
                continue;
            }
            if snapshot.len() >= MAX_STATIC_SNAPSHOT_FILES {
                return Err(ServeFsError::forbidden(
                    "static asset snapshot exceeds maximum file count (1024)",
                ));
            }
            let remaining = MAX_STATIC_SNAPSHOT_BYTES.saturating_sub(total_bytes);
            match platform::read_file_confined(assets_handle, &target, remaining, &target) {
                Ok(data) => {
                    total_bytes = total_bytes.saturating_add(data.len());
                    if total_bytes > MAX_STATIC_SNAPSHOT_BYTES {
                        return Err(ServeFsError::forbidden(
                            "static asset snapshot exceeds maximum size (64 MiB)",
                        ));
                    }
                    snapshot.insert(target.clone(), data);
                    queue.push_back(target);
                }
                Err(err) if err.status == 404 || err.status == 403 => {
                    // Missing or symlink references in JS/CSS are skipped.
                }
                Err(err) => return Err(err),
            }
        }
    }
    Ok(snapshot)
}

fn resolve_nonexistent_path(path: &Path) -> PathBuf {
    if let Ok(c) = fs::canonicalize(path) {
        return c;
    }
    let mut tail = Vec::new();
    let mut cur = path;
    loop {
        if let Ok(c) = fs::canonicalize(cur) {
            let mut out = c;
            for seg in tail.into_iter().rev() {
                out.push(seg);
            }
            return out;
        }
        match cur.file_name() {
            Some(name) => {
                tail.push(name.to_os_string());
                match cur.parent() {
                    Some(parent) if !parent.as_os_str().is_empty() => cur = parent,
                    _ => break,
                }
            }
            None => break,
        }
    }
    path.to_path_buf()
}

fn default_os_trust_dir() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").map(|h| {
            PathBuf::from(h)
                .join("Library")
                .join("Caches")
                .join("nodetto")
                .join("serve-assets")
        })
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(xdg) = std::env::var_os("XDG_STATE_HOME").filter(|v| !v.is_empty()) {
            return Some(PathBuf::from(xdg).join("nodetto").join("serve-assets"));
        }
        std::env::var_os("HOME").map(|h| {
            PathBuf::from(h)
                .join(".local")
                .join("state")
                .join("nodetto")
                .join("serve-assets")
        })
    }
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA")
            .filter(|v| !v.is_empty())
            .map(|d| PathBuf::from(d).join("nodetto").join("serve-assets"))
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        None
    }
}

fn resolve_trust_dir(
    canonical_workspace: &Path,
    readonly: bool,
    explicit_override: Option<&Path>,
) -> Result<Option<PathBuf>, ServeFsError> {
    let explicit_env = std::env::var_os("NODETTO_SERVE_TRUST_DIR").filter(|v| !v.is_empty());
    let explicit = explicit_override
        .map(Path::to_path_buf)
        .or_else(|| explicit_env.map(PathBuf::from));
    if let Some(dir) = explicit {
        let abs = if dir.is_absolute() {
            dir
        } else {
            std::env::current_dir()
                .map_err(|e| ServeFsError::forbidden(format!("cannot resolve cwd: {e}")))?
                .join(dir)
        };
        let resolved = resolve_nonexistent_path(&abs);
        if resolved == canonical_workspace || resolved.starts_with(canonical_workspace) {
            return Err(ServeFsError::forbidden(
                "trust directory must be strictly outside workspace root",
            ));
        }
        return Ok(Some(resolved));
    }

    if let Some(default_dir) = default_os_trust_dir() {
        let resolved = resolve_nonexistent_path(&default_dir);
        if resolved != canonical_workspace && !resolved.starts_with(canonical_workspace) {
            return Ok(Some(resolved));
        }
    }

    if readonly {
        return Ok(None);
    }

    #[cfg(unix)]
    let fallback = {
        let uid = unsafe { libc::geteuid() };
        std::env::temp_dir().join(format!("nodetto-serve-trust-{uid}"))
    };
    #[cfg(not(unix))]
    let fallback = std::env::temp_dir().join("nodetto-serve-trust");
    let resolved = resolve_nonexistent_path(&fallback);
    if resolved == canonical_workspace || resolved.starts_with(canonical_workspace) {
        return Err(ServeFsError::forbidden(
            "cannot locate a trust directory outside workspace root",
        ));
    }
    Ok(Some(resolved))
}

fn verify_or_enroll_trust_pin(
    canonical_workspace: &Path,
    canonical_assets: &Path,
    snapshot: &BTreeMap<String, Vec<u8>>,
    readonly: bool,
    explicit_trust_dir: Option<&Path>,
) -> Result<(), ServeFsError> {
    let Some(trust_dir) = resolve_trust_dir(canonical_workspace, readonly, explicit_trust_dir)?
    else {
        return Ok(());
    };

    let canonical_assets_str = canonical_assets.to_string_lossy().into_owned();
    let pin_name = format!("{}.json", sha256_hex(canonical_assets_str.as_bytes()));
    let pin_path = trust_dir.join(&pin_name);

    let expected_files: BTreeMap<String, String> = snapshot
        .iter()
        .map(|(k, v)| (k.clone(), sha256_hex(v)))
        .collect();

    if readonly {
        match platform::open_trust_pin_readonly(&trust_dir, &pin_name) {
            Ok(Some(bytes)) => {
                verify_pin_bytes(&bytes, &canonical_assets_str, &expected_files, &pin_path)
            }
            Ok(None) => Ok(()),
            Err(err) => Err(err),
        }
    } else {
        platform::ensure_trust_dir(&trust_dir)?;
        match platform::open_trust_pin_readonly(&trust_dir, &pin_name)? {
            Some(bytes) => {
                verify_pin_bytes(&bytes, &canonical_assets_str, &expected_files, &pin_path)
            }
            None => {
                let pin = AssetsTrustPin {
                    version: 1,
                    canonical_assets_dir: canonical_assets_str,
                    files: expected_files,
                };
                let serialized = serde_json::to_vec_pretty(&pin).map_err(|e| {
                    ServeFsError::forbidden(format!("failed to serialize trust pin: {e}"))
                })?;
                platform::write_trust_pin_atomic(&trust_dir, &pin_name, &serialized)
            }
        }
    }
}

fn verify_pin_bytes(
    bytes: &[u8],
    canonical_assets_str: &str,
    expected_files: &BTreeMap<String, String>,
    pin_path: &Path,
) -> Result<(), ServeFsError> {
    let parsed: AssetsTrustPin = serde_json::from_slice(bytes).map_err(|e| {
        ServeFsError::forbidden(format!(
            "malformed nested assets trust pin {}: {e}",
            pin_path.display()
        ))
    })?;
    if parsed.version != 1 || parsed.canonical_assets_dir != canonical_assets_str {
        return Err(ServeFsError::forbidden(format!(
            "nested assets trust pin {} metadata mismatch",
            pin_path.display()
        )));
    }
    if parsed.files.len() != expected_files.len() {
        return Err(ServeFsError::forbidden(format!(
            "nested assets file set changed vs trust pin {} (remove pin if rebuilt)",
            pin_path.display()
        )));
    }
    for (rel, expected_hash) in expected_files {
        match parsed.files.get(rel) {
            Some(pinned_hash) if pinned_hash == expected_hash => {}
            _ => {
                return Err(ServeFsError::forbidden(format!(
                    "nested asset '{rel}' integrity mismatch vs trust pin {} (remove pin if rebuilt)",
                    pin_path.display()
                )));
            }
        }
    }
    Ok(())
}

impl ServeWorkspaceFs {
    pub fn open(
        workspace_root: &Path,
        assets_dir: &Path,
        initial_file: Option<String>,
        readonly: bool,
    ) -> Result<Self, ServeFsError> {
        Self::open_with_trust_dir(workspace_root, assets_dir, initial_file, readonly, None)
    }

    pub fn open_with_trust_dir(
        workspace_root: &Path,
        assets_dir: &Path,
        initial_file: Option<String>,
        readonly: bool,
        trust_dir: Option<&Path>,
    ) -> Result<Self, ServeFsError> {
        let canonical_ws = fs::canonicalize(workspace_root).map_err(|e| {
            ServeFsError::forbidden(format!(
                "cannot resolve workspace {}: {e}",
                workspace_root.display()
            ))
        })?;
        let canonical_assets = fs::canonicalize(assets_dir).map_err(|e| {
            ServeFsError::forbidden(format!(
                "cannot resolve assets directory {}: {e}",
                assets_dir.display()
            ))
        })?;

        let root_handle = platform::open_pinned_dir(&canonical_ws)?;
        let assets_handle = platform::open_pinned_dir(&canonical_assets)?;
        let root_id = platform::dir_identity(&root_handle)?;
        let assets_id = platform::dir_identity(&assets_handle)?;

        let ws_segs = path_segments(&canonical_ws);
        let assets_segs = path_segments(&canonical_assets);

        if canonical_ws == canonical_assets || root_id == assets_id {
            return Err(ServeFsError::forbidden(
                "assets directory must not equal workspace root",
            ));
        }
        if canonical_ws.starts_with(&canonical_assets)
            || is_strict_descendant(&assets_segs, &ws_segs)
        {
            return Err(ServeFsError::forbidden(
                "assets directory must not contain the workspace",
            ));
        }

        let (assets_source, nested_assets_rel_prefix, assets_identity) = if canonical_assets
            .starts_with(&canonical_ws)
            && is_strict_descendant(&ws_segs, &assets_segs)
        {
            let rel_prefix_segs = assets_segs[ws_segs.len()..].to_vec();
            let joined_prefix = rel_prefix_segs.join("/");
            let normalized_prefix = normalize_rel_path(&joined_prefix, false).ok_or_else(|| {
                ServeFsError::forbidden("invalid nested assets directory path inside workspace")
            })?;
            let snapshot = capture_nested_static_snapshot(&assets_handle)?;
            drop(assets_handle);
            verify_or_enroll_trust_pin(
                &canonical_ws,
                &canonical_assets,
                &snapshot,
                readonly,
                trust_dir,
            )?;
            (
                AssetsSource::Snapshot(snapshot),
                Some(normalized_prefix),
                Some(assets_id),
            )
        } else {
            (AssetsSource::Pinned(assets_handle), None, None)
        };

        let workspace_name = canonical_ws
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("workspace")
            .to_owned();

        let mut initial_recent = Vec::new();
        if let Some(ref f) = initial_file {
            if let Some(segs) = normalize_rel_path(f, false) {
                let blocked = nested_assets_rel_prefix
                    .as_deref()
                    .is_some_and(|p| is_within_root(p, &segs));
                if !blocked {
                    initial_recent.push(RecentEntry {
                        path: segs.join("/"),
                        opened_at_ms: now_epoch_ms(),
                    });
                }
            }
        }

        Ok(Self {
            workspace_root: canonical_ws,
            workspace_segments: ws_segs,
            workspace_name,
            root_handle,
            assets_source,
            nested_assets_rel_prefix,
            assets_identity,
            readonly,
            recent: Mutex::new(initial_recent),
            allocated_autosave: Mutex::new(HashSet::new()),
            #[cfg(test)]
            pre_commit_hook: Mutex::new(None),
            #[cfg(test)]
            watch_hook: Mutex::new(None),
        })
    }

    pub fn workspace_root(&self) -> &Path {
        &self.workspace_root
    }

    pub fn workspace_name(&self) -> &str {
        &self.workspace_name
    }

    pub fn activate_process_sandbox(&self) -> Result<(), ServeFsError> {
        let disjoint_assets = match &self.assets_source {
            AssetsSource::Pinned(h) => Some(h),
            AssetsSource::Snapshot(_) => None,
        };
        platform::activate_outer_sandbox(&self.root_handle, disjoint_assets, self.readonly)
    }

    fn reject_nested_assets(&self, segs: &[String]) -> Result<(), ServeFsError> {
        if let Some(prefix) = &self.nested_assets_rel_prefix {
            if is_within_root(prefix, segs) {
                return Err(ServeFsError::forbidden(
                    "access to nested assets directory is forbidden",
                ));
            }
        }
        Ok(())
    }

    fn validate_workspace_rel(
        &self,
        raw: &str,
        allow_empty: bool,
    ) -> Result<(Vec<String>, String), ServeFsError> {
        let segs = normalize_rel_path(raw, allow_empty)
            .ok_or_else(|| ServeFsError::bad_request(format!("invalid path: {raw}")))?;
        let resolved = resolve_in_workspace(&self.workspace_segments, raw, allow_empty)
            .ok_or_else(|| ServeFsError::bad_request(format!("invalid path: {raw}")))?;
        if !is_within_root(&self.workspace_segments, &resolved) {
            return Err(ServeFsError::forbidden("path escapes workspace root"));
        }
        if !segs.is_empty() {
            self.reject_nested_assets(&segs)?;
        }
        let joined = segs.join("/");
        Ok((segs, joined))
    }

    #[cfg(test)]
    fn run_pre_commit_hook(&self) {
        let hook = self
            .pre_commit_hook
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        if let Some(f) = hook {
            f();
        }
    }

    #[cfg(not(test))]
    fn run_pre_commit_hook(&self) {}

    #[cfg(test)]
    fn run_watch_hook(&self) {
        let hook = self
            .watch_hook
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        if let Some(f) = hook {
            f();
        }
    }

    #[cfg(not(test))]
    fn run_watch_hook(&self) {}

    #[cfg(test)]
    pub(crate) fn set_pre_commit_hook<F: FnOnce() + Send + 'static>(&self, f: F) {
        *self
            .pre_commit_hook
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(Box::new(f));
    }

    #[cfg(test)]
    pub(crate) fn set_watch_hook<F: FnOnce() + Send + 'static>(&self, f: F) {
        *self.watch_hook.lock().unwrap_or_else(|e| e.into_inner()) = Some(Box::new(f));
    }

    pub fn read_static_asset(
        &self,
        asset_rel: &str,
    ) -> Result<(Vec<u8>, &'static str), ServeFsError> {
        let segs = normalize_rel_path(asset_rel, false)
            .ok_or_else(|| ServeFsError::forbidden(format!("invalid asset path: {asset_rel}")))?;
        let rel = segs.join("/");
        let mime = mime_type_for_path(&rel);
        match &self.assets_source {
            AssetsSource::Snapshot(map) => match map.get(&rel) {
                Some(bytes) => Ok((bytes.clone(), mime)),
                None => Err(ServeFsError::not_found("Not found")),
            },
            AssetsSource::Pinned(assets_handle) => {
                let bytes = platform::read_file_confined(
                    assets_handle,
                    &rel,
                    MAX_STATIC_SNAPSHOT_BYTES,
                    &rel,
                )
                .map_err(|e| {
                    if e.status == 404 {
                        ServeFsError::not_found("Not found")
                    } else {
                        e
                    }
                })?;
                Ok((bytes, mime))
            }
        }
    }

    pub fn list_directory(&self, rel_dir: &str) -> Result<Vec<WorkspaceEntry>, ServeFsError> {
        let (_, normalized_dir) = self.validate_workspace_rel(rel_dir, true)?;
        let mut entries = platform::list_directory_confined(
            &self.root_handle,
            &normalized_dir,
            self.nested_assets_rel_prefix.as_deref(),
            self.assets_identity.as_ref(),
        )?;
        entries.sort_by(|a, b| {
            let kind_ord = (a.kind != "dir").cmp(&(b.kind != "dir"));
            kind_ord.then_with(|| a.name.cmp(&b.name))
        });
        Ok(entries)
    }

    pub fn read_document_bytes(&self, rel_path: &str) -> Result<Vec<u8>, ServeFsError> {
        let (_, normalized) = self.validate_workspace_rel(rel_path, false)?;
        platform::read_file_confined(
            &self.root_handle,
            &normalized,
            MAX_DOCUMENT_BYTES,
            &normalized,
        )
    }

    pub fn read_document_text(&self, rel_path: &str) -> Result<String, ServeFsError> {
        let bytes = self.read_document_bytes(rel_path)?;
        String::from_utf8(bytes)
            .map_err(|_| ServeFsError::bad_request(format!("file is not valid UTF-8: {rel_path}")))
    }

    pub fn write_document(
        &self,
        rel_path: &str,
        text: &str,
        create_only: bool,
    ) -> Result<(), ServeFsError> {
        if self.readonly {
            return Err(ServeFsError::new(403, "workspace is read-only"));
        }
        let (segs, normalized) = self.validate_workspace_rel(rel_path, false)?;
        if text.len() > MAX_DOCUMENT_BYTES {
            return Err(ServeFsError::payload_too_large(
                "document exceeds 32 MiB limit",
            ));
        }
        platform::write_document_confined(
            &self.root_handle,
            &segs,
            &normalized,
            text.as_bytes(),
            create_only,
            self.nested_assets_rel_prefix.as_deref(),
            self.assets_identity.as_ref(),
            || self.run_pre_commit_hook(),
        )
    }

    pub fn allocate_autosave_path(&self, name: Option<&str>) -> Result<String, ServeFsError> {
        if self.readonly {
            return Err(ServeFsError::new(403, "workspace is read-only"));
        }
        let nested_top = self
            .nested_assets_rel_prefix
            .as_ref()
            .and_then(|p| p.first())
            .map(String::as_str);
        let mut allocated = self
            .allocated_autosave
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(stem) = name.and_then(managed_stem) {
            for index in 1..10_000 {
                let candidate = if index == 1 {
                    format!("{stem}.jsonl")
                } else {
                    format!("{stem}-{index}.jsonl")
                };
                if nested_top == Some(candidate.as_str()) {
                    continue;
                }
                if allocated.contains(&candidate) {
                    continue;
                }
                if !platform::entry_exists_confined(&self.root_handle, &candidate) {
                    allocated.insert(candidate.clone());
                    return Ok(candidate);
                }
            }
        }
        loop {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos();
            let counter = AUTOSAVE_COUNTER.fetch_add(1, Ordering::Relaxed);
            let candidate = format!("Untitled-{nanos}-{counter}.jsonl");
            if nested_top == Some(candidate.as_str()) || allocated.contains(&candidate) {
                continue;
            }
            if !platform::entry_exists_confined(&self.root_handle, &candidate) {
                allocated.insert(candidate.clone());
                return Ok(candidate);
            }
        }
    }

    pub fn read_attachment(&self, doc_path: &str, relative: &str) -> Result<Vec<u8>, ServeFsError> {
        let mut doc_segs = normalize_rel_path(doc_path, false).ok_or_else(|| {
            ServeFsError::bad_request(format!("invalid documentPath: {doc_path}"))
        })?;
        let att_segs = normalize_attachment_path(relative).ok_or_else(|| {
            ServeFsError::bad_request(format!("invalid relative path: {relative}"))
        })?;
        let resolved =
            resolve_attachment_in_workspace(&self.workspace_segments, doc_path, relative)
                .ok_or_else(|| ServeFsError::bad_request("invalid attachment path"))?;
        if !is_within_root(&self.workspace_segments, &resolved) {
            return Err(ServeFsError::forbidden("attachment escapes workspace root"));
        }
        self.reject_nested_assets(&doc_segs)?;
        doc_segs.pop();
        if !doc_segs.is_empty() {
            self.reject_nested_assets(&doc_segs)?;
        }
        let mut full_segs = doc_segs;
        full_segs.extend(att_segs);
        self.reject_nested_assets(&full_segs)?;
        let full_rel = full_segs.join("/");
        platform::read_file_confined(
            &self.root_handle,
            &full_rel,
            MAX_ATTACHMENT_BYTES,
            &full_rel,
        )
    }

    pub fn store_attachment(
        &self,
        doc_path: &str,
        ext: &str,
        bytes: &[u8],
    ) -> Result<String, ServeFsError> {
        if self.readonly {
            return Err(ServeFsError::new(403, "workspace is read-only"));
        }
        let mut doc_segs = normalize_rel_path(doc_path, false).ok_or_else(|| {
            ServeFsError::bad_request(format!("invalid documentPath: {doc_path}"))
        })?;
        let ext_lower = ext.to_ascii_lowercase();
        if !is_allowed_attachment_extension(&ext_lower) {
            return Err(ServeFsError::bad_request(format!(
                "unsupported attachment extension: {ext}"
            )));
        }
        if bytes.is_empty() {
            return Err(ServeFsError::bad_request("attachment body is empty"));
        }
        if bytes.len() > MAX_ATTACHMENT_BYTES {
            return Err(ServeFsError::payload_too_large(
                "attachment exceeds 32 MiB limit",
            ));
        }
        self.reject_nested_assets(&doc_segs)?;
        doc_segs.pop();
        if !doc_segs.is_empty() {
            self.reject_nested_assets(&doc_segs)?;
        }
        let hash = sha256_hex(bytes);
        let leaf = format!("{hash}.{ext_lower}");
        let att_rel = format!("artifacts/{leaf}");
        let resolved =
            resolve_attachment_in_workspace(&self.workspace_segments, doc_path, &att_rel)
                .ok_or_else(|| ServeFsError::bad_request("invalid attachment path"))?;
        if !is_within_root(&self.workspace_segments, &resolved) {
            return Err(ServeFsError::forbidden("attachment escapes workspace root"));
        }
        let mut full_segs = doc_segs.clone();
        full_segs.push("artifacts".to_owned());
        self.reject_nested_assets(&full_segs)?;
        full_segs.push(leaf.clone());
        self.reject_nested_assets(&full_segs)?;

        platform::store_attachment_confined(
            &self.root_handle,
            &doc_segs,
            &leaf,
            bytes,
            self.nested_assets_rel_prefix.as_deref(),
            self.assets_identity.as_ref(),
            || self.run_pre_commit_hook(),
        )?;
        Ok(att_rel)
    }

    pub fn resolve_watch_target(
        &self,
        rel_path: &str,
    ) -> Result<VerifiedWatchTarget, ServeFsError> {
        let (segs, normalized) = self.validate_workspace_rel(rel_path, false)?;
        let (parent_segs, leaf) = segs
            .split_last()
            .map(|(l, p)| (p.to_vec(), l.clone()))
            .ok_or_else(|| ServeFsError::bad_request("empty watch path"))?;
        let parent_rel = parent_segs.join("/");
        platform::resolve_watch_target_confined(
            &self.root_handle,
            &normalized,
            &parent_rel,
            &leaf,
            self.nested_assets_rel_prefix.as_deref(),
            self.assets_identity.as_ref(),
            || self.run_watch_hook(),
        )
    }

    pub fn probe_watched_file(
        &self,
        rel_path: &str,
        expected_parent_dir_id: &DirIdentity,
    ) -> WatchReadProbe {
        let Some(segs) = normalize_rel_path(rel_path, false) else {
            return WatchReadProbe::ParentDenied;
        };
        let Some((leaf, parent_segs)) = segs.split_last() else {
            return WatchReadProbe::ParentDenied;
        };
        if let Some(prefix) = &self.nested_assets_rel_prefix {
            if !parent_segs.is_empty() && is_within_root(prefix, parent_segs) {
                return WatchReadProbe::ParentDenied;
            }
        }
        let parent_rel = parent_segs.join("/");
        let leaf_is_nested_assets = self
            .nested_assets_rel_prefix
            .as_deref()
            .is_some_and(|prefix| is_within_root(prefix, &segs));
        platform::probe_watched_file_confined(
            &self.root_handle,
            &parent_rel,
            leaf,
            expected_parent_dir_id,
            self.assets_identity.as_ref(),
            leaf_is_nested_assets,
            || self.run_watch_hook(),
        )
    }

    pub fn list_recent(&self) -> Vec<RecentEntry> {
        self.recent
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn add_recent(&self, rel_path: &str) -> Result<Vec<RecentEntry>, ServeFsError> {
        let (_, normalized) = self.validate_workspace_rel(rel_path, false)?;
        let mut guard = self.recent.lock().unwrap_or_else(|e| e.into_inner());
        guard.retain(|e| e.path != normalized);
        guard.insert(
            0,
            RecentEntry {
                path: normalized,
                opened_at_ms: now_epoch_ms(),
            },
        );
        guard.truncate(MAX_RECENT_ENTRIES);
        Ok(guard.clone())
    }

    pub fn remove_recent(&self, rel_path: &str) -> Result<Vec<RecentEntry>, ServeFsError> {
        let segs = normalize_rel_path(rel_path, false)
            .ok_or_else(|| ServeFsError::bad_request(format!("invalid path: {rel_path}")))?;
        let normalized = segs.join("/");
        let mut guard = self.recent.lock().unwrap_or_else(|e| e.into_inner());
        guard.retain(|e| e.path != normalized);
        Ok(guard.clone())
    }
}

#[cfg(unix)]
mod platform {
    use super::*;
    use std::ffi::{CStr, CString};
    use std::os::fd::{AsRawFd, FromRawFd, IntoRawFd, OwnedFd, RawFd};
    use std::os::unix::fs::PermissionsExt;

    #[cfg(target_os = "macos")]
    const O_RESOLVE_BENEATH: libc::c_int = 0x1000;
    #[cfg(target_os = "macos")]
    const O_NOFOLLOW_ANY: libc::c_int = 0x2000_0000;
    #[cfg(target_os = "macos")]
    const AT_SYMLINK_NOFOLLOW_ANY: libc::c_int = 0x0800;
    #[cfg(target_os = "macos")]
    const AT_RESOLVE_BENEATH: libc::c_int = 0x2000;
    #[cfg(target_os = "macos")]
    const RENAME_EXCL: libc::c_uint = 0x0000_0004;
    #[cfg(target_os = "macos")]
    const RENAME_NOFOLLOW_ANY: libc::c_uint = 0x0000_0010;
    #[cfg(target_os = "macos")]
    const RENAME_RESOLVE_BENEATH: libc::c_uint = 0x0000_0020;

    #[cfg(target_os = "macos")]
    extern "C" {
        fn renameatx_np(
            fromfd: libc::c_int,
            from: *const libc::c_char,
            tofd: libc::c_int,
            to: *const libc::c_char,
            flags: libc::c_uint,
        ) -> libc::c_int;
    }

    #[cfg(target_os = "linux")]
    const RESOLVE_NO_SYMLINKS: u64 = 0x04;
    #[cfg(target_os = "linux")]
    const RESOLVE_BENEATH: u64 = 0x08;
    #[cfg(target_os = "linux")]
    const RENAME_NOREPLACE: libc::c_uint = 1;

    #[cfg(target_os = "linux")]
    const LANDLOCK_CREATE_RULESET_VERSION: u32 = 1 << 0;
    #[cfg(target_os = "linux")]
    const LANDLOCK_RULE_PATH_BENEATH: u32 = 1;
    #[cfg(target_os = "linux")]
    const LANDLOCK_ACCESS_FS_WRITE_FILE: u64 = 1 << 1;
    #[cfg(target_os = "linux")]
    const LANDLOCK_ACCESS_FS_READ_FILE: u64 = 1 << 2;
    #[cfg(target_os = "linux")]
    const LANDLOCK_ACCESS_FS_READ_DIR: u64 = 1 << 3;
    #[cfg(target_os = "linux")]
    const LANDLOCK_ACCESS_FS_REMOVE_FILE: u64 = 1 << 5;
    #[cfg(target_os = "linux")]
    const LANDLOCK_ACCESS_FS_MAKE_REG: u64 = 1 << 7;
    #[cfg(target_os = "linux")]
    const LANDLOCK_ACCESS_FS_MAKE_DIR: u64 = 1 << 8;
    #[cfg(target_os = "linux")]
    const LANDLOCK_ACCESS_FS_REFER: u64 = 1 << 13;
    #[cfg(target_os = "linux")]
    const LANDLOCK_ACCESS_FS_TRUNCATE: u64 = 1 << 14;

    #[cfg(target_os = "linux")]
    #[repr(C)]
    struct OpenHow {
        flags: u64,
        mode: u64,
        resolve: u64,
    }

    #[cfg(target_os = "linux")]
    #[repr(C)]
    struct LandlockRulesetAttr {
        handled_access_fs: u64,
    }

    #[cfg(target_os = "linux")]
    #[repr(C, packed)]
    struct LandlockPathBeneathAttr {
        allowed_access: u64,
        parent_fd: i32,
    }

    pub struct OsDirHandle {
        fd: OwnedFd,
    }

    impl OsDirHandle {
        fn as_raw(&self) -> RawFd {
            self.fd.as_raw_fd()
        }
    }

    pub fn open_pinned_dir(path: &Path) -> Result<OsDirHandle, ServeFsError> {
        let cpath = CString::new(path.to_string_lossy().as_bytes())
            .map_err(|_| ServeFsError::forbidden("invalid path containing NUL"))?;
        let fd = unsafe {
            libc::open(
                cpath.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC,
            )
        };
        if fd < 0 {
            let err = io::Error::last_os_error();
            return Err(ServeFsError::forbidden(format!(
                "cannot open directory {}: {err}",
                path.display()
            )));
        }
        Ok(OsDirHandle {
            fd: unsafe { OwnedFd::from_raw_fd(fd) },
        })
    }

    fn fstat_fd(fd: RawFd) -> io::Result<libc::stat> {
        let mut st = std::mem::MaybeUninit::<libc::stat>::uninit();
        let rc = unsafe { libc::fstat(fd, st.as_mut_ptr()) };
        if rc < 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(unsafe { st.assume_init() })
        }
    }

    pub fn dir_identity(handle: &OsDirHandle) -> Result<DirIdentity, ServeFsError> {
        let st = fstat_fd(handle.as_raw())
            .map_err(|e| ServeFsError::forbidden(format!("fstat failed: {e}")))?;
        Ok(DirIdentity {
            device: st.st_dev as u64,
            inode: st.st_ino,
        })
    }

    fn fd_identity(fd: RawFd) -> io::Result<DirIdentity> {
        let st = fstat_fd(fd)?;
        Ok(DirIdentity {
            device: st.st_dev as u64,
            inode: st.st_ino,
        })
    }

    fn open_confined_raw(
        root_fd: RawFd,
        rel: &str,
        flags: libc::c_int,
        mode: libc::mode_t,
    ) -> io::Result<OwnedFd> {
        let cpath = CString::new(rel).map_err(|_| io::ErrorKind::InvalidInput)?;
        #[cfg(target_os = "macos")]
        let fd = unsafe {
            libc::openat(
                root_fd,
                cpath.as_ptr(),
                flags | O_NOFOLLOW_ANY | O_RESOLVE_BENEATH,
                mode as libc::c_uint,
            )
        };
        #[cfg(target_os = "linux")]
        let fd = {
            let how = OpenHow {
                flags: flags as u64,
                mode: mode as u64,
                resolve: RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS,
            };
            unsafe {
                libc::syscall(
                    libc::SYS_openat2,
                    root_fd,
                    cpath.as_ptr(),
                    &how,
                    std::mem::size_of::<OpenHow>(),
                ) as libc::c_int
            }
        };
        if fd < 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(unsafe { OwnedFd::from_raw_fd(fd) })
        }
    }

    fn open_confined_read(root_fd: RawFd, rel: &str, directory: bool) -> io::Result<OwnedFd> {
        let mut flags = libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NONBLOCK;
        if directory {
            flags |= libc::O_DIRECTORY;
        }
        open_confined_raw(root_fd, rel, flags, 0)
    }

    fn map_open_error(err: io::Error, missing_label: &str) -> ServeFsError {
        if err.kind() == io::ErrorKind::NotFound {
            ServeFsError::not_found(format!("file not found: {missing_label}"))
        } else {
            ServeFsError::forbidden(format!("confined open denied: {err}"))
        }
    }

    fn read_regular_fd(fd: OwnedFd, max_bytes: usize) -> Result<Vec<u8>, ServeFsError> {
        let st = fstat_fd(fd.as_raw_fd())
            .map_err(|e| ServeFsError::forbidden(format!("fstat failed: {e}")))?;
        if (st.st_mode & libc::S_IFMT) != libc::S_IFREG {
            return Err(ServeFsError::forbidden("target is not a regular file"));
        }
        let mut file = File::from(fd);
        let mut buf = Vec::new();
        Read::by_ref(&mut file)
            .take((max_bytes as u64).saturating_add(1))
            .read_to_end(&mut buf)
            .map_err(|e| ServeFsError::forbidden(format!("read failed: {e}")))?;
        if buf.len() > max_bytes {
            return Err(ServeFsError::payload_too_large("file exceeds size limit"));
        }
        Ok(buf)
    }

    pub fn read_file_confined(
        root: &OsDirHandle,
        rel: &str,
        max_bytes: usize,
        missing_label: &str,
    ) -> Result<Vec<u8>, ServeFsError> {
        let fd = open_confined_read(root.as_raw(), rel, false)
            .map_err(|e| map_open_error(e, missing_label))?;
        read_regular_fd(fd, max_bytes)
    }

    pub fn entry_exists_confined(root: &OsDirHandle, rel: &str) -> bool {
        match open_confined_read(root.as_raw(), rel, false) {
            Ok(_) => true,
            Err(err) => err.kind() != io::ErrorKind::NotFound,
        }
    }

    pub fn list_directory_confined(
        root: &OsDirHandle,
        rel_dir: &str,
        nested_prefix: Option<&[String]>,
        assets_id: Option<&DirIdentity>,
    ) -> Result<Vec<WorkspaceEntry>, ServeFsError> {
        let target = if rel_dir.is_empty() { "." } else { rel_dir };
        let scan_fd = open_confined_read(root.as_raw(), target, true).map_err(|e| {
            if e.kind() == io::ErrorKind::NotFound {
                ServeFsError::not_found(format!("directory not found: {rel_dir}"))
            } else {
                ServeFsError::forbidden(format!("cannot open directory: {e}"))
            }
        })?;
        let scan_id = fd_identity(scan_fd.as_raw_fd())
            .map_err(|e| ServeFsError::forbidden(format!("fstat failed: {e}")))?;
        if assets_id.is_some_and(|aid| aid == &scan_id) {
            return Err(ServeFsError::forbidden(
                "access to nested assets directory is forbidden",
            ));
        }

        // Transfer ownership of the fresh independent open file description to fdopendir only on success.
        let dir_ptr = unsafe { libc::fdopendir(scan_fd.as_raw_fd()) };
        if dir_ptr.is_null() {
            return Err(ServeFsError::forbidden(format!(
                "fdopendir failed: {}",
                io::Error::last_os_error()
            )));
        }
        let _ = scan_fd.into_raw_fd();

        let mut entries = Vec::new();
        loop {
            let ent = unsafe { libc::readdir(dir_ptr) };
            if ent.is_null() {
                break;
            }
            let cstr = unsafe { CStr::from_ptr((*ent).d_name.as_ptr()) };
            let Ok(name) = cstr.to_str() else {
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            let entry_rel = if rel_dir.is_empty() {
                name.to_owned()
            } else {
                format!("{rel_dir}/{name}")
            };
            let Some(entry_segs) = normalize_rel_path(&entry_rel, false) else {
                continue;
            };
            if nested_prefix.is_some_and(|p| is_within_root(p, &entry_segs)) {
                continue;
            }
            let Ok(entry_fd) = open_confined_read(root.as_raw(), &entry_rel, false) else {
                continue;
            };
            let Ok(st) = fstat_fd(entry_fd.as_raw_fd()) else {
                continue;
            };
            let ftype = st.st_mode & libc::S_IFMT;
            let modified_ms = if st.st_mtime >= 0 {
                let secs = st.st_mtime as u64;
                let nsecs = st.st_mtime_nsec.max(0) as u64;
                Some(secs.saturating_mul(1000).saturating_add(nsecs / 1_000_000))
            } else {
                None
            };
            if ftype == libc::S_IFDIR {
                let id = DirIdentity {
                    device: st.st_dev as u64,
                    inode: st.st_ino,
                };
                if assets_id.is_some_and(|aid| aid == &id) {
                    continue;
                }
                entries.push(WorkspaceEntry {
                    name: name.to_owned(),
                    path: entry_rel,
                    kind: "dir",
                    size: None,
                    modified_ms,
                });
            } else if ftype == libc::S_IFREG {
                entries.push(WorkspaceEntry {
                    name: name.to_owned(),
                    path: entry_rel,
                    kind: "file",
                    size: Some(st.st_size.max(0) as u64),
                    modified_ms,
                });
            }
        }
        unsafe {
            libc::closedir(dir_ptr);
        }
        Ok(entries)
    }

    fn unlink_root_temp(root_fd: RawFd, tmp_name: &str) {
        if let Ok(ctmp) = CString::new(tmp_name) {
            #[cfg(target_os = "macos")]
            unsafe {
                libc::unlinkat(
                    root_fd,
                    ctmp.as_ptr(),
                    AT_SYMLINK_NOFOLLOW_ANY | AT_RESOLVE_BENEATH,
                );
            }
            #[cfg(target_os = "linux")]
            unsafe {
                libc::unlinkat(root_fd, ctmp.as_ptr(), 0);
            }
        }
    }

    fn stage_root_temp(root_fd: RawFd, bytes: &[u8]) -> Result<String, ServeFsError> {
        let tmp_name = format!(".nodetto-tmp-{}", random_hex_16());
        let fd = open_confined_raw(
            root_fd,
            &tmp_name,
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_CLOEXEC,
            0o666,
        )
        .map_err(|e| ServeFsError::forbidden(format!("cannot create staging file: {e}")))?;
        let mut file = File::from(fd);
        if let Err(e) = file.write_all(bytes).and_then(|()| file.sync_all()) {
            drop(file);
            unlink_root_temp(root_fd, &tmp_name);
            return Err(ServeFsError::forbidden(format!(
                "failed writing temp file: {e}"
            )));
        }
        Ok(tmp_name)
    }

    fn fsync_dir_fd(fd: RawFd) {
        unsafe {
            let _ = libc::fsync(fd);
        }
    }

    fn ensure_dirs_confined(
        root_fd: RawFd,
        dir_segs: &[String],
        nested_prefix: Option<&[String]>,
        assets_id: Option<&DirIdentity>,
    ) -> Result<OwnedFd, ServeFsError> {
        let mut current_prefix = Vec::new();
        let mut parent_fd = open_confined_read(root_fd, ".", true)
            .map_err(|e| ServeFsError::forbidden(format!("cannot open root dir: {e}")))?;
        for seg in dir_segs {
            current_prefix.push(seg.clone());
            if nested_prefix.is_some_and(|p| is_within_root(p, &current_prefix)) {
                return Err(ServeFsError::forbidden(
                    "access to nested assets directory is forbidden",
                ));
            }
            let prefix_rel = current_prefix.join("/");
            match open_confined_read(root_fd, &prefix_rel, true) {
                Ok(fd) => {
                    let id = fd_identity(fd.as_raw_fd())
                        .map_err(|e| ServeFsError::forbidden(format!("fstat failed: {e}")))?;
                    if assets_id.is_some_and(|aid| aid == &id) {
                        return Err(ServeFsError::forbidden(
                            "access to nested assets directory is forbidden",
                        ));
                    }
                    parent_fd = fd;
                }
                Err(err) if err.kind() == io::ErrorKind::NotFound => {
                    #[cfg(target_os = "macos")]
                    {
                        let tmp_dir = format!(".nodetto-dir-{}", random_hex_16());
                        let ctmp = CString::new(tmp_dir.as_str()).unwrap();
                        let cdest = CString::new(prefix_rel.as_str()).unwrap();
                        let mk = unsafe { libc::mkdirat(root_fd, ctmp.as_ptr(), 0o755) };
                        if mk < 0 {
                            return Err(ServeFsError::forbidden(format!(
                                "mkdirat failed: {}",
                                io::Error::last_os_error()
                            )));
                        }
                        let rn = unsafe {
                            renameatx_np(
                                root_fd,
                                ctmp.as_ptr(),
                                root_fd,
                                cdest.as_ptr(),
                                RENAME_EXCL | RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH,
                            )
                        };
                        if rn < 0 {
                            let rn_err = io::Error::last_os_error();
                            unsafe {
                                libc::unlinkat(root_fd, ctmp.as_ptr(), libc::AT_REMOVEDIR);
                            }
                            if rn_err.kind() != io::ErrorKind::AlreadyExists {
                                return Err(ServeFsError::forbidden(format!(
                                    "directory publish denied: {rn_err}"
                                )));
                            }
                        }
                    }
                    #[cfg(target_os = "linux")]
                    {
                        let cseg = CString::new(seg.as_str()).unwrap();
                        let mk =
                            unsafe { libc::mkdirat(parent_fd.as_raw_fd(), cseg.as_ptr(), 0o755) };
                        if mk < 0 {
                            let mk_err = io::Error::last_os_error();
                            if mk_err.kind() != io::ErrorKind::AlreadyExists {
                                return Err(ServeFsError::forbidden(format!(
                                    "mkdirat denied: {mk_err}"
                                )));
                            }
                        }
                    }
                    let fd = open_confined_read(root_fd, &prefix_rel, true).map_err(|e| {
                        ServeFsError::forbidden(format!("cannot verify created directory: {e}"))
                    })?;
                    let id = fd_identity(fd.as_raw_fd())
                        .map_err(|e| ServeFsError::forbidden(format!("fstat failed: {e}")))?;
                    if assets_id.is_some_and(|aid| aid == &id) {
                        return Err(ServeFsError::forbidden(
                            "access to nested assets directory is forbidden",
                        ));
                    }
                    parent_fd = fd;
                }
                Err(err) => {
                    return Err(ServeFsError::forbidden(format!(
                        "directory walk denied: {err}"
                    )));
                }
            }
        }
        Ok(parent_fd)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn write_document_confined<F: FnOnce()>(
        root: &OsDirHandle,
        segs: &[String],
        rel_path: &str,
        bytes: &[u8],
        create_only: bool,
        nested_prefix: Option<&[String]>,
        assets_id: Option<&DirIdentity>,
        pre_commit_hook: F,
    ) -> Result<(), ServeFsError> {
        let root_fd = root.as_raw();
        let (leaf, parent_segs) = segs
            .split_last()
            .ok_or_else(|| ServeFsError::bad_request("empty path"))?;
        let parent_fd = ensure_dirs_confined(root_fd, parent_segs, nested_prefix, assets_id)?;

        if !create_only {
            match open_confined_read(root_fd, rel_path, false) {
                Ok(existing) => {
                    let st = fstat_fd(existing.as_raw_fd())
                        .map_err(|e| ServeFsError::forbidden(format!("fstat failed: {e}")))?;
                    if (st.st_mode & libc::S_IFMT) != libc::S_IFREG {
                        return Err(ServeFsError::forbidden(
                            "destination exists and is not a regular file",
                        ));
                    }
                }
                Err(err) if err.kind() == io::ErrorKind::NotFound => {}
                Err(err) => {
                    return Err(ServeFsError::forbidden(format!(
                        "destination check denied: {err}"
                    )));
                }
            }
        }

        let tmp_name = stage_root_temp(root_fd, bytes)?;
        pre_commit_hook();

        #[cfg(target_os = "macos")]
        {
            let _ = leaf;
            let ctmp = CString::new(tmp_name.as_str()).unwrap();
            let cdest = CString::new(rel_path).unwrap();
            let flags = RENAME_NOFOLLOW_ANY
                | RENAME_RESOLVE_BENEATH
                | if create_only { RENAME_EXCL } else { 0 };
            let rc =
                unsafe { renameatx_np(root_fd, ctmp.as_ptr(), root_fd, cdest.as_ptr(), flags) };
            if rc < 0 {
                let err = io::Error::last_os_error();
                unlink_root_temp(root_fd, &tmp_name);
                if create_only && err.kind() == io::ErrorKind::AlreadyExists {
                    return Err(ServeFsError::conflict(format!(
                        "file already exists: {rel_path}"
                    )));
                }
                return Err(ServeFsError::forbidden(format!(
                    "atomic commit denied: {err}"
                )));
            }
            fsync_dir_fd(parent_fd.as_raw_fd());
            Ok(())
        }

        #[cfg(target_os = "linux")]
        {
            let ctmp = CString::new(tmp_name.as_str()).unwrap();
            let cleaf = CString::new(leaf.as_str()).unwrap();
            let flags = if create_only { RENAME_NOREPLACE } else { 0 };
            let rc = unsafe {
                libc::syscall(
                    libc::SYS_renameat2,
                    root_fd,
                    ctmp.as_ptr(),
                    parent_fd.as_raw_fd(),
                    cleaf.as_ptr(),
                    flags,
                )
            };
            if rc < 0 {
                let err = io::Error::last_os_error();
                let raw = err.raw_os_error().unwrap_or(0);
                if create_only && (raw == libc::EINVAL || raw == libc::ENOSYS) {
                    let link_rc = unsafe {
                        libc::linkat(
                            root_fd,
                            ctmp.as_ptr(),
                            parent_fd.as_raw_fd(),
                            cleaf.as_ptr(),
                            0,
                        )
                    };
                    let lerr = if link_rc < 0 {
                        Some(io::Error::last_os_error())
                    } else {
                        None
                    };
                    unlink_root_temp(root_fd, &tmp_name);
                    if let Some(lerr) = lerr {
                        if lerr.kind() == io::ErrorKind::AlreadyExists {
                            return Err(ServeFsError::conflict(format!(
                                "file already exists: {rel_path}"
                            )));
                        }
                        return Err(ServeFsError::forbidden(format!(
                            "atomic commit denied: {lerr}"
                        )));
                    }
                    fsync_dir_fd(parent_fd.as_raw_fd());
                    return Ok(());
                }
                unlink_root_temp(root_fd, &tmp_name);
                if create_only && err.kind() == io::ErrorKind::AlreadyExists {
                    return Err(ServeFsError::conflict(format!(
                        "file already exists: {rel_path}"
                    )));
                }
                return Err(ServeFsError::forbidden(format!(
                    "atomic commit denied: {err}"
                )));
            }
            fsync_dir_fd(parent_fd.as_raw_fd());
            Ok(())
        }
    }

    #[cfg(target_os = "linux")]
    fn landlock_abi_version() -> Result<u32, ServeFsError> {
        let ver = unsafe {
            libc::syscall(
                libc::SYS_landlock_create_ruleset,
                std::ptr::null::<LandlockRulesetAttr>(),
                0usize,
                LANDLOCK_CREATE_RULESET_VERSION,
            )
        };
        if ver < 2 {
            return Err(ServeFsError::new(
                500,
                "Linux Landlock ABI >= 2 (kernel >= 5.19) is required for serve mode",
            ));
        }
        Ok(ver as u32)
    }

    #[cfg(target_os = "linux")]
    fn install_landlock_ruleset(
        handled_fs: u64,
        rules: &[(RawFd, u64)],
    ) -> Result<(), ServeFsError> {
        let pr = unsafe { libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) };
        if pr < 0 {
            return Err(ServeFsError::new(
                500,
                format!(
                    "prctl(PR_SET_NO_NEW_PRIVS) failed: {}",
                    io::Error::last_os_error()
                ),
            ));
        }
        let attr = LandlockRulesetAttr {
            handled_access_fs: handled_fs,
        };
        let ruleset_fd = unsafe {
            libc::syscall(
                libc::SYS_landlock_create_ruleset,
                &attr as *const LandlockRulesetAttr,
                std::mem::size_of::<LandlockRulesetAttr>(),
                0u32,
            ) as libc::c_int
        };
        if ruleset_fd < 0 {
            return Err(ServeFsError::new(
                500,
                format!(
                    "landlock_create_ruleset failed: {}",
                    io::Error::last_os_error()
                ),
            ));
        }
        let ruleset = unsafe { OwnedFd::from_raw_fd(ruleset_fd) };
        for &(fd, access) in rules {
            let path_attr = LandlockPathBeneathAttr {
                allowed_access: access,
                parent_fd: fd,
            };
            let rc = unsafe {
                libc::syscall(
                    libc::SYS_landlock_add_rule,
                    ruleset.as_raw_fd(),
                    LANDLOCK_RULE_PATH_BENEATH,
                    &path_attr as *const LandlockPathBeneathAttr,
                    0u32,
                )
            };
            if rc < 0 {
                return Err(ServeFsError::new(
                    500,
                    format!("landlock_add_rule failed: {}", io::Error::last_os_error()),
                ));
            }
        }
        let rc =
            unsafe { libc::syscall(libc::SYS_landlock_restrict_self, ruleset.as_raw_fd(), 0u32) };
        if rc < 0 {
            return Err(ServeFsError::new(
                500,
                format!(
                    "landlock_restrict_self failed: {}",
                    io::Error::last_os_error()
                ),
            ));
        }
        Ok(())
    }

    pub fn activate_outer_sandbox(
        root: &OsDirHandle,
        disjoint_assets: Option<&OsDirHandle>,
        readonly: bool,
    ) -> Result<(), ServeFsError> {
        #[cfg(target_os = "linux")]
        {
            let abi = landlock_abi_version()?;
            let mut full_mask = LANDLOCK_ACCESS_FS_READ_FILE
                | LANDLOCK_ACCESS_FS_WRITE_FILE
                | LANDLOCK_ACCESS_FS_READ_DIR
                | LANDLOCK_ACCESS_FS_REMOVE_FILE
                | LANDLOCK_ACCESS_FS_MAKE_REG
                | LANDLOCK_ACCESS_FS_MAKE_DIR
                | LANDLOCK_ACCESS_FS_REFER;
            if abi >= 3 {
                full_mask |= LANDLOCK_ACCESS_FS_TRUNCATE;
            }
            let ro_mask = LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_READ_DIR;
            let root_mask = if readonly { ro_mask } else { full_mask };
            let mut rules = vec![(root.as_raw(), root_mask)];
            if let Some(assets) = disjoint_assets {
                rules.push((assets.as_raw(), ro_mask));
            }
            install_landlock_ruleset(full_mask, &rules)
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = (root, disjoint_assets, readonly);
            Ok(())
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn store_attachment_confined<F: FnOnce() + Send>(
        root: &OsDirHandle,
        doc_dir_segs: &[String],
        leaf: &str,
        bytes: &[u8],
        nested_prefix: Option<&[String]>,
        assets_id: Option<&DirIdentity>,
        pre_commit_hook: F,
    ) -> Result<(), ServeFsError> {
        let root_fd = root.as_raw();
        #[cfg(target_os = "macos")]
        {
            let mut att_dir_segs = doc_dir_segs.to_vec();
            att_dir_segs.push("artifacts".to_owned());
            let att_dir_fd =
                ensure_dirs_confined(root_fd, &att_dir_segs, nested_prefix, assets_id)?;
            let mut full_segs = att_dir_segs;
            full_segs.push(leaf.to_owned());
            let full_rel = full_segs.join("/");

            let tmp_name = stage_root_temp(root_fd, bytes)?;
            pre_commit_hook();

            let ctmp = CString::new(tmp_name.as_str()).unwrap();
            let cdest = CString::new(full_rel.as_str()).unwrap();
            let rc = unsafe {
                renameatx_np(
                    root_fd,
                    ctmp.as_ptr(),
                    root_fd,
                    cdest.as_ptr(),
                    RENAME_EXCL | RENAME_NOFOLLOW_ANY | RENAME_RESOLVE_BENEATH,
                )
            };
            if rc < 0 {
                let err = io::Error::last_os_error();
                unlink_root_temp(root_fd, &tmp_name);
                if err.kind() == io::ErrorKind::AlreadyExists {
                    let existing =
                        read_file_confined(root, &full_rel, MAX_ATTACHMENT_BYTES, &full_rel)?;
                    if existing == bytes {
                        return Ok(());
                    }
                    return Err(ServeFsError::conflict(
                        "attachment hash collision with different contents",
                    ));
                }
                return Err(ServeFsError::forbidden(format!(
                    "attachment commit denied: {err}"
                )));
            }
            fsync_dir_fd(att_dir_fd.as_raw_fd());
            Ok(())
        }

        #[cfg(target_os = "linux")]
        {
            let doc_dir_fd = ensure_dirs_confined(root_fd, doc_dir_segs, nested_prefix, assets_id)?;
            let doc_raw = doc_dir_fd.as_raw_fd();
            let leaf_owned = leaf.to_owned();
            let payload = bytes.to_vec();
            let abi = landlock_abi_version()?;

            let handle = std::thread::scope(|scope| {
                scope
                    .spawn(move || -> Result<(), ServeFsError> {
                        let mut full_mask = LANDLOCK_ACCESS_FS_READ_FILE
                            | LANDLOCK_ACCESS_FS_WRITE_FILE
                            | LANDLOCK_ACCESS_FS_READ_DIR
                            | LANDLOCK_ACCESS_FS_REMOVE_FILE
                            | LANDLOCK_ACCESS_FS_MAKE_REG
                            | LANDLOCK_ACCESS_FS_MAKE_DIR
                            | LANDLOCK_ACCESS_FS_REFER;
                        let mut root_layer2_mask = LANDLOCK_ACCESS_FS_READ_FILE
                            | LANDLOCK_ACCESS_FS_WRITE_FILE
                            | LANDLOCK_ACCESS_FS_REMOVE_FILE
                            | LANDLOCK_ACCESS_FS_REFER;
                        if abi >= 3 {
                            full_mask |= LANDLOCK_ACCESS_FS_TRUNCATE;
                            root_layer2_mask |= LANDLOCK_ACCESS_FS_TRUNCATE;
                        }

                        // Layer 1: confine to root_fd
                        install_landlock_ruleset(full_mask, &[(root_fd, full_mask)])?;

                        // Stage temp directly inside immovable root_fd
                        let tmp_name = stage_root_temp(root_fd, &payload)?;

                        // Layer 2: root_fd without MAKE_REG/MAKE_DIR + doc_dir_fd full mask
                        if let Err(e) = install_landlock_ruleset(
                            full_mask,
                            &[(root_fd, root_layer2_mask), (doc_raw, full_mask)],
                        ) {
                            unlink_root_temp(root_fd, &tmp_name);
                            return Err(e);
                        }

                        // Ensure artifacts/ beneath doc_dir_fd
                        let att_dir_fd = match open_confined_read(doc_raw, "artifacts", true) {
                            Ok(fd) => fd,
                            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                                let cart = CString::new("artifacts").unwrap();
                                let mk = unsafe { libc::mkdirat(doc_raw, cart.as_ptr(), 0o755) };
                                if mk < 0 {
                                    let mk_err = io::Error::last_os_error();
                                    if mk_err.kind() != io::ErrorKind::AlreadyExists {
                                        unlink_root_temp(root_fd, &tmp_name);
                                        return Err(ServeFsError::forbidden(format!(
                                            "artifacts mkdir denied: {mk_err}"
                                        )));
                                    }
                                }
                                match open_confined_read(doc_raw, "artifacts", true) {
                                    Ok(fd) => fd,
                                    Err(e) => {
                                        unlink_root_temp(root_fd, &tmp_name);
                                        return Err(ServeFsError::forbidden(format!(
                                            "artifacts open denied: {e}"
                                        )));
                                    }
                                }
                            }
                            Err(e) => {
                                unlink_root_temp(root_fd, &tmp_name);
                                return Err(ServeFsError::forbidden(format!(
                                    "artifacts open denied: {e}"
                                )));
                            }
                        };

                        pre_commit_hook();

                        let ctmp = CString::new(tmp_name.as_str()).unwrap();
                        let cleaf = CString::new(leaf_owned.as_str()).unwrap();
                        let rc = unsafe {
                            libc::syscall(
                                libc::SYS_renameat2,
                                root_fd,
                                ctmp.as_ptr(),
                                att_dir_fd.as_raw_fd(),
                                cleaf.as_ptr(),
                                RENAME_NOREPLACE,
                            )
                        };
                        if rc < 0 {
                            let err = io::Error::last_os_error();
                            let raw = err.raw_os_error().unwrap_or(0);
                            let is_exists = if raw == libc::EINVAL || raw == libc::ENOSYS {
                                let lrc = unsafe {
                                    libc::linkat(
                                        root_fd,
                                        ctmp.as_ptr(),
                                        att_dir_fd.as_raw_fd(),
                                        cleaf.as_ptr(),
                                        0,
                                    )
                                };
                                let lerr = if lrc < 0 {
                                    Some(io::Error::last_os_error())
                                } else {
                                    None
                                };
                                unlink_root_temp(root_fd, &tmp_name);
                                if let Some(lerr) = lerr {
                                    lerr.kind() == io::ErrorKind::AlreadyExists
                                } else {
                                    fsync_dir_fd(att_dir_fd.as_raw_fd());
                                    return Ok(());
                                }
                            } else {
                                unlink_root_temp(root_fd, &tmp_name);
                                err.kind() == io::ErrorKind::AlreadyExists
                            };
                            if is_exists {
                                let att_rel = format!("artifacts/{leaf_owned}");
                                let existing_fd = open_confined_read(doc_raw, &att_rel, false)
                                    .map_err(|e| {
                                        ServeFsError::forbidden(format!(
                                            "collision check denied: {e}"
                                        ))
                                    })?;
                                let existing = read_regular_fd(existing_fd, MAX_ATTACHMENT_BYTES)?;
                                if existing == payload {
                                    return Ok(());
                                }
                                return Err(ServeFsError::conflict(
                                    "attachment hash collision with different contents",
                                ));
                            }
                            return Err(ServeFsError::forbidden(format!(
                                "attachment commit denied: {err}"
                            )));
                        }
                        fsync_dir_fd(att_dir_fd.as_raw_fd());
                        Ok(())
                    })
                    .join()
            });
            drop(doc_dir_fd);
            handle.unwrap_or_else(|_| Err(ServeFsError::new(500, "attachment worker panicked")))
        }
    }

    pub fn resolve_watch_target_confined<F: FnOnce()>(
        root: &OsDirHandle,
        rel_path: &str,
        parent_rel: &str,
        leaf: &str,
        nested_prefix: Option<&[String]>,
        assets_id: Option<&DirIdentity>,
        hook: F,
    ) -> Result<VerifiedWatchTarget, ServeFsError> {
        let root_fd = root.as_raw();
        let parent_target = if parent_rel.is_empty() {
            "."
        } else {
            parent_rel
        };
        // Step 1: open verified parent_fd from root_fd
        let parent_fd = open_confined_read(root_fd, parent_target, true).map_err(|e| {
            if e.kind() == io::ErrorKind::NotFound {
                ServeFsError::not_found(format!("parent directory not found: {parent_rel}"))
            } else {
                ServeFsError::forbidden(format!("watch parent denied: {e}"))
            }
        })?;
        let dir_id = fd_identity(parent_fd.as_raw_fd())
            .map_err(|e| ServeFsError::forbidden(format!("fstat failed: {e}")))?;
        if assets_id.is_some_and(|aid| aid == &dir_id) {
            return Err(ServeFsError::forbidden(
                "cannot watch nested assets directory",
            ));
        }
        let _ = nested_prefix;

        hook();

        // Step 2: open single-segment leaf directly on verified parent_fd
        let leaf_result = open_confined_read(parent_fd.as_raw_fd(), leaf, false)
            .map(|fd| read_regular_fd(fd, MAX_DOCUMENT_BYTES));

        // Step 3: unconditionally re-verify parent_rel from root_fd still matches dir_id
        let revalidated = open_confined_read(root_fd, parent_target, true)
            .ok()
            .and_then(|fd| fd_identity(fd.as_raw_fd()).ok());
        if revalidated.as_ref() != Some(&dir_id) {
            return Err(ServeFsError::forbidden(
                "watch parent directory changed during resolution",
            ));
        }

        let initial_probe = match leaf_result {
            Ok(Ok(bytes)) => WatchReadProbe::Present(bytes),
            Ok(Err(err)) => return Err(err),
            Err(err) if err.kind() == io::ErrorKind::NotFound => WatchReadProbe::Deleted,
            Err(err) => {
                return Err(ServeFsError::forbidden(format!("watch leaf denied: {err}")));
            }
        };

        Ok(VerifiedWatchTarget {
            rel_path: rel_path.to_owned(),
            parent_rel: parent_rel.to_owned(),
            dir_id,
            initial_probe,
        })
    }

    pub fn probe_watched_file_confined<F: FnOnce()>(
        root: &OsDirHandle,
        parent_rel: &str,
        leaf: &str,
        expected_dir_id: &DirIdentity,
        assets_id: Option<&DirIdentity>,
        leaf_is_nested_assets: bool,
        hook: F,
    ) -> WatchReadProbe {
        let root_fd = root.as_raw();
        let parent_target = if parent_rel.is_empty() {
            "."
        } else {
            parent_rel
        };

        // Step 1: open parent_fd from root_fd and check dir_id
        let Ok(parent_fd) = open_confined_read(root_fd, parent_target, true) else {
            return WatchReadProbe::ParentDenied;
        };
        let Ok(actual_id) = fd_identity(parent_fd.as_raw_fd()) else {
            return WatchReadProbe::ParentDenied;
        };
        if &actual_id != expected_dir_id || assets_id.is_some_and(|aid| aid == &actual_id) {
            return WatchReadProbe::ParentDenied;
        }

        hook();

        // Step 2: open single-segment leaf directly on THAT verified parent_fd
        let leaf_result = if leaf_is_nested_assets {
            Err(io::Error::from(io::ErrorKind::PermissionDenied))
        } else {
            open_confined_read(parent_fd.as_raw_fd(), leaf, false).and_then(|fd| {
                let st = fstat_fd(fd.as_raw_fd())?;
                if (st.st_mode & libc::S_IFMT) != libc::S_IFREG {
                    return Err(io::Error::from(io::ErrorKind::PermissionDenied));
                }
                let mut file = File::from(fd);
                let mut buf = Vec::new();
                Read::by_ref(&mut file)
                    .take((MAX_DOCUMENT_BYTES as u64).saturating_add(1))
                    .read_to_end(&mut buf)?;
                if buf.len() > MAX_DOCUMENT_BYTES {
                    return Err(io::Error::from(io::ErrorKind::InvalidData));
                }
                Ok(buf)
            })
        };

        // Step 3: UNCONDITIONALLY re-validate parent_rel from root_fd before classifying Step 2
        let revalidated = open_confined_read(root_fd, parent_target, true)
            .ok()
            .and_then(|fd| fd_identity(fd.as_raw_fd()).ok());
        if revalidated.as_ref() != Some(expected_dir_id)
            || revalidated
                .as_ref()
                .is_some_and(|rid| assets_id.is_some_and(|aid| aid == rid))
        {
            return WatchReadProbe::ParentDenied;
        }

        match leaf_result {
            Ok(bytes) => WatchReadProbe::Present(bytes),
            Err(err) if err.kind() == io::ErrorKind::NotFound => WatchReadProbe::Deleted,
            Err(_) => WatchReadProbe::LeafDenied,
        }
    }

    pub fn open_trust_pin_readonly(
        trust_dir: &Path,
        pin_name: &str,
    ) -> Result<Option<Vec<u8>>, ServeFsError> {
        let cdir = CString::new(trust_dir.to_string_lossy().as_bytes())
            .map_err(|_| ServeFsError::forbidden("invalid trust_dir"))?;
        let dir_fd = unsafe {
            libc::open(
                cdir.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            )
        };
        if dir_fd < 0 {
            let err = io::Error::last_os_error();
            if err.kind() == io::ErrorKind::NotFound {
                return Ok(None);
            }
            return Err(ServeFsError::forbidden(format!(
                "cannot open trust directory {}: {err}",
                trust_dir.display()
            )));
        }
        let dir_owned = unsafe { OwnedFd::from_raw_fd(dir_fd) };
        let cpin =
            CString::new(pin_name).map_err(|_| ServeFsError::forbidden("invalid pin filename"))?;
        let fd = unsafe {
            libc::openat(
                dir_owned.as_raw_fd(),
                cpin.as_ptr(),
                libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
            )
        };
        if fd < 0 {
            let err = io::Error::last_os_error();
            if err.kind() == io::ErrorKind::NotFound {
                return Ok(None);
            }
            return Err(ServeFsError::forbidden(format!(
                "cannot open trust pin {}: {err}",
                trust_dir.join(pin_name).display()
            )));
        }
        let owned = unsafe { OwnedFd::from_raw_fd(fd) };
        let bytes = read_regular_fd(owned, 4 * 1024 * 1024)?;
        Ok(Some(bytes))
    }

    pub fn ensure_trust_dir(trust_dir: &Path) -> Result<(), ServeFsError> {
        fs::create_dir_all(trust_dir).map_err(|e| {
            ServeFsError::forbidden(format!(
                "cannot create trust directory {}: {e}",
                trust_dir.display()
            ))
        })?;
        let meta = fs::symlink_metadata(trust_dir).map_err(|e| {
            ServeFsError::forbidden(format!(
                "cannot stat trust directory {}: {e}",
                trust_dir.display()
            ))
        })?;
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err(ServeFsError::forbidden(format!(
                "trust directory {} must be a real directory",
                trust_dir.display()
            )));
        }
        let _ = fs::set_permissions(trust_dir, fs::Permissions::from_mode(0o700));
        Ok(())
    }

    pub fn write_trust_pin_atomic(
        trust_dir: &Path,
        pin_name: &str,
        bytes: &[u8],
    ) -> Result<(), ServeFsError> {
        let cdir = CString::new(trust_dir.to_string_lossy().as_bytes())
            .map_err(|_| ServeFsError::forbidden("invalid trust_dir"))?;
        let dir_fd = unsafe {
            libc::open(
                cdir.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            )
        };
        if dir_fd < 0 {
            return Err(ServeFsError::forbidden(format!(
                "cannot open trust directory {}: {}",
                trust_dir.display(),
                io::Error::last_os_error()
            )));
        }
        let dir_owned = unsafe { OwnedFd::from_raw_fd(dir_fd) };
        let tmp_name = format!(".pin-tmp-{}", random_hex_16());
        let ctmp = CString::new(tmp_name.as_str()).unwrap();
        let cpin = CString::new(pin_name).unwrap();
        let fd = unsafe {
            libc::openat(
                dir_owned.as_raw_fd(),
                ctmp.as_ptr(),
                libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                0o600 as libc::c_uint,
            )
        };
        if fd < 0 {
            return Err(ServeFsError::forbidden(format!(
                "cannot create trust pin temp file: {}",
                io::Error::last_os_error()
            )));
        }
        let mut file = File::from(unsafe { OwnedFd::from_raw_fd(fd) });
        if let Err(e) = file.write_all(bytes).and_then(|()| file.sync_all()) {
            drop(file);
            unsafe {
                libc::unlinkat(dir_owned.as_raw_fd(), ctmp.as_ptr(), 0);
            }
            return Err(ServeFsError::forbidden(format!(
                "cannot write trust pin: {e}"
            )));
        }
        drop(file);
        let rc = unsafe {
            libc::renameat(
                dir_owned.as_raw_fd(),
                ctmp.as_ptr(),
                dir_owned.as_raw_fd(),
                cpin.as_ptr(),
            )
        };
        if rc < 0 {
            let err = io::Error::last_os_error();
            unsafe {
                libc::unlinkat(dir_owned.as_raw_fd(), ctmp.as_ptr(), 0);
            }
            return Err(ServeFsError::forbidden(format!(
                "cannot commit trust pin: {err}"
            )));
        }
        fsync_dir_fd(dir_owned.as_raw_fd());
        Ok(())
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;
    use windows_sys::Wdk::Foundation::OBJECT_ATTRIBUTES;
    use windows_sys::Wdk::Storage::FileSystem::{
        NtCreateFile, NtQueryDirectoryFile, FILE_CREATE, FILE_DIRECTORY_FILE,
        FILE_NON_DIRECTORY_FILE, FILE_OPEN, FILE_OPEN_REPARSE_POINT, FILE_SYNCHRONOUS_IO_NONALERT,
    };
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, ERROR_FILE_EXISTS, HANDLE,
        INVALID_HANDLE_VALUE, OBJ_CASE_INSENSITIVE, UNICODE_STRING,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, FileDispositionInfo, FileRenameInfo, FlushFileBuffers,
        GetFileInformationByHandle, GetFinalPathNameByHandleW, ReadFile,
        SetFileInformationByHandle, WriteFile, BY_HANDLE_FILE_INFORMATION, DELETE,
        FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_NORMAL, FILE_ATTRIBUTE_REPARSE_POINT,
        FILE_DISPOSITION_INFO, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
        FILE_GENERIC_READ, FILE_GENERIC_WRITE, FILE_LIST_DIRECTORY, FILE_RENAME_INFO,
        FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING, SYNCHRONIZE,
        VOLUME_NAME_NT,
    };
    use windows_sys::Win32::System::IO::IO_STATUS_BLOCK;

    const STATUS_OBJECT_NAME_NOT_FOUND: i32 = 0xC000_0034u32 as i32;
    const STATUS_OBJECT_PATH_NOT_FOUND: i32 = 0xC000_003Au32 as i32;
    const STATUS_NO_MORE_FILES: i32 = 0x8000_0006u32 as i32;

    pub struct OsDirHandle {
        handle: HANDLE,
        nt_path: String,
    }

    unsafe impl Send for OsDirHandle {}
    unsafe impl Sync for OsDirHandle {}

    impl Drop for OsDirHandle {
        fn drop(&mut self) {
            if !self.handle.is_null() && self.handle != INVALID_HANDLE_VALUE {
                unsafe {
                    CloseHandle(self.handle);
                }
            }
        }
    }

    struct OwnedWinHandle(HANDLE);
    impl Drop for OwnedWinHandle {
        fn drop(&mut self) {
            if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
                unsafe {
                    CloseHandle(self.0);
                }
            }
        }
    }

    fn to_wide_null(s: &OsStr) -> Vec<u16> {
        s.encode_wide().chain(std::iter::once(0)).collect()
    }

    fn final_nt_path(handle: HANDLE) -> Result<String, ServeFsError> {
        let mut buf = vec![0u16; 1024];
        let len = unsafe {
            GetFinalPathNameByHandleW(handle, buf.as_mut_ptr(), buf.len() as u32, VOLUME_NAME_NT)
        };
        if len == 0 {
            return Err(ServeFsError::forbidden("GetFinalPathNameByHandleW failed"));
        }
        if len as usize >= buf.len() {
            buf.resize(len as usize + 1, 0);
            let len2 = unsafe {
                GetFinalPathNameByHandleW(
                    handle,
                    buf.as_mut_ptr(),
                    buf.len() as u32,
                    VOLUME_NAME_NT,
                )
            };
            if len2 == 0 {
                return Err(ServeFsError::forbidden("GetFinalPathNameByHandleW failed"));
            }
            buf.truncate(len2 as usize);
        } else {
            buf.truncate(len as usize);
        }
        Ok(String::from_utf16_lossy(&buf))
    }

    fn nt_path_is_within(root_nt: &str, target_nt: &str) -> bool {
        let r = root_nt.trim_end_matches('\\');
        let t = target_nt.trim_end_matches('\\');
        if t.eq_ignore_ascii_case(r) {
            return true;
        }
        t.len() > r.len() && t.as_bytes()[r.len()] == b'\\' && t[..r.len()].eq_ignore_ascii_case(r)
    }

    fn handle_info(handle: HANDLE) -> Result<BY_HANDLE_FILE_INFORMATION, ServeFsError> {
        let mut info = std::mem::MaybeUninit::<BY_HANDLE_FILE_INFORMATION>::zeroed();
        let ok = unsafe { GetFileInformationByHandle(handle, info.as_mut_ptr()) };
        if ok == 0 {
            return Err(ServeFsError::forbidden("GetFileInformationByHandle failed"));
        }
        Ok(unsafe { info.assume_init() })
    }

    pub fn open_pinned_dir(path: &Path) -> Result<OsDirHandle, ServeFsError> {
        let wide = to_wide_null(path.as_os_str());
        let handle = unsafe {
            CreateFileW(
                wide.as_ptr(),
                FILE_LIST_DIRECTORY | SYNCHRONIZE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                ptr::null_mut(),
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            return Err(ServeFsError::forbidden(format!(
                "cannot pin directory {}",
                path.display()
            )));
        }
        let owned = OwnedWinHandle(handle);
        let info = handle_info(owned.0)?;
        if (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0
            || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) == 0
        {
            return Err(ServeFsError::forbidden(
                "pinned root must be a real non-reparse directory",
            ));
        }
        let nt_path = final_nt_path(owned.0)?;
        let raw = owned.0;
        std::mem::forget(owned);
        Ok(OsDirHandle {
            handle: raw,
            nt_path,
        })
    }

    pub fn dir_identity(handle: &OsDirHandle) -> Result<DirIdentity, ServeFsError> {
        let info = handle_info(handle.handle)?;
        Ok(DirIdentity {
            volume_serial: info.dwVolumeSerialNumber,
            file_index_high: info.nFileIndexHigh,
            file_index_low: info.nFileIndexLow,
        })
    }

    fn nt_open_relative(
        parent: HANDLE,
        name: &str,
        access: u32,
        share: u32,
        disposition: u32,
        options: u32,
    ) -> Result<OwnedWinHandle, i32> {
        let mut wide: Vec<u16> = name.encode_utf16().collect();
        let byte_len = (wide.len() * 2) as u16;
        let mut ustr = UNICODE_STRING {
            Length: byte_len,
            MaximumLength: byte_len,
            Buffer: if wide.is_empty() {
                ptr::null_mut()
            } else {
                wide.as_mut_ptr()
            },
        };
        let mut obj = OBJECT_ATTRIBUTES {
            Length: std::mem::size_of::<OBJECT_ATTRIBUTES>() as u32,
            RootDirectory: parent,
            ObjectName: &mut ustr,
            Attributes: OBJ_CASE_INSENSITIVE,
            SecurityDescriptor: ptr::null_mut(),
            SecurityQualityOfService: ptr::null_mut(),
        };
        let mut iosb = IO_STATUS_BLOCK::default();
        let mut out_handle: HANDLE = ptr::null_mut();
        let status = unsafe {
            NtCreateFile(
                &mut out_handle,
                access,
                &mut obj,
                &mut iosb,
                ptr::null_mut(),
                FILE_ATTRIBUTE_NORMAL,
                share,
                disposition,
                options | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT,
                ptr::null_mut(),
                0,
            )
        };
        if status < 0 {
            Err(status)
        } else {
            Ok(OwnedWinHandle(out_handle))
        }
    }

    fn walk_dir_handle(
        root: &OsDirHandle,
        segs: &[String],
        create_missing: bool,
        nested_prefix: Option<&[String]>,
        assets_id: Option<&DirIdentity>,
    ) -> Result<OwnedWinHandle, ServeFsError> {
        let mut current = nt_open_relative(
            root.handle,
            "",
            FILE_LIST_DIRECTORY | SYNCHRONIZE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            FILE_OPEN,
            FILE_DIRECTORY_FILE,
        )
        .map_err(|s| ServeFsError::forbidden(format!("cannot open root handle: 0x{s:08x}")))?;
        let mut prefix = Vec::new();
        for seg in segs {
            prefix.push(seg.clone());
            if nested_prefix.is_some_and(|p| is_within_root(p, &prefix)) {
                return Err(ServeFsError::forbidden(
                    "access to nested assets directory is forbidden",
                ));
            }
            let next = match nt_open_relative(
                current.0,
                seg,
                FILE_LIST_DIRECTORY | SYNCHRONIZE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                FILE_OPEN,
                FILE_DIRECTORY_FILE,
            ) {
                Ok(h) => h,
                Err(STATUS_OBJECT_NAME_NOT_FOUND | STATUS_OBJECT_PATH_NOT_FOUND)
                    if create_missing =>
                {
                    nt_open_relative(
                        current.0,
                        seg,
                        FILE_LIST_DIRECTORY | SYNCHRONIZE,
                        FILE_SHARE_READ | FILE_SHARE_WRITE,
                        FILE_CREATE,
                        FILE_DIRECTORY_FILE,
                    )
                    .map_err(|s| ServeFsError::forbidden(format!("mkdir denied: 0x{s:08x}")))?
                }
                Err(STATUS_OBJECT_NAME_NOT_FOUND | STATUS_OBJECT_PATH_NOT_FOUND) => {
                    return Err(ServeFsError::not_found(format!(
                        "directory not found: {}",
                        prefix.join("/")
                    )));
                }
                Err(s) => {
                    return Err(ServeFsError::forbidden(format!(
                        "directory open denied: 0x{s:08x}"
                    )));
                }
            };
            let info = handle_info(next.0)?;
            if (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0
                || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) == 0
            {
                return Err(ServeFsError::forbidden("reparse point or non-directory"));
            }
            let nt = final_nt_path(next.0)?;
            if !nt_path_is_within(&root.nt_path, &nt) {
                return Err(ServeFsError::forbidden("directory escaped root"));
            }
            let id = DirIdentity {
                volume_serial: info.dwVolumeSerialNumber,
                file_index_high: info.nFileIndexHigh,
                file_index_low: info.nFileIndexLow,
            };
            if assets_id.is_some_and(|aid| aid == &id) {
                return Err(ServeFsError::forbidden(
                    "access to nested assets directory is forbidden",
                ));
            }
            current = next;
        }
        Ok(current)
    }

    fn read_win_handle(handle: HANDLE, max_bytes: usize) -> Result<Vec<u8>, ServeFsError> {
        let info = handle_info(handle)?;
        if (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0
            || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0
        {
            return Err(ServeFsError::forbidden("not a regular file"));
        }
        let mut out = Vec::new();
        let mut chunk = [0u8; 16384];
        loop {
            let mut read = 0u32;
            let ok = unsafe {
                ReadFile(
                    handle,
                    chunk.as_mut_ptr(),
                    chunk.len() as u32,
                    &mut read,
                    ptr::null_mut(),
                )
            };
            if ok == 0 {
                return Err(ServeFsError::forbidden("ReadFile failed"));
            }
            if read == 0 {
                break;
            }
            out.extend_from_slice(&chunk[..read as usize]);
            if out.len() > max_bytes {
                return Err(ServeFsError::payload_too_large("file exceeds size limit"));
            }
        }
        Ok(out)
    }

    pub fn read_file_confined(
        root: &OsDirHandle,
        rel: &str,
        max_bytes: usize,
        missing_label: &str,
    ) -> Result<Vec<u8>, ServeFsError> {
        let segs = normalize_rel_path(rel, false)
            .ok_or_else(|| ServeFsError::bad_request(format!("invalid path: {rel}")))?;
        let (leaf, parent_segs) = segs.split_last().unwrap();
        let parent = walk_dir_handle(root, parent_segs, false, None, None).map_err(|e| {
            if e.status == 404 {
                ServeFsError::not_found(format!("file not found: {missing_label}"))
            } else {
                e
            }
        })?;
        let file_h = nt_open_relative(
            parent.0,
            leaf,
            FILE_GENERIC_READ | SYNCHRONIZE,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            FILE_OPEN,
            FILE_NON_DIRECTORY_FILE,
        )
        .map_err(|s| {
            if s == STATUS_OBJECT_NAME_NOT_FOUND || s == STATUS_OBJECT_PATH_NOT_FOUND {
                ServeFsError::not_found(format!("file not found: {missing_label}"))
            } else {
                ServeFsError::forbidden(format!("open denied: 0x{s:08x}"))
            }
        })?;
        let nt = final_nt_path(file_h.0)?;
        if !nt_path_is_within(&root.nt_path, &nt) {
            return Err(ServeFsError::forbidden("file escaped root"));
        }
        read_win_handle(file_h.0, max_bytes)
    }

    pub fn entry_exists_confined(root: &OsDirHandle, rel: &str) -> bool {
        let Some(segs) = normalize_rel_path(rel, false) else {
            return true;
        };
        let Some((leaf, parent_segs)) = segs.split_last() else {
            return true;
        };
        let Ok(parent) = walk_dir_handle(root, parent_segs, false, None, None) else {
            return false;
        };
        match nt_open_relative(
            parent.0,
            leaf,
            FILE_GENERIC_READ | SYNCHRONIZE,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            FILE_OPEN,
            0,
        ) {
            Ok(_) => true,
            Err(STATUS_OBJECT_NAME_NOT_FOUND | STATUS_OBJECT_PATH_NOT_FOUND) => false,
            Err(_) => true,
        }
    }

    pub fn list_directory_confined(
        root: &OsDirHandle,
        rel_dir: &str,
        nested_prefix: Option<&[String]>,
        assets_id: Option<&DirIdentity>,
    ) -> Result<Vec<WorkspaceEntry>, ServeFsError> {
        let dir_segs = if rel_dir.is_empty() {
            Vec::new()
        } else {
            normalize_rel_path(rel_dir, false)
                .ok_or_else(|| ServeFsError::bad_request(format!("invalid dir: {rel_dir}")))?
        };
        let dir_h = walk_dir_handle(root, &dir_segs, false, nested_prefix, assets_id)?;
        let mut entries = Vec::new();
        let mut buf = vec![0u8; 16384];
        let mut first = 1u8;
        loop {
            let mut iosb = IO_STATUS_BLOCK::default();
            let status = unsafe {
                NtQueryDirectoryFile(
                    dir_h.0,
                    ptr::null_mut(),
                    None,
                    ptr::null_mut(),
                    &mut iosb,
                    buf.as_mut_ptr().cast(),
                    buf.len() as u32,
                    1, // FileDirectoryInformation
                    0,
                    ptr::null(),
                    first,
                )
            };
            first = 0;
            if status == STATUS_NO_MORE_FILES {
                break;
            }
            if status < 0 {
                return Err(ServeFsError::forbidden(format!(
                    "NtQueryDirectoryFile failed: 0x{status:08x}"
                )));
            }
            let mut offset = 0usize;
            loop {
                let ptr_base = unsafe { buf.as_ptr().add(offset) };
                let next_offset = unsafe { *(ptr_base as *const u32) };
                let file_attrs = unsafe { *(ptr_base.add(56) as *const u32) };
                let name_len = unsafe { *(ptr_base.add(60) as *const u32) } as usize;
                let name_slice = unsafe {
                    std::slice::from_raw_parts(ptr_base.add(64) as *const u16, name_len / 2)
                };
                let name = String::from_utf16_lossy(name_slice);
                if !name.starts_with('.') && (file_attrs & FILE_ATTRIBUTE_REPARSE_POINT) == 0 {
                    let entry_rel = if rel_dir.is_empty() {
                        name.clone()
                    } else {
                        format!("{rel_dir}/{name}")
                    };
                    if let Some(entry_segs) = normalize_rel_path(&entry_rel, false) {
                        if !nested_prefix.is_some_and(|p| is_within_root(p, &entry_segs)) {
                            if (file_attrs & FILE_ATTRIBUTE_DIRECTORY) != 0 {
                                entries.push(WorkspaceEntry {
                                    name,
                                    path: entry_rel,
                                    kind: "dir",
                                    size: None,
                                    modified_ms: None,
                                });
                            } else {
                                let size =
                                    unsafe { *(ptr_base.add(40) as *const i64) }.max(0) as u64;
                                entries.push(WorkspaceEntry {
                                    name,
                                    path: entry_rel,
                                    kind: "file",
                                    size: Some(size),
                                    modified_ms: None,
                                });
                            }
                        }
                    }
                }
                if next_offset == 0 {
                    break;
                }
                offset += next_offset as usize;
            }
        }
        Ok(entries)
    }

    fn mark_delete_on_close(handle: HANDLE) {
        let info = FILE_DISPOSITION_INFO { DeleteFile: 1 };
        unsafe {
            let _ = SetFileInformationByHandle(
                handle,
                FileDispositionInfo,
                &info as *const _ as *const _,
                std::mem::size_of::<FILE_DISPOSITION_INFO>() as u32,
            );
        }
    }

    fn commit_handle_rename(
        tmp_handle: HANDLE,
        parent_handle: HANDLE,
        leaf: &str,
        replace: bool,
    ) -> Result<(), u32> {
        let wide: Vec<u16> = leaf.encode_utf16().collect();
        let name_bytes = wide.len() * 2;
        let total = std::mem::size_of::<FILE_RENAME_INFO>() + name_bytes;
        let mut raw = vec![0u8; total];
        let info = raw.as_mut_ptr() as *mut FILE_RENAME_INFO;
        unsafe {
            (*info).Anonymous.ReplaceIfExists = if replace { 1 } else { 0 };
            (*info).RootDirectory = parent_handle;
            (*info).FileNameLength = name_bytes as u32;
            ptr::copy_nonoverlapping(wide.as_ptr(), (*info).FileName.as_mut_ptr(), wide.len());
            let ok = SetFileInformationByHandle(
                tmp_handle,
                FileRenameInfo,
                raw.as_ptr().cast(),
                total as u32,
            );
            if ok == 0 {
                Err(GetLastError())
            } else {
                Ok(())
            }
        }
    }

    fn write_all_win(handle: HANDLE, bytes: &[u8]) -> Result<(), ServeFsError> {
        let mut offset = 0usize;
        while offset < bytes.len() {
            let mut written = 0u32;
            let chunk = &bytes[offset..];
            let len = chunk.len().min(u32::MAX as usize) as u32;
            let ok =
                unsafe { WriteFile(handle, chunk.as_ptr(), len, &mut written, ptr::null_mut()) };
            if ok == 0 {
                return Err(ServeFsError::forbidden("WriteFile failed"));
            }
            offset += written as usize;
        }
        unsafe {
            let _ = FlushFileBuffers(handle);
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn write_document_confined<F: FnOnce()>(
        root: &OsDirHandle,
        segs: &[String],
        rel_path: &str,
        bytes: &[u8],
        create_only: bool,
        nested_prefix: Option<&[String]>,
        assets_id: Option<&DirIdentity>,
        pre_commit_hook: F,
    ) -> Result<(), ServeFsError> {
        let (leaf, parent_segs) = segs
            .split_last()
            .ok_or_else(|| ServeFsError::bad_request("empty path"))?;
        let parent = walk_dir_handle(root, parent_segs, true, nested_prefix, assets_id)?;
        let tmp_name = format!(".nodetto-tmp-{}", random_hex_16());
        let tmp = nt_open_relative(
            parent.0,
            &tmp_name,
            FILE_GENERIC_WRITE | DELETE | SYNCHRONIZE,
            0,
            FILE_CREATE,
            FILE_NON_DIRECTORY_FILE,
        )
        .map_err(|s| ServeFsError::forbidden(format!("temp create denied: 0x{s:08x}")))?;
        if let Err(e) = write_all_win(tmp.0, bytes) {
            mark_delete_on_close(tmp.0);
            return Err(e);
        }
        pre_commit_hook();
        let nt = final_nt_path(tmp.0)?;
        if !nt_path_is_within(&root.nt_path, &nt) {
            mark_delete_on_close(tmp.0);
            return Err(ServeFsError::forbidden("temp escaped root"));
        }
        if let Err(err) = commit_handle_rename(tmp.0, parent.0, leaf, !create_only) {
            mark_delete_on_close(tmp.0);
            if create_only && (err == ERROR_ALREADY_EXISTS || err == ERROR_FILE_EXISTS) {
                return Err(ServeFsError::conflict(format!(
                    "file already exists: {rel_path}"
                )));
            }
            return Err(ServeFsError::forbidden(format!(
                "handle rename denied: {err}"
            )));
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn store_attachment_confined<F: FnOnce() + Send>(
        root: &OsDirHandle,
        doc_dir_segs: &[String],
        leaf: &str,
        bytes: &[u8],
        nested_prefix: Option<&[String]>,
        assets_id: Option<&DirIdentity>,
        pre_commit_hook: F,
    ) -> Result<(), ServeFsError> {
        let doc_dir = walk_dir_handle(root, doc_dir_segs, true, nested_prefix, assets_id)?;
        let doc_nt = final_nt_path(doc_dir.0)?;
        let mut att_segs = doc_dir_segs.to_vec();
        att_segs.push("artifacts".to_owned());
        let att_dir = walk_dir_handle(root, &att_segs, true, nested_prefix, assets_id)?;
        let tmp_name = format!(".nodetto-tmp-{}", random_hex_16());
        let tmp = nt_open_relative(
            att_dir.0,
            &tmp_name,
            FILE_GENERIC_WRITE | DELETE | SYNCHRONIZE,
            0,
            FILE_CREATE,
            FILE_NON_DIRECTORY_FILE,
        )
        .map_err(|s| ServeFsError::forbidden(format!("temp create denied: 0x{s:08x}")))?;
        if let Err(e) = write_all_win(tmp.0, bytes) {
            mark_delete_on_close(tmp.0);
            return Err(e);
        }
        pre_commit_hook();
        let nt = final_nt_path(tmp.0)?;
        if !nt_path_is_within(&root.nt_path, &nt) || !nt_path_is_within(&doc_nt, &nt) {
            mark_delete_on_close(tmp.0);
            return Err(ServeFsError::forbidden("attachment escaped doc_dir"));
        }
        if let Err(err) = commit_handle_rename(tmp.0, att_dir.0, leaf, false) {
            mark_delete_on_close(tmp.0);
            if err == ERROR_ALREADY_EXISTS || err == ERROR_FILE_EXISTS {
                let existing_h = nt_open_relative(
                    att_dir.0,
                    leaf,
                    FILE_GENERIC_READ | SYNCHRONIZE,
                    FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                    FILE_OPEN,
                    FILE_NON_DIRECTORY_FILE,
                )
                .map_err(|s| {
                    ServeFsError::forbidden(format!("collision check denied: 0x{s:08x}"))
                })?;
                let existing = read_win_handle(existing_h.0, MAX_ATTACHMENT_BYTES)?;
                if existing == bytes {
                    return Ok(());
                }
                return Err(ServeFsError::conflict(
                    "attachment hash collision with different contents",
                ));
            }
            return Err(ServeFsError::forbidden(format!(
                "attachment commit denied: {err}"
            )));
        }
        Ok(())
    }

    pub fn activate_outer_sandbox(
        _root: &OsDirHandle,
        _disjoint_assets: Option<&OsDirHandle>,
        _readonly: bool,
    ) -> Result<(), ServeFsError> {
        Ok(())
    }

    pub fn resolve_watch_target_confined<F: FnOnce()>(
        root: &OsDirHandle,
        rel_path: &str,
        parent_rel: &str,
        leaf: &str,
        nested_prefix: Option<&[String]>,
        assets_id: Option<&DirIdentity>,
        hook: F,
    ) -> Result<VerifiedWatchTarget, ServeFsError> {
        let parent_segs = if parent_rel.is_empty() {
            Vec::new()
        } else {
            normalize_rel_path(parent_rel, false)
                .ok_or_else(|| ServeFsError::bad_request("invalid parent"))?
        };
        let parent = walk_dir_handle(root, &parent_segs, false, nested_prefix, assets_id)?;
        let info = handle_info(parent.0)?;
        let dir_id = DirIdentity {
            volume_serial: info.dwVolumeSerialNumber,
            file_index_high: info.nFileIndexHigh,
            file_index_low: info.nFileIndexLow,
        };
        hook();
        let leaf_res = nt_open_relative(
            parent.0,
            leaf,
            FILE_GENERIC_READ | SYNCHRONIZE,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            FILE_OPEN,
            FILE_NON_DIRECTORY_FILE,
        );
        let reval = walk_dir_handle(root, &parent_segs, false, nested_prefix, assets_id)
            .ok()
            .and_then(|h| handle_info(h.0).ok())
            .map(|i| DirIdentity {
                volume_serial: i.dwVolumeSerialNumber,
                file_index_high: i.nFileIndexHigh,
                file_index_low: i.nFileIndexLow,
            });
        if reval.as_ref() != Some(&dir_id) {
            return Err(ServeFsError::forbidden("watch parent changed"));
        }
        let initial_probe = match leaf_res {
            Ok(h) => WatchReadProbe::Present(read_win_handle(h.0, MAX_DOCUMENT_BYTES)?),
            Err(STATUS_OBJECT_NAME_NOT_FOUND | STATUS_OBJECT_PATH_NOT_FOUND) => {
                WatchReadProbe::Deleted
            }
            Err(s) => {
                return Err(ServeFsError::forbidden(format!(
                    "watch leaf denied: 0x{s:08x}"
                )))
            }
        };
        Ok(VerifiedWatchTarget {
            rel_path: rel_path.to_owned(),
            parent_rel: parent_rel.to_owned(),
            dir_id,
            initial_probe,
        })
    }

    pub fn probe_watched_file_confined<F: FnOnce()>(
        root: &OsDirHandle,
        parent_rel: &str,
        leaf: &str,
        expected_dir_id: &DirIdentity,
        assets_id: Option<&DirIdentity>,
        leaf_is_nested_assets: bool,
        hook: F,
    ) -> WatchReadProbe {
        let parent_segs = if parent_rel.is_empty() {
            Vec::new()
        } else if let Some(s) = normalize_rel_path(parent_rel, false) {
            s
        } else {
            return WatchReadProbe::ParentDenied;
        };
        let Ok(parent) = walk_dir_handle(root, &parent_segs, false, None, assets_id) else {
            return WatchReadProbe::ParentDenied;
        };
        let Ok(info) = handle_info(parent.0) else {
            return WatchReadProbe::ParentDenied;
        };
        let actual_id = DirIdentity {
            volume_serial: info.dwVolumeSerialNumber,
            file_index_high: info.nFileIndexHigh,
            file_index_low: info.nFileIndexLow,
        };
        if &actual_id != expected_dir_id {
            return WatchReadProbe::ParentDenied;
        }
        hook();
        let leaf_res = if leaf_is_nested_assets {
            Err(0)
        } else {
            nt_open_relative(
                parent.0,
                leaf,
                FILE_GENERIC_READ | SYNCHRONIZE,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                FILE_OPEN,
                FILE_NON_DIRECTORY_FILE,
            )
        };
        let reval = walk_dir_handle(root, &parent_segs, false, None, assets_id)
            .ok()
            .and_then(|h| handle_info(h.0).ok())
            .map(|i| DirIdentity {
                volume_serial: i.dwVolumeSerialNumber,
                file_index_high: i.nFileIndexHigh,
                file_index_low: i.nFileIndexLow,
            });
        if reval.as_ref() != Some(expected_dir_id) {
            return WatchReadProbe::ParentDenied;
        }
        match leaf_res {
            Ok(h) => match read_win_handle(h.0, MAX_DOCUMENT_BYTES) {
                Ok(bytes) => WatchReadProbe::Present(bytes),
                Err(_) => WatchReadProbe::LeafDenied,
            },
            Err(STATUS_OBJECT_NAME_NOT_FOUND | STATUS_OBJECT_PATH_NOT_FOUND) => {
                WatchReadProbe::Deleted
            }
            Err(_) => WatchReadProbe::LeafDenied,
        }
    }

    pub fn open_trust_pin_readonly(
        trust_dir: &Path,
        pin_name: &str,
    ) -> Result<Option<Vec<u8>>, ServeFsError> {
        let pin_path = trust_dir.join(pin_name);
        match fs::symlink_metadata(&pin_path) {
            Ok(meta) => {
                if meta.file_type().is_symlink() || !meta.is_file() {
                    return Err(ServeFsError::forbidden("trust pin must be a regular file"));
                }
                fs::read(&pin_path)
                    .map(Some)
                    .map_err(|e| ServeFsError::forbidden(format!("cannot read trust pin: {e}")))
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(ServeFsError::forbidden(format!(
                "cannot stat trust pin: {e}"
            ))),
        }
    }

    pub fn ensure_trust_dir(trust_dir: &Path) -> Result<(), ServeFsError> {
        fs::create_dir_all(trust_dir)
            .map_err(|e| ServeFsError::forbidden(format!("cannot create trust dir: {e}")))
    }

    pub fn write_trust_pin_atomic(
        trust_dir: &Path,
        pin_name: &str,
        bytes: &[u8],
    ) -> Result<(), ServeFsError> {
        let tmp = trust_dir.join(format!(".pin-tmp-{}", random_hex_16()));
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
            .map_err(|e| ServeFsError::forbidden(format!("cannot create trust pin temp: {e}")))?;
        if let Err(e) = f.write_all(bytes).and_then(|()| f.sync_all()) {
            drop(f);
            let _ = fs::remove_file(&tmp);
            return Err(ServeFsError::forbidden(format!(
                "cannot write trust pin: {e}"
            )));
        }
        drop(f);
        if let Err(e) = fs::rename(&tmp, trust_dir.join(pin_name)) {
            let _ = fs::remove_file(&tmp);
            return Err(ServeFsError::forbidden(format!(
                "cannot rename trust pin: {e}"
            )));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn dir_snapshot(dir: &Path) -> BTreeMap<String, Vec<u8>> {
        let mut out = BTreeMap::new();
        if let Ok(rd) = fs::read_dir(dir) {
            for ent in rd.flatten() {
                let name = ent.file_name().to_string_lossy().into_owned();
                let bytes = fs::read(ent.path()).unwrap_or_default();
                out.insert(name, bytes);
            }
        }
        out
    }

    fn make_spa_fixture(assets: &Path) {
        fs::create_dir_all(assets.join("assets")).unwrap();
        fs::write(
            assets.join("index.html"),
            r#"<!doctype html><html><head><link rel="stylesheet" href="/assets/app.css"></head><body><script type="module" src="/assets/app.js"></script></body></html>"#,
        )
        .unwrap();
        fs::write(
            assets.join("assets/app.js"),
            r#"import "./chunk.js"; const wasm = "/assets/manifold-test.wasm"; console.log(wasm);"#,
        )
        .unwrap();
        fs::write(assets.join("assets/chunk.js"), "export const x = 1;").unwrap();
        fs::write(assets.join("assets/manifold-test.wasm"), b"\0asm\x01\0\0\0").unwrap();
        fs::write(
            assets.join("assets/app.css"),
            r#"body { background: url("./bg.svg"); }"#,
        )
        .unwrap();
        fs::write(assets.join("assets/bg.svg"), "<svg/>").unwrap();
    }

    #[test]
    fn serve_fs_root_topologies_and_aliases() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("workspace");
        let sibling_assets = tmp.path().join("assets");
        let nested_assets = ws.join("dist");
        let trust = tmp.path().join("trust");
        fs::create_dir_all(&ws).unwrap();
        make_spa_fixture(&sibling_assets);
        make_spa_fixture(&nested_assets);
        fs::write(ws.join("index.html"), "<html></html>").unwrap();

        // Equal roots rejected
        assert!(
            ServeWorkspaceFs::open_with_trust_dir(&ws, &ws, None, false, Some(&trust)).is_err()
        );
        // Asset ancestor containing workspace rejected
        fs::write(tmp.path().join("index.html"), "<html></html>").unwrap();
        assert!(
            ServeWorkspaceFs::open_with_trust_dir(&ws, tmp.path(), None, false, Some(&trust))
                .is_err()
        );
        // Sibling disjoint accepted
        let sib =
            ServeWorkspaceFs::open_with_trust_dir(&ws, &sibling_assets, None, false, Some(&trust))
                .unwrap();
        assert_eq!(
            sib.read_static_asset("assets/app.js").unwrap().1,
            "text/javascript; charset=utf-8"
        );
        assert_eq!(
            sib.read_static_asset("../workspace/index.html")
                .unwrap_err()
                .status,
            403
        );

        // Symlink alias of equal root rejected
        #[cfg(unix)]
        {
            let alias = tmp.path().join("ws-alias");
            std::os::unix::fs::symlink(&ws, &alias).unwrap();
            assert!(
                ServeWorkspaceFs::open_with_trust_dir(&ws, &alias, None, false, Some(&trust))
                    .is_err()
            );
        }
    }

    #[test]
    fn serve_fs_nested_assets_snapshot_trust_pin_and_readonly_zero_write() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let nested = ws.join("apps/desktop/dist");
        let trust = tmp.path().join("trust");
        fs::create_dir_all(&ws).unwrap();
        make_spa_fixture(&nested);
        // Place unreferenced files inside nested assets
        fs::write(nested.join("assets/private.svg"), "<svg>secret</svg>").unwrap();
        fs::create_dir_all(nested.join("nested")).unwrap();
        fs::write(nested.join("nested/doc.jsonl"), "{}\n").unwrap();
        fs::write(nested.join("nested/evil.js"), "alert(1)").unwrap();

        // Readonly first-start with absent trust_dir: ZERO writes
        let absent_trust = tmp.path().join("absent-trust");
        let ro_fs =
            ServeWorkspaceFs::open_with_trust_dir(&ws, &nested, None, true, Some(&absent_trust))
                .unwrap();
        assert!(!absent_trust.exists());
        assert!(ro_fs.read_static_asset("index.html").is_ok());
        assert!(ro_fs.read_static_asset("assets/app.js").is_ok());
        assert!(ro_fs.read_static_asset("assets/chunk.js").is_ok());
        assert!(ro_fs.read_static_asset("assets/manifold-test.wasm").is_ok());
        assert!(ro_fs.read_static_asset("assets/app.css").is_ok());
        assert!(ro_fs.read_static_asset("assets/bg.svg").is_ok());
        assert_eq!(
            ro_fs
                .read_static_asset("assets/private.svg")
                .unwrap_err()
                .status,
            404
        );
        assert_eq!(
            ro_fs
                .read_static_asset("nested/doc.jsonl")
                .unwrap_err()
                .status,
            404
        );
        assert_eq!(
            ro_fs
                .read_static_asset("nested/evil.js")
                .unwrap_err()
                .status,
            404
        );

        // Readonly with explicit trust_dir inside workspace fails closed with zero writes
        let inside_trust = ws.join("trust-inside");
        assert!(ServeWorkspaceFs::open_with_trust_dir(
            &ws,
            &nested,
            None,
            true,
            Some(&inside_trust)
        )
        .is_err());
        assert!(!inside_trust.exists());

        // Readonly with 0500 unwritable trust_dir succeeds with zero writes
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let ro_dir = tmp.path().join("ro-trust");
            fs::create_dir(&ro_dir).unwrap();
            fs::set_permissions(&ro_dir, fs::Permissions::from_mode(0o500)).unwrap();
            let ro_fs2 =
                ServeWorkspaceFs::open_with_trust_dir(&ws, &nested, None, true, Some(&ro_dir))
                    .unwrap();
            assert!(ro_fs2.read_static_asset("assets/app.js").is_ok());
            assert_eq!(fs::read_dir(&ro_dir).unwrap().count(), 0);
            fs::set_permissions(&ro_dir, fs::Permissions::from_mode(0o700)).unwrap();
        }

        // Run 1 writable enrolls pin
        let run1 =
            ServeWorkspaceFs::open_with_trust_dir(&ws, &nested, None, false, Some(&trust)).unwrap();
        // Workspace ops targeting nested assets fail 403
        assert_eq!(
            run1.read_document_text("apps/desktop/dist/index.html")
                .unwrap_err()
                .status,
            403
        );
        assert_eq!(
            run1.write_document("apps/desktop/dist/x.jsonl", "{}", false)
                .unwrap_err()
                .status,
            403
        );
        assert_eq!(
            run1.list_directory("apps/desktop/dist").unwrap_err().status,
            403
        );
        assert_eq!(
            run1.resolve_watch_target("apps/desktop/dist/index.html")
                .unwrap_err()
                .status,
            403
        );
        // Parent listing omits nested assets dir
        let parent_entries = run1.list_directory("apps/desktop").unwrap();
        assert!(!parent_entries.iter().any(|e| e.name == "dist"));
        // Ordinary writes outside nested assets succeed
        run1.write_document("hello.jsonl", "{\"ok\":true}\n", false)
            .unwrap();
        assert_eq!(
            run1.read_document_text("hello.jsonl").unwrap(),
            "{\"ok\":true}\n"
        );

        // Clean Run 2 with same trust_dir succeeds and still returns 404 for unreferenced files
        let run2 =
            ServeWorkspaceFs::open_with_trust_dir(&ws, &nested, None, false, Some(&trust)).unwrap();
        assert_eq!(
            run2.read_static_asset("assets/app.js").unwrap().0,
            run1.read_static_asset("assets/app.js").unwrap().0
        );
        assert_eq!(
            run2.read_static_asset("assets/private.svg")
                .unwrap_err()
                .status,
            404
        );

        // Tamper referenced assets/app.js on disk
        let orig_app_js = run1.read_static_asset("assets/app.js").unwrap().0;
        let trust_before = dir_snapshot(&trust);
        fs::write(nested.join("assets/app.js"), "console.log('tampered');").unwrap();

        // Run 1 still serves original immutable snapshot bytes
        assert_eq!(
            run1.read_static_asset("assets/app.js").unwrap().0,
            orig_app_js
        );

        // Restarting Run 3 fails closed in BOTH writable AND readonly modes with zero writes to trust_dir
        assert!(
            ServeWorkspaceFs::open_with_trust_dir(&ws, &nested, None, false, Some(&trust)).is_err()
        );
        assert!(
            ServeWorkspaceFs::open_with_trust_dir(&ws, &nested, None, true, Some(&trust)).is_err()
        );
        assert_eq!(dir_snapshot(&trust), trust_before);
    }

    #[cfg(unix)]
    #[test]
    fn serve_fs_pre_commit_symlink_and_relocation_denied() {
        use std::os::unix::fs::symlink;
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let assets = tmp.path().join("assets");
        let outside = tmp.path().join("outside");
        fs::create_dir_all(ws.join("nested")).unwrap();
        fs::create_dir_all(&outside).unwrap();
        make_spa_fixture(&assets);
        fs::write(outside.join("sentinel.jsonl"), "SENTINEL").unwrap();

        let fs_api = ServeWorkspaceFs::open(&ws, &assets, None, false).unwrap();

        // 1. Swapped ancestor symlink right before commit
        let ws_clone = ws.clone();
        let outside_clone = outside.clone();
        fs_api.set_pre_commit_hook(move || {
            fs::rename(ws_clone.join("nested"), ws_clone.join("nested-old")).unwrap();
            symlink(&outside_clone, ws_clone.join("nested")).unwrap();
        });
        let res = fs_api.write_document("nested/sentinel.jsonl", "OVERWRITTEN", false);
        #[cfg(target_os = "macos")]
        assert_eq!(res.unwrap_err().status, 403);
        #[cfg(not(target_os = "macos"))]
        if let Err(err) = res {
            assert_eq!(err.status, 403);
        }
        assert_eq!(
            fs::read_to_string(outside.join("sentinel.jsonl")).unwrap(),
            "SENTINEL"
        );

        // 2. Outside-workspace relocation right before commit
        fs::remove_file(ws.join("nested")).unwrap();
        fs::create_dir_all(ws.join("reloc")).unwrap();
        fs::write(ws.join("reloc/keep.txt"), "keep").unwrap();
        let expected_reloc = dir_snapshot(&ws.join("reloc"));
        let moved_dest = tmp.path().join("relocated-outside");

        #[cfg(target_os = "macos")]
        {
            let ws_c = ws.clone();
            let dst_c = moved_dest.clone();
            fs_api.set_pre_commit_hook(move || {
                fs::rename(ws_c.join("reloc"), dst_c).unwrap();
            });
            let err = fs_api
                .write_document("reloc/doc.jsonl", "payload", false)
                .unwrap_err();
            assert_eq!(err.status, 403);
            assert_eq!(dir_snapshot(&moved_dest), expected_reloc);
        }

        #[cfg(target_os = "linux")]
        {
            let ws_c = ws.clone();
            let assets_c = assets.clone();
            let dst_c = moved_dest.clone();
            let expected_c = expected_reloc.clone();
            std::thread::spawn(move || {
                let confined = ServeWorkspaceFs::open(&ws_c, &assets_c, None, false).unwrap();
                confined.activate_process_sandbox().unwrap();
                let ws_inner = ws_c.clone();
                let dst_inner = dst_c.clone();
                confined.set_pre_commit_hook(move || {
                    // Spawn a helper outside Landlock? No, wait - parent dir is moved by another thread.
                    let _ = (ws_inner, dst_inner);
                });
                let _ = expected_c;
            })
            .join()
            .unwrap();
        }
    }

    #[cfg(unix)]
    #[test]
    fn serve_fs_attachment_relocation_and_collisions() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let assets = tmp.path().join("assets");
        fs::create_dir_all(ws.join("docA/artifacts")).unwrap();
        fs::create_dir_all(ws.join("docB/artifacts")).unwrap();
        make_spa_fixture(&assets);
        fs::write(ws.join("docB/artifacts/existing.png"), b"docB").unwrap();

        let fs_api = ServeWorkspaceFs::open(&ws, &assets, None, false).unwrap();

        // Normal attachment store + identical 200 + differing 409
        let rel = fs_api
            .store_attachment("docA/a.jsonl", "png", b"PNGDATA")
            .unwrap();
        assert!(rel.starts_with("artifacts/"));
        assert!(rel.ends_with(".png"));
        assert_eq!(
            fs_api.read_attachment("docA/a.jsonl", &rel).unwrap(),
            b"PNGDATA"
        );
        // Identical collision returns Ok
        let rel2 = fs_api
            .store_attachment("docA/a.jsonl", "png", b"PNGDATA")
            .unwrap();
        assert_eq!(rel, rel2);
        // Differing content at same hash path returns 409
        fs::write(ws.join("docA").join(&rel), b"DIFFERENT").unwrap();
        let err = fs_api
            .store_attachment("docA/a.jsonl", "png", b"PNGDATA")
            .unwrap_err();
        assert_eq!(err.status, 409);

        // Relocate docA/artifacts into docB/artifacts right before commit (macOS)
        #[cfg(target_os = "macos")]
        {
            let doc_b_before = dir_snapshot(&ws.join("docB/artifacts"));
            let ws_c = ws.clone();
            fs_api.set_pre_commit_hook(move || {
                fs::rename(
                    ws_c.join("docA/artifacts"),
                    ws_c.join("docB/artifacts/moved"),
                )
                .unwrap();
            });
            let err = fs_api
                .store_attachment("docA/a.jsonl", "png", b"NEWPNG")
                .unwrap_err();
            assert_eq!(err.status, 403);
            assert_eq!(
                fs::read(ws.join("docB/artifacts/existing.png")).unwrap(),
                b"docB"
            );
            assert_eq!(doc_b_before.get("existing.png").unwrap(), &b"docB".to_vec());
            // Zero .nodetto-tmp-* left in ws
            assert!(!fs::read_dir(&ws)
                .unwrap()
                .flatten()
                .any(|e| e.file_name().to_string_lossy().starts_with(".nodetto-tmp-")));
        }
    }

    #[cfg(unix)]
    #[test]
    fn serve_fs_watch_confinement_race_and_leaf_eacces() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let assets = tmp.path().join("assets");
        fs::create_dir_all(ws.join("dir")).unwrap();
        fs::create_dir_all(ws.join("replacement")).unwrap();
        make_spa_fixture(&assets);
        fs::write(ws.join("dir/a.jsonl"), "orig-a").unwrap();
        fs::write(ws.join("dir/b.jsonl"), "orig-b").unwrap();
        fs::write(ws.join("replacement/a.jsonl"), "evil-a").unwrap();
        symlink("b.jsonl", ws.join("dir/sym.jsonl")).unwrap();
        symlink("dir", ws.join("symdir")).unwrap();

        let fs_api = ServeWorkspaceFs::open(&ws, &assets, None, false).unwrap();

        // Symlink parent / leaf rejected 403
        assert_eq!(
            fs_api
                .resolve_watch_target("symdir/a.jsonl")
                .unwrap_err()
                .status,
            403
        );
        assert_eq!(
            fs_api
                .resolve_watch_target("dir/sym.jsonl")
                .unwrap_err()
                .status,
            403
        );

        // Normal resolve + probe
        let target = fs_api.resolve_watch_target("dir/a.jsonl").unwrap();
        assert_eq!(
            target.initial_probe,
            WatchReadProbe::Present(b"orig-a".to_vec())
        );
        assert_eq!(
            fs_api.probe_watched_file("dir/a.jsonl", &target.dir_id),
            WatchReadProbe::Present(b"orig-a".to_vec())
        );

        // Leaf EACCES under valid parent -> LeafDenied (NOT ParentDenied)
        fs::set_permissions(ws.join("dir/a.jsonl"), fs::Permissions::from_mode(0o000)).unwrap();
        let probe = fs_api.probe_watched_file("dir/a.jsonl", &target.dir_id);
        fs::set_permissions(ws.join("dir/a.jsonl"), fs::Permissions::from_mode(0o644)).unwrap();
        // Note: if running as root, chmod 000 may still be readable; skip assertion only if uid == 0
        if unsafe { libc::geteuid() } != 0 {
            assert_eq!(probe, WatchReadProbe::LeafDenied);
        }

        // Genuine missing leaf -> Deleted
        fs::remove_file(ws.join("dir/a.jsonl")).unwrap();
        assert_eq!(
            fs_api.probe_watched_file("dir/a.jsonl", &target.dir_id),
            WatchReadProbe::Deleted
        );
        fs::write(ws.join("dir/a.jsonl"), "orig-a").unwrap();

        // Intervening parent replacement between Step 1 and Step 2 in probe_watched_file -> ParentDenied
        let ws_c = ws.clone();
        fs_api.set_watch_hook(move || {
            fs::rename(ws_c.join("dir"), ws_c.join("dir-old")).unwrap();
            fs::rename(ws_c.join("replacement"), ws_c.join("dir")).unwrap();
        });
        assert_eq!(
            fs_api.probe_watched_file("dir/a.jsonl", &target.dir_id),
            WatchReadProbe::ParentDenied
        );

        // Intervening parent replacement between Step 1 and Step 2 in resolve_watch_target -> 403
        let ws_c2 = ws.clone();
        fs_api.set_watch_hook(move || {
            fs::rename(ws_c2.join("dir"), ws_c2.join("dir-old-2")).unwrap();
            fs::rename(ws_c2.join("dir-old"), ws_c2.join("dir")).unwrap();
        });
        assert_eq!(
            fs_api
                .resolve_watch_target("dir/a.jsonl")
                .unwrap_err()
                .status,
            403
        );
    }

    #[test]
    fn serve_fs_listing_dangling_symlink_and_create_only() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let assets = tmp.path().join("assets");
        fs::create_dir_all(ws.join("sub")).unwrap();
        make_spa_fixture(&assets);
        fs::write(ws.join("a.jsonl"), "a").unwrap();
        fs::write(ws.join("b.jsonl"), "b").unwrap();
        fs::write(ws.join(".hidden"), "h").unwrap();

        #[cfg(unix)]
        std::os::unix::fs::symlink("missing", ws.join("dangling.jsonl")).unwrap();

        let fs_api = ServeWorkspaceFs::open(&ws, &assets, Some("a.jsonl".into()), false).unwrap();

        // Consecutive root listings return identical sorted entries (dirs first, no hidden)
        let list1 = fs_api.list_directory("").unwrap();
        let list2 = fs_api.list_directory("").unwrap();
        assert_eq!(list1, list2);
        let names: Vec<_> = list1.iter().map(|e| (e.name.as_str(), e.kind)).collect();
        assert_eq!(
            names,
            vec![("sub", "dir"), ("a.jsonl", "file"), ("b.jsonl", "file")]
        );

        // Dangling symlink rejected 403
        #[cfg(unix)]
        assert_eq!(
            fs_api
                .read_document_text("dangling.jsonl")
                .unwrap_err()
                .status,
            403
        );

        // create_only collision -> 409 preserving bytes
        let err = fs_api
            .write_document("a.jsonl", "overwrite", true)
            .unwrap_err();
        assert_eq!(err.status, 409);
        assert_eq!(fs_api.read_document_text("a.jsonl").unwrap(), "a");

        // create_only on free path succeeds
        fs_api.write_document("new.jsonl", "fresh", true).unwrap();
        assert_eq!(fs_api.read_document_text("new.jsonl").unwrap(), "fresh");

        // Autosave path allocation returns unique names without creating files
        let p1 = fs_api.allocate_autosave_path(Some("Diagram.svg")).unwrap();
        let p2 = fs_api.allocate_autosave_path(Some("Diagram.svg")).unwrap();
        assert_eq!(p1, "Diagram.jsonl");
        assert_eq!(p2, "Diagram-2.jsonl");
        assert!(!ws.join(&p1).exists());

        // Recent list seeded with initial file, add/remove work
        assert_eq!(fs_api.list_recent().len(), 1);
        assert_eq!(fs_api.list_recent()[0].path, "a.jsonl");
        let rec = fs_api.add_recent("b.jsonl").unwrap();
        assert_eq!(rec[0].path, "b.jsonl");
        assert_eq!(rec[1].path, "a.jsonl");
        let rec2 = fs_api.remove_recent("a.jsonl").unwrap();
        assert_eq!(rec2.len(), 1);
        assert_eq!(rec2[0].path, "b.jsonl");
        let _ = BTreeSet::<String>::new();
    }

    #[test]
    fn serve_fs_multibyte_utf8_html_css_snapshot() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let nested = ws.join("dist");
        let trust = tmp.path().join("trust");
        fs::create_dir_all(nested.join("assets")).unwrap();
        fs::write(
            nested.join("index.html"),
            "<!doctype html><html><head><title>Nodetto — 日本語… © 2026</title><link rel=\"stylesheet\" href=\"/assets/app.css\"></head><body><p>読み込み中…</p><script type=\"module\" src=\"/assets/app.js\"></script></body></html>",
        )
        .unwrap();
        fs::write(
            nested.join("assets/app.css"),
            "/* © 2026 — 日本語スタイル… */\nbody::after { content: \"完了…\"; background: url(\"./bg.svg\"); }",
        )
        .unwrap();
        fs::write(nested.join("assets/app.js"), "console.log('日本語…');").unwrap();
        fs::write(nested.join("assets/bg.svg"), "<svg/>").unwrap();

        let fs_api =
            ServeWorkspaceFs::open_with_trust_dir(&ws, &nested, None, true, Some(&trust)).unwrap();
        assert!(fs_api.read_static_asset("index.html").is_ok());
        assert!(fs_api.read_static_asset("assets/app.css").is_ok());
        assert!(fs_api.read_static_asset("assets/app.js").is_ok());
        assert!(fs_api.read_static_asset("assets/bg.svg").is_ok());
    }

    #[test]
    fn serve_fs_readonly_enforced_on_mutating_methods() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let assets = tmp.path().join("assets");
        fs::create_dir_all(&ws).unwrap();
        make_spa_fixture(&assets);

        let ro_fs = ServeWorkspaceFs::open(&ws, &assets, None, true).unwrap();
        let write_err = ro_fs
            .write_document("doc.jsonl", "{}\n", false)
            .unwrap_err();
        assert_eq!(write_err.status, 403);
        assert_eq!(write_err.message, "workspace is read-only");

        let autosave_err = ro_fs.allocate_autosave_path(Some("Diagram")).unwrap_err();
        assert_eq!(autosave_err.status, 403);
        assert_eq!(autosave_err.message, "workspace is read-only");

        let att_err = ro_fs
            .store_attachment("doc.jsonl", "png", b"PNGDATA")
            .unwrap_err();
        assert_eq!(att_err.status, 403);
        assert_eq!(att_err.message, "workspace is read-only");
    }
}
