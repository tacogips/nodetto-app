//! Confined descriptor-bound file watcher and per-client SSE manager for `nodetto-cli serve`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};
use tokio::sync::mpsc::{self, UnboundedReceiver, UnboundedSender};
use tokio::task::JoinHandle;

use crate::serve_fs::{
    DirIdentity, ServeFsError, ServeWorkspaceFs, VerifiedWatchTarget, WatchReadProbe,
};
use crate::serve_policy::{
    is_valid_token_char, on_fs_event, record_self_write, watch_clear, watch_set, WatchState,
};

pub const DEFAULT_CLIENT_ID: &str = "default";
const DEFAULT_POLL_INTERVAL_MS: u64 = 100;
const DEFAULT_KEEPALIVE_MS: u64 = 20_000;

static STREAM_ID_COUNTER: AtomicU64 = AtomicU64::new(1);

pub fn is_valid_client_id(raw: &str) -> bool {
    !raw.is_empty() && raw.len() <= 64 && raw.chars().all(is_valid_token_char)
}

pub trait WatchFs: Send + Sync + 'static {
    fn resolve_watch_target(&self, rel_path: &str) -> Result<VerifiedWatchTarget, ServeFsError>;
    fn probe_watched_file(
        &self,
        rel_path: &str,
        expected_parent_dir_id: &DirIdentity,
    ) -> WatchReadProbe;
}

impl WatchFs for ServeWorkspaceFs {
    fn resolve_watch_target(&self, rel_path: &str) -> Result<VerifiedWatchTarget, ServeFsError> {
        ServeWorkspaceFs::resolve_watch_target(self, rel_path)
    }

    fn probe_watched_file(
        &self,
        rel_path: &str,
        expected_parent_dir_id: &DirIdentity,
    ) -> WatchReadProbe {
        ServeWorkspaceFs::probe_watched_file(self, rel_path, expected_parent_dir_id)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct TargetKey {
    rel_path: String,
    parent_rel: String,
    dir_id: DirIdentity,
}

struct WatchedTarget {
    last_digest: Option<String>,
    ref_count: usize,
}

struct ClientSubscription {
    state: WatchState,
    target: Option<TargetKey>,
    streams: HashMap<u64, UnboundedSender<String>>,
    had_stream: bool,
}

impl ClientSubscription {
    fn new() -> Self {
        Self {
            state: WatchState {
                watched: None,
                last_self_write: None,
            },
            target: None,
            streams: HashMap::new(),
            had_stream: false,
        }
    }
}

struct WatchInner {
    subscriptions: HashMap<String, ClientSubscription>,
    targets: HashMap<TargetKey, WatchedTarget>,
    poll_task: Option<JoinHandle<()>>,
    keepalives: HashMap<u64, JoinHandle<()>>,
}

pub struct ServeWatchManager {
    fs: Arc<dyn WatchFs>,
    poll_interval_ms: u64,
    keepalive_ms: u64,
    now_ms: Arc<dyn Fn() -> u64 + Send + Sync>,
    inner: Mutex<WatchInner>,
}

pub struct StreamGuard {
    manager: Arc<ServeWatchManager>,
    client_id: String,
    stream_id: u64,
    detached: bool,
}

impl Drop for StreamGuard {
    fn drop(&mut self) {
        if self.detached {
            return;
        }
        self.detached = true;
        self.manager.detach_stream(&self.client_id, self.stream_id);
    }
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

fn system_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn release_sub_target(inner: &mut WatchInner, client_id: &str) {
    let old_key = inner.subscriptions.get_mut(client_id).and_then(|sub| {
        let prev = sub.target.take();
        let state = std::mem::replace(
            &mut sub.state,
            WatchState {
                watched: None,
                last_self_write: None,
            },
        );
        sub.state = watch_clear(state);
        prev
    });
    if let Some(key) = old_key {
        let remove = if let Some(t) = inner.targets.get_mut(&key) {
            t.ref_count = t.ref_count.saturating_sub(1);
            t.ref_count == 0
        } else {
            false
        };
        if remove {
            inner.targets.remove(&key);
        }
    }
    if inner.targets.is_empty() {
        if let Some(handle) = inner.poll_task.take() {
            handle.abort();
        }
    }
}

impl ServeWatchManager {
    pub fn new(fs: Arc<dyn WatchFs>) -> Arc<Self> {
        Self::with_options(
            fs,
            DEFAULT_POLL_INTERVAL_MS,
            DEFAULT_KEEPALIVE_MS,
            Arc::new(system_now_ms),
        )
    }

    pub fn with_options(
        fs: Arc<dyn WatchFs>,
        poll_interval_ms: u64,
        keepalive_ms: u64,
        now_ms: Arc<dyn Fn() -> u64 + Send + Sync>,
    ) -> Arc<Self> {
        Arc::new(Self {
            fs,
            poll_interval_ms,
            keepalive_ms,
            now_ms,
            inner: Mutex::new(WatchInner {
                subscriptions: HashMap::new(),
                targets: HashMap::new(),
                poll_task: None,
                keepalives: HashMap::new(),
            }),
        })
    }

    pub fn set_watch(
        self: &Arc<Self>,
        client_id: &str,
        rel_path: &str,
    ) -> Result<String, ServeFsError> {
        let resolved = self.fs.resolve_watch_target(rel_path)?;
        let key = TargetKey {
            rel_path: resolved.rel_path.clone(),
            parent_rel: resolved.parent_rel,
            dir_id: resolved.dir_id,
        };
        let initial_digest = match resolved.initial_probe {
            WatchReadProbe::Present(bytes) => Some(sha256_hex(&bytes)),
            WatchReadProbe::Deleted => None,
            WatchReadProbe::LeafDenied | WatchReadProbe::ParentDenied => {
                return Err(ServeFsError::forbidden("watch target denied"));
            }
        };

        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let same_target = inner
            .subscriptions
            .get(client_id)
            .and_then(|s| s.target.as_ref())
            == Some(&key)
            && inner.targets.contains_key(&key);

        if !same_target {
            release_sub_target(&mut inner, client_id);
            let entry = inner
                .targets
                .entry(key.clone())
                .or_insert_with(|| WatchedTarget {
                    last_digest: initial_digest,
                    ref_count: 0,
                });
            entry.ref_count += 1;
            let sub = inner
                .subscriptions
                .entry(client_id.to_owned())
                .or_insert_with(ClientSubscription::new);
            sub.target = Some(key);
        }

        let sub = inner
            .subscriptions
            .entry(client_id.to_owned())
            .or_insert_with(ClientSubscription::new);
        let prev_state = std::mem::replace(
            &mut sub.state,
            WatchState {
                watched: None,
                last_self_write: None,
            },
        );
        let segs: Vec<String> = resolved.rel_path.split('/').map(str::to_owned).collect();
        sub.state = watch_set(prev_state, segs);

        if inner.poll_task.is_none() {
            if let Ok(handle) = tokio::runtime::Handle::try_current() {
                let mgr = Arc::clone(self);
                let period = Duration::from_millis(self.poll_interval_ms.max(1));
                inner.poll_task = Some(handle.spawn(async move {
                    let mut interval = tokio::time::interval(period);
                    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                    interval.tick().await;
                    loop {
                        interval.tick().await;
                        mgr.poll_once(None);
                    }
                }));
            }
        }

        Ok(resolved.rel_path)
    }

    pub fn clear_watch(&self, client_id: &str) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        release_sub_target(&mut inner, client_id);
        let should_remove = inner
            .subscriptions
            .get(client_id)
            .is_some_and(|s| s.streams.is_empty());
        if should_remove {
            inner.subscriptions.remove(client_id);
        }
    }

    pub fn record_self_write_bytes(&self, client_id: &str, rel_path: &str, bytes: &[u8]) {
        let digest = sha256_hex(bytes);
        let now = (self.now_ms)();
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(sub) = inner.subscriptions.get_mut(client_id) {
                let prev = std::mem::replace(
                    &mut sub.state,
                    WatchState {
                        watched: None,
                        last_self_write: None,
                    },
                );
                let segs: Vec<String> = rel_path.split('/').map(str::to_owned).collect();
                sub.state = record_self_write(prev, segs, digest, now);
            }
        }
        self.poll_once(Some(rel_path));
    }

    pub fn attach_stream(
        self: &Arc<Self>,
        client_id: &str,
    ) -> (UnboundedReceiver<String>, StreamGuard) {
        let (tx, rx) = mpsc::unbounded_channel();
        let stream_id = STREAM_ID_COUNTER.fetch_add(1, Ordering::Relaxed);
        let _ = tx.send("event: ready\ndata: {}\n\n".to_owned());

        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let sub = inner
            .subscriptions
            .entry(client_id.to_owned())
            .or_insert_with(ClientSubscription::new);
        sub.had_stream = true;
        sub.streams.insert(stream_id, tx.clone());

        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            let period = Duration::from_millis(self.keepalive_ms.max(1));
            let ka_tx = tx;
            let task = handle.spawn(async move {
                let mut interval = tokio::time::interval(period);
                interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                interval.tick().await;
                loop {
                    interval.tick().await;
                    if ka_tx.send(": keepalive\n\n".to_owned()).is_err() {
                        break;
                    }
                }
            });
            inner.keepalives.insert(stream_id, task);
        }

        let guard = StreamGuard {
            manager: Arc::clone(self),
            client_id: client_id.to_owned(),
            stream_id,
            detached: false,
        };
        (rx, guard)
    }

    fn detach_stream(&self, client_id: &str, stream_id: u64) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(ka) = inner.keepalives.remove(&stream_id) {
            ka.abort();
        }
        let should_clear = if let Some(sub) = inner.subscriptions.get_mut(client_id) {
            sub.streams.remove(&stream_id);
            sub.streams.is_empty() && sub.had_stream
        } else {
            false
        };
        if should_clear {
            release_sub_target(&mut inner, client_id);
            if inner
                .subscriptions
                .get(client_id)
                .is_some_and(|s| s.streams.is_empty())
            {
                inner.subscriptions.remove(client_id);
            }
        }
    }

    pub fn poll_once(&self, only_rel_path: Option<&str>) {
        let keys: Vec<TargetKey> = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner
                .targets
                .keys()
                .filter(|k| only_rel_path.is_none_or(|p| k.rel_path == p))
                .cloned()
                .collect()
        };

        for key in keys {
            let probe = self.fs.probe_watched_file(&key.rel_path, &key.dir_id);
            let now = (self.now_ms)();
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if !inner.targets.contains_key(&key) {
                continue;
            }
            match probe {
                WatchReadProbe::ParentDenied => {
                    let affected: Vec<String> = inner
                        .subscriptions
                        .iter()
                        .filter_map(|(cid, sub)| {
                            sub.target.as_ref().and_then(|t| {
                                (t.parent_rel == key.parent_rel && t.dir_id == key.dir_id)
                                    .then(|| cid.clone())
                            })
                        })
                        .collect();
                    for cid in affected {
                        release_sub_target(&mut inner, &cid);
                        if inner
                            .subscriptions
                            .get(&cid)
                            .is_some_and(|s| s.streams.is_empty())
                        {
                            inner.subscriptions.remove(&cid);
                        }
                    }
                }
                WatchReadProbe::LeafDenied => {
                    let affected: Vec<String> = inner
                        .subscriptions
                        .iter()
                        .filter(|(_, sub)| sub.target.as_ref() == Some(&key))
                        .map(|(cid, _)| cid.clone())
                        .collect();
                    for cid in affected {
                        release_sub_target(&mut inner, &cid);
                        if inner
                            .subscriptions
                            .get(&cid)
                            .is_some_and(|s| s.streams.is_empty())
                        {
                            inner.subscriptions.remove(&cid);
                        }
                    }
                }
                WatchReadProbe::Deleted => {
                    let changed = if let Some(t) = inner.targets.get_mut(&key) {
                        if t.last_digest.is_some() {
                            t.last_digest = None;
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    };
                    if changed {
                        Self::dispatch_event(&mut inner, &key, "", now);
                    }
                }
                WatchReadProbe::Present(bytes) => {
                    let digest = sha256_hex(&bytes);
                    let changed = if let Some(t) = inner.targets.get_mut(&key) {
                        if t.last_digest.as_deref() != Some(digest.as_str()) {
                            t.last_digest = Some(digest.clone());
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    };
                    if changed {
                        Self::dispatch_event(&mut inner, &key, &digest, now);
                    }
                }
            }
        }
    }

    fn dispatch_event(inner: &mut WatchInner, key: &TargetKey, digest: &str, now_ms: u64) {
        let segs: Vec<String> = key.rel_path.split('/').map(str::to_owned).collect();
        let payload = format!(
            "event: file-changed\ndata: {}\n\n",
            serde_json::json!({ "path": key.rel_path })
        );
        for sub in inner.subscriptions.values_mut() {
            if sub.target.as_ref() != Some(key) {
                continue;
            }
            let prev = std::mem::replace(
                &mut sub.state,
                WatchState {
                    watched: None,
                    last_self_write: None,
                },
            );
            let (emit, next_state) = on_fs_event(prev, &segs, digest, now_ms);
            sub.state = next_state;
            if emit {
                for tx in sub.streams.values() {
                    let _ = tx.send(payload.clone());
                }
            }
        }
    }

    pub fn close(&self) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(task) = inner.poll_task.take() {
            task.abort();
        }
        for (_, ka) in inner.keepalives.drain() {
            ka.abort();
        }
        inner.subscriptions.clear();
        inner.targets.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::Path;

    fn make_spa(assets: &Path) {
        fs::create_dir_all(assets).unwrap();
        fs::write(assets.join("index.html"), "<html></html>").unwrap();
    }

    fn drain_rx(rx: &mut UnboundedReceiver<String>) -> Vec<String> {
        let mut out = Vec::new();
        while let Ok(msg) = rx.try_recv() {
            out.push(msg);
        }
        out
    }

    #[test]
    fn serve_watch_client_id_validation() {
        assert!(is_valid_client_id("a+%&=b"));
        assert!(is_valid_client_id(DEFAULT_CLIENT_ID));
        assert!(!is_valid_client_id(""));
        assert!(!is_valid_client_id("a b"));
        assert!(!is_valid_client_id("é"));
        assert!(!is_valid_client_id(&"x".repeat(65)));
    }

    #[test]
    fn serve_watch_self_write_suppression_and_deletion() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let assets = tmp.path().join("assets");
        fs::create_dir_all(ws.join("dir")).unwrap();
        make_spa(&assets);
        fs::write(ws.join("dir/a.jsonl"), "v1").unwrap();

        let ws_fs = Arc::new(ServeWorkspaceFs::open(&ws, &assets, None, false).unwrap());
        let now = Arc::new(AtomicU64::new(1000));
        let now_c = Arc::clone(&now);
        let mgr = ServeWatchManager::with_options(
            ws_fs,
            100_000,
            100_000,
            Arc::new(move || now_c.load(Ordering::Relaxed)),
        );

        let (mut rx_a, _ga) = mgr.attach_stream("tab-a");
        let (mut rx_b, _gb) = mgr.attach_stream("tab-b");
        assert_eq!(drain_rx(&mut rx_a), vec!["event: ready\ndata: {}\n\n"]);
        assert_eq!(drain_rx(&mut rx_b), vec!["event: ready\ndata: {}\n\n"]);

        mgr.set_watch("tab-a", "dir/a.jsonl").unwrap();
        mgr.set_watch("tab-b", "dir/a.jsonl").unwrap();

        // Tab B writes -> B suppressed, A notified immediately
        fs::write(ws.join("dir/a.jsonl"), "v2").unwrap();
        mgr.record_self_write_bytes("tab-b", "dir/a.jsonl", b"v2");
        assert_eq!(
            drain_rx(&mut rx_a),
            vec!["event: file-changed\ndata: {\"path\":\"dir/a.jsonl\"}\n\n"]
        );
        assert!(drain_rx(&mut rx_b).is_empty());

        // External write with different digest -> both notified
        fs::write(ws.join("dir/a.jsonl"), "v3").unwrap();
        mgr.poll_once(None);
        assert_eq!(drain_rx(&mut rx_a).len(), 1);
        assert_eq!(drain_rx(&mut rx_b).len(), 1);

        // Genuine deletion -> emits file-changed
        fs::remove_file(ws.join("dir/a.jsonl")).unwrap();
        mgr.poll_once(None);
        assert_eq!(drain_rx(&mut rx_a).len(), 1);
        assert_eq!(drain_rx(&mut rx_b).len(), 1);
        // Repeated poll while deleted -> no duplicate
        mgr.poll_once(None);
        assert!(drain_rx(&mut rx_a).is_empty());
        mgr.close();
    }

    #[cfg(unix)]
    #[test]
    fn serve_watch_two_tab_leaf_isolation_and_parent_teardown() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let assets = tmp.path().join("assets");
        fs::create_dir_all(ws.join("dir")).unwrap();
        fs::create_dir_all(ws.join("other")).unwrap();
        make_spa(&assets);
        fs::write(ws.join("dir/a.jsonl"), "a1").unwrap();
        fs::write(ws.join("dir/b.jsonl"), "b1").unwrap();
        fs::write(ws.join("dir/c.jsonl"), "c1").unwrap();

        let ws_fs = Arc::new(ServeWorkspaceFs::open(&ws, &assets, None, false).unwrap());
        let mgr = ServeWatchManager::new(ws_fs);

        let (mut rx_a, _ga) = mgr.attach_stream("tab-a");
        let (mut rx_b, _gb) = mgr.attach_stream("tab-b");
        let (mut rx_c, _gc) = mgr.attach_stream("tab-c");
        let _ = (
            drain_rx(&mut rx_a),
            drain_rx(&mut rx_b),
            drain_rx(&mut rx_c),
        );

        mgr.set_watch("tab-a", "dir/a.jsonl").unwrap();
        mgr.set_watch("tab-b", "dir/b.jsonl").unwrap();
        mgr.set_watch("tab-c", "dir/c.jsonl").unwrap();

        // 1. Symlink leaf on a.jsonl -> LeafDenied clears ONLY tab-a, zero SSE events; tab-b continues
        fs::remove_file(ws.join("dir/a.jsonl")).unwrap();
        symlink("b.jsonl", ws.join("dir/a.jsonl")).unwrap();
        mgr.poll_once(None);
        assert!(drain_rx(&mut rx_a).is_empty());

        fs::write(ws.join("dir/b.jsonl"), "b2").unwrap();
        mgr.poll_once(None);
        assert_eq!(drain_rx(&mut rx_b).len(), 1);
        assert!(drain_rx(&mut rx_a).is_empty());

        // 2. Leaf EACCES on c.jsonl under still-valid parent -> LeafDenied clears ONLY tab-c; tab-b continues
        if unsafe { libc::geteuid() } != 0 {
            fs::set_permissions(ws.join("dir/c.jsonl"), fs::Permissions::from_mode(0o000)).unwrap();
            mgr.poll_once(None);
            assert!(drain_rx(&mut rx_c).is_empty());
            fs::write(ws.join("dir/b.jsonl"), "b3").unwrap();
            mgr.poll_once(None);
            assert_eq!(drain_rx(&mut rx_b).len(), 1);
            fs::set_permissions(ws.join("dir/c.jsonl"), fs::Permissions::from_mode(0o644)).unwrap();
        }

        // 3. Parent replacement -> ParentDenied tears down entire parent group with ZERO SSE events
        fs::write(ws.join("other/b.jsonl"), "evil-b").unwrap();
        fs::rename(ws.join("dir"), ws.join("dir-old")).unwrap();
        fs::rename(ws.join("other"), ws.join("dir")).unwrap();
        mgr.poll_once(None);
        assert!(drain_rx(&mut rx_b).is_empty());
        // Even if dir/b.jsonl changes afterwards, tab-b was torn down
        fs::write(ws.join("dir/b.jsonl"), "evil-b-2").unwrap();
        mgr.poll_once(None);
        assert!(drain_rx(&mut rx_b).is_empty());

        mgr.close();
    }
}
