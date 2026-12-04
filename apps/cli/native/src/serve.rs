//! Native HTTP/1.1 + SSE server, CLI argument parser, and graceful shutdown for `nodetto-cli serve`.

use std::convert::Infallible;
use std::fmt;
use std::fs;
use std::io::{self, Write as _};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use bytes::Bytes;
use http::{header, HeaderValue, Method, Request, Response, StatusCode};
use http_body_util::{BodyExt, Full};
use hyper::body::{Body, Frame, Incoming};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper_util::rt::TokioIo;
use percent_encoding::{percent_decode_str, utf8_percent_encode, NON_ALPHANUMERIC};
use rand::RngExt;
use serde::Deserialize;
use serde_json::json;
use tokio::net::TcpListener;
use tokio::sync::mpsc::UnboundedReceiver;
use tokio::sync::Notify;

use crate::serve_fs::{ServeFsError, ServeWorkspaceFs, MAX_ATTACHMENT_BYTES, MAX_DOCUMENT_BYTES};
use crate::serve_policy::{
    authorize_request, token_eq, validate_serve_config, AuthDecision, ConfigError, HttpMethod,
    RequestContext, RouteClass, ServeConfigInput, ServePolicy,
};
use crate::serve_watch::{is_valid_client_id, ServeWatchManager, StreamGuard, DEFAULT_CLIENT_ID};

const MAX_JSON_CONTROL_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone)]
pub struct ServeArgsError {
    pub message: String,
    pub exit_code: i32,
}

impl ServeArgsError {
    fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            exit_code: 2,
        }
    }
}

impl fmt::Display for ServeArgsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for ServeArgsError {}

#[derive(Debug, Clone)]
pub struct ServeArgs {
    pub policy: ServePolicy,
    pub token: Option<String>,
    pub open: bool,
    pub workspace_root: PathBuf,
    pub initial_file: Option<String>,
    pub assets_dir: PathBuf,
}

fn valid_assets_dir(dir: &Path) -> bool {
    let Ok(meta) = fs::metadata(dir) else {
        return false;
    };
    if !meta.is_dir() {
        return false;
    }
    fs::metadata(dir.join("index.html")).is_ok_and(|m| m.is_file())
}

fn config_error_message(err: ConfigError) -> &'static str {
    match err {
        ConfigError::EmptyHost => "Invalid --host value",
        ConfigError::PortOutOfRange => "Port must be between 0 and 65535",
        ConfigError::NonLoopbackRequiresToken => "Non-loopback --host requires an explicit --token",
        ConfigError::InvalidToken => "Invalid --token value",
    }
}

pub fn parse_serve_args(
    argv: &[String],
    env_assets_dir: Option<&str>,
    cwd: &Path,
    exe_path: Option<&Path>,
) -> Result<ServeArgs, ServeArgsError> {
    let mut host = "127.0.0.1".to_owned();
    let mut port: u64 = 4747;
    let mut token: Option<String> = None;
    let mut open = false;
    let mut readonly = false;
    let mut explicit_assets: Option<String> = None;
    let mut positional: Option<String> = None;
    let mut after_double_dash = false;

    let mut i = 0;
    while i < argv.len() {
        let arg = &argv[i];
        if after_double_dash {
            if positional.is_some() {
                return Err(ServeArgsError::new(format!("Unexpected argument: {arg}")));
            }
            positional = Some(arg.clone());
            i += 1;
            continue;
        }
        if arg == "--" {
            after_double_dash = true;
            i += 1;
            continue;
        }
        let eq = arg.find('=');
        let flag = eq.map_or(arg.as_str(), |pos| &arg[..pos]);
        if arg == "--open" {
            open = true;
        } else if arg == "--no-open" {
            open = false;
        } else if arg == "--readonly" {
            readonly = true;
        } else if matches!(flag, "--host" | "--port" | "--assets-dir" | "--token") {
            let value = match eq {
                Some(pos) => &arg[pos + 1..],
                None => {
                    i += 1;
                    let Some(next) = argv.get(i) else {
                        return Err(ServeArgsError::new(format!("Missing value for {flag}")));
                    };
                    if next.starts_with("--") {
                        return Err(ServeArgsError::new(format!("Missing value for {flag}")));
                    }
                    next.as_str()
                }
            };
            match flag {
                "--host" => host = value.to_owned(),
                "--token" => token = Some(value.to_owned()),
                "--assets-dir" => {
                    if value.is_empty() {
                        return Err(ServeArgsError::new("Empty assets directory"));
                    }
                    explicit_assets = Some(value.to_owned());
                }
                "--port" => {
                    if value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
                        return Err(ServeArgsError::new("Invalid port"));
                    }
                    port = value
                        .parse::<u64>()
                        .map_err(|_| ServeArgsError::new("Invalid port"))?;
                }
                _ => unreachable!(),
            }
        } else if arg.starts_with('-') || positional.is_some() {
            return Err(ServeArgsError::new(format!("Unexpected argument: {arg}")));
        } else {
            positional = Some(arg.clone());
        }
        i += 1;
    }

    let policy = validate_serve_config(&ServeConfigInput {
        host,
        port,
        token: token.clone(),
        readonly,
    })
    .map_err(|e| ServeArgsError::new(config_error_message(e)))?;

    let target_path = match positional {
        Some(ref p) => cwd.join(p),
        None => cwd.to_path_buf(),
    };
    let resolved = fs::canonicalize(&target_path)
        .map_err(|_| ServeArgsError::new("Workspace path must be an existing file or directory"))?;
    let meta = fs::metadata(&resolved)
        .map_err(|_| ServeArgsError::new("Workspace path must be an existing file or directory"))?;
    let (workspace_root, initial_file) = if meta.is_dir() {
        (resolved, None)
    } else if meta.is_file() {
        let parent = resolved
            .parent()
            .ok_or_else(|| ServeArgsError::new("Cannot resolve workspace directory"))?
            .to_path_buf();
        let file_name = resolved
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| ServeArgsError::new("Invalid initial file name"))?
            .to_owned();
        (parent, Some(file_name))
    } else {
        return Err(ServeArgsError::new(
            "Workspace path must be an existing file or directory",
        ));
    };

    let explicit =
        explicit_assets.or_else(|| env_assets_dir.filter(|v| !v.is_empty()).map(str::to_owned));

    let found_assets = if let Some(exp) = explicit {
        let candidate = cwd.join(exp);
        if valid_assets_dir(&candidate) {
            Some(candidate)
        } else {
            None
        }
    } else {
        let mut candidates = Vec::new();
        if let Some(exe_dir) = exe_path.and_then(Path::parent) {
            candidates.push(exe_dir.join("../share/nodetto/web"));
            candidates.push(exe_dir.join("../Resources/web"));
            candidates.push(exe_dir.join("web"));
            let mut ancestor = exe_dir.to_path_buf();
            for _ in 0..=5 {
                if ancestor.join("Cargo.toml").is_file() {
                    candidates.push(ancestor.join("apps/desktop/dist"));
                }
                if !ancestor.pop() {
                    break;
                }
            }
        }
        candidates.into_iter().find(|p| valid_assets_dir(p))
    };

    let Some(assets_dir) = found_assets else {
        return Err(ServeArgsError::new(
            "Cannot locate built desktop web assets (index.html). Run \"bun run build\" or pass --assets-dir <dir>.",
        ));
    };
    let canonical_assets = fs::canonicalize(&assets_dir).map_err(|_| {
        ServeArgsError::new(
            "Cannot locate built desktop web assets (index.html). Run \"bun run build\" or pass --assets-dir <dir>.",
        )
    })?;

    Ok(ServeArgs {
        policy,
        token,
        open,
        workspace_root,
        initial_file,
        assets_dir: canonical_assets,
    })
}

pub fn format_host_for_url(host: &str) -> String {
    if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]")
    } else {
        host.to_owned()
    }
}

pub fn build_browser_url(
    display_host: &str,
    bound_port: u64,
    token: &str,
    disclose_in_bootstrap: bool,
) -> String {
    let host = format_host_for_url(display_host);
    if disclose_in_bootstrap {
        format!("http://{host}:{bound_port}/")
    } else {
        let encoded = utf8_percent_encode(token, NON_ALPHANUMERIC).to_string();
        format!("http://{host}:{bound_port}/#token={encoded}")
    }
}

pub fn browser_launch_spec(url: &str) -> (&'static str, Vec<String>) {
    #[cfg(target_os = "macos")]
    {
        ("/usr/bin/open", vec![url.to_owned()])
    }
    #[cfg(windows)]
    {
        (
            "rundll32.exe",
            vec!["url.dll,FileProtocolHandler".to_owned(), url.to_owned()],
        )
    }
    #[cfg(all(not(target_os = "macos"), not(windows)))]
    {
        ("xdg-open", vec![url.to_owned()])
    }
}

fn launch_browser(url: &str) {
    let (cmd, args) = browser_launch_spec(url);
    if let Err(err) = Command::new(cmd)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        eprintln!("nodetto-cli serve: warning: failed to launch browser ({cmd}): {err}");
    }
}

fn generate_random_token() -> String {
    let mut bytes = [0u8; 32];
    rand::rng().fill(&mut bytes);
    let mut out = String::with_capacity(64);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

enum ServeBody {
    Full(Full<Bytes>),
    Stream(SseBody),
}

struct SseBody {
    rx: UnboundedReceiver<String>,
    _guard: StreamGuard,
}

impl Body for ServeBody {
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Self::Data>, Self::Error>>> {
        match self.get_mut() {
            ServeBody::Full(full) => Pin::new(full).poll_frame(cx),
            ServeBody::Stream(sse) => match sse.rx.poll_recv(cx) {
                Poll::Ready(Some(chunk)) => Poll::Ready(Some(Ok(Frame::data(Bytes::from(chunk))))),
                Poll::Ready(None) => Poll::Ready(None),
                Poll::Pending => Poll::Pending,
            },
        }
    }
}

struct ServerState {
    policy: ServePolicy,
    token: String,
    initial_file: Option<String>,
    fs: Arc<ServeWorkspaceFs>,
    watch: Arc<ServeWatchManager>,
}

fn map_method(method: &Method) -> HttpMethod {
    match *method {
        Method::GET => HttpMethod::Get,
        Method::HEAD => HttpMethod::Head,
        Method::POST => HttpMethod::Post,
        Method::PUT => HttpMethod::Put,
        Method::DELETE => HttpMethod::Delete,
        Method::OPTIONS => HttpMethod::Options,
        _ => HttpMethod::Other,
    }
}

fn classify_route(path: &str, method: &Method) -> RouteClass {
    match path {
        "/api/bootstrap" => RouteClass::Bootstrap,
        "/api/files" | "/api/file-bytes" => RouteClass::ApiRead,
        "/api/file" => {
            if *method == Method::PUT {
                RouteClass::ApiMutate
            } else {
                RouteClass::ApiRead
            }
        }
        "/api/autosave-path" => RouteClass::ApiMutate,
        "/api/attachments" => {
            if *method == Method::POST {
                RouteClass::ApiMutate
            } else {
                RouteClass::ApiRead
            }
        }
        "/api/recent" => {
            if *method == Method::POST || *method == Method::DELETE {
                RouteClass::ApiSession
            } else {
                RouteClass::ApiRead
            }
        }
        "/api/watch" => RouteClass::ApiSession,
        "/api/events" => RouteClass::ApiEvents,
        _ if path.starts_with("/api/") => RouteClass::ApiRead,
        _ => RouteClass::PublicStatic,
    }
}

fn strict_percent_decode(raw: &str) -> Result<String, ()> {
    let bytes = raw.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len()
                || !bytes[i + 1].is_ascii_hexdigit()
                || !bytes[i + 2].is_ascii_hexdigit()
            {
                return Err(());
            }
            i += 3;
        } else {
            i += 1;
        }
    }
    percent_decode_str(raw)
        .decode_utf8()
        .map(std::borrow::Cow::into_owned)
        .map_err(|_| ())
}

fn parse_query_param(query: Option<&str>, key: &str) -> Result<Option<String>, ServeFsError> {
    let Some(q) = query else {
        return Ok(None);
    };
    for pair in q.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if k == key {
            let decoded = strict_percent_decode(v).map_err(|()| {
                ServeFsError::bad_request(format!("invalid percent-encoding in query param {key}"))
            })?;
            return Ok(Some(decoded));
        }
    }
    Ok(None)
}

fn header_str<'a>(req: &'a Request<Incoming>, name: &str) -> Option<&'a str> {
    req.headers().get(name).and_then(|v| v.to_str().ok())
}

fn with_security_headers(
    mut resp: Response<ServeBody>,
    cache_control: &'static str,
) -> Response<ServeBody> {
    let headers = resp.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(cache_control),
    );
    resp
}

fn json_response(status: StatusCode, value: serde_json::Value) -> Response<ServeBody> {
    let body = serde_json::to_vec(&value).unwrap_or_else(|_| b"{}".to_vec());
    let resp = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .body(ServeBody::Full(Full::new(Bytes::from(body))))
        .unwrap();
    with_security_headers(resp, "no-store")
}

fn error_response(status: StatusCode, message: &str) -> Response<ServeBody> {
    json_response(status, json!({ "error": message }))
}

fn fs_error_response(err: ServeFsError) -> Response<ServeBody> {
    let status = StatusCode::from_u16(err.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    error_response(status, &err.message)
}

fn bytes_response(
    status: StatusCode,
    content_type: &'static str,
    bytes: Vec<u8>,
    cache_control: &'static str,
    head_only: bool,
) -> Response<ServeBody> {
    let len = bytes.len();
    let body = if head_only {
        ServeBody::Full(Full::new(Bytes::new()))
    } else {
        ServeBody::Full(Full::new(Bytes::from(bytes)))
    };
    let resp = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, len.to_string())
        .body(body)
        .unwrap();
    with_security_headers(resp, cache_control)
}

async fn read_body_limited(mut body: Incoming, max_bytes: usize) -> Result<Vec<u8>, ServeFsError> {
    let mut out = Vec::new();
    while let Some(frame_res) = body.frame().await {
        let frame = frame_res.map_err(|e| ServeFsError::bad_request(format!("body error: {e}")))?;
        if let Ok(data) = frame.into_data() {
            if out.len().saturating_add(data.len()) > max_bytes {
                return Err(ServeFsError::payload_too_large("request payload too large"));
            }
            out.extend_from_slice(&data);
        }
    }
    Ok(out)
}

fn extract_client_id(req: &Request<Incoming>, allow_query: bool) -> Result<String, ServeFsError> {
    if let Some(h) = header_str(req, "x-nodetto-client") {
        if !is_valid_client_id(h) {
            return Err(ServeFsError::bad_request("invalid X-Nodetto-Client header"));
        }
        return Ok(h.to_owned());
    }
    if allow_query {
        if let Some(q) = parse_query_param(req.uri().query(), "client")? {
            if !is_valid_client_id(&q) {
                return Err(ServeFsError::bad_request("invalid client query parameter"));
            }
            return Ok(q);
        }
    }
    Ok(DEFAULT_CLIENT_ID.to_owned())
}

#[derive(Deserialize)]
struct PathPayload {
    path: String,
}

#[derive(Deserialize)]
struct AutosavePayload {
    #[serde(default)]
    name: Option<String>,
}

async fn handle_request(
    state: Arc<ServerState>,
    req: Request<Incoming>,
) -> Result<Response<ServeBody>, Infallible> {
    let path = req.uri().path().to_owned();
    let query = req.uri().query().map(str::to_owned);
    let method = req.method().clone();
    let route = classify_route(&path, &method);

    let query_token = if route == RouteClass::ApiEvents {
        match parse_query_param(query.as_deref(), "token") {
            Ok(v) => v,
            Err(e) => return Ok(fs_error_response(e)),
        }
    } else {
        None
    };

    let header_token = header_str(&req, "x-nodetto-token").map(str::to_owned);
    let ctx = RequestContext {
        method: map_method(&method),
        route,
        host_header: header_str(&req, "host").map(str::to_owned),
        origin_header: header_str(&req, "origin").map(str::to_owned),
        header_token: header_token.clone(),
        query_token,
    };

    match authorize_request(&state.policy, &state.token, &ctx) {
        AuthDecision::Allow => {}
        AuthDecision::DenyHost => {
            return Ok(error_response(StatusCode::FORBIDDEN, "Forbidden host"));
        }
        AuthDecision::DenyOrigin => {
            return Ok(error_response(StatusCode::FORBIDDEN, "Forbidden origin"));
        }
        AuthDecision::DenyMethod => {
            return Ok(error_response(
                StatusCode::METHOD_NOT_ALLOWED,
                "Method not allowed",
            ));
        }
        AuthDecision::DenyReadonly => {
            return Ok(error_response(
                StatusCode::FORBIDDEN,
                "Server is running in read-only mode.",
            ));
        }
        AuthDecision::DenyToken => {
            return Ok(error_response(
                StatusCode::FORBIDDEN,
                "Invalid or missing session token",
            ));
        }
    }

    let response = match (method.clone(), path.as_str()) {
        (Method::GET, "/api/bootstrap") => {
            let valid_presented = header_token
                .as_deref()
                .is_some_and(|t| token_eq(t, &state.token));
            let disclose = state.policy.disclose_token_in_bootstrap || valid_presented;
            let token_value = if disclose {
                Some(state.token.as_str())
            } else {
                None
            };
            json_response(
                StatusCode::OK,
                json!({
                    "mode": "serve",
                    "protocolVersion": 1,
                    "readonly": state.policy.readonly,
                    "workspaceName": state.fs.workspace_name(),
                    "initialFile": state.initial_file,
                    "token": token_value,
                    "tokenRequired": !disclose,
                }),
            )
        }
        (Method::GET, "/api/files") => {
            let dir = match parse_query_param(query.as_deref(), "dir") {
                Ok(v) => v.unwrap_or_default(),
                Err(e) => return Ok(fs_error_response(e)),
            };
            match state.fs.list_directory(&dir) {
                Ok(entries) => {
                    json_response(StatusCode::OK, json!({ "dir": dir, "entries": entries }))
                }
                Err(e) => fs_error_response(e),
            }
        }
        (Method::GET, "/api/file") => {
            let rel = match parse_query_param(query.as_deref(), "path") {
                Ok(Some(v)) => v,
                Ok(None) => return Ok(error_response(StatusCode::BAD_REQUEST, "missing path")),
                Err(e) => return Ok(fs_error_response(e)),
            };
            match state.fs.read_document_text(&rel) {
                Ok(text) => bytes_response(
                    StatusCode::OK,
                    "text/plain; charset=utf-8",
                    text.into_bytes(),
                    "no-store",
                    false,
                ),
                Err(e) => fs_error_response(e),
            }
        }
        (Method::GET, "/api/file-bytes") => {
            let rel = match parse_query_param(query.as_deref(), "path") {
                Ok(Some(v)) => v,
                Ok(None) => return Ok(error_response(StatusCode::BAD_REQUEST, "missing path")),
                Err(e) => return Ok(fs_error_response(e)),
            };
            match state.fs.read_document_bytes(&rel) {
                Ok(bytes) => bytes_response(
                    StatusCode::OK,
                    "application/octet-stream",
                    bytes,
                    "no-store",
                    false,
                ),
                Err(e) => fs_error_response(e),
            }
        }
        (Method::PUT, "/api/file") => {
            let rel = match parse_query_param(query.as_deref(), "path") {
                Ok(Some(v)) => v,
                Ok(None) => return Ok(error_response(StatusCode::BAD_REQUEST, "missing path")),
                Err(e) => return Ok(fs_error_response(e)),
            };
            let client_id = match extract_client_id(&req, false) {
                Ok(c) => c,
                Err(e) => return Ok(fs_error_response(e)),
            };
            let create_only = header_str(&req, "if-none-match").is_some_and(|v| v.trim() == "*");
            let body_bytes = match read_body_limited(req.into_body(), MAX_DOCUMENT_BYTES).await {
                Ok(b) => b,
                Err(e) => return Ok(fs_error_response(e)),
            };
            let text = match String::from_utf8(body_bytes) {
                Ok(s) => s,
                Err(_) => {
                    return Ok(error_response(
                        StatusCode::BAD_REQUEST,
                        "document body must be valid UTF-8",
                    ));
                }
            };
            match state.fs.write_document(&rel, &text, create_only) {
                Ok(()) => {
                    state
                        .watch
                        .record_self_write_bytes(&client_id, &rel, text.as_bytes());
                    json_response(StatusCode::OK, json!({ "ok": true, "path": rel }))
                }
                Err(e) => fs_error_response(e),
            }
        }
        (Method::POST, "/api/autosave-path") => {
            let body_bytes = match read_body_limited(req.into_body(), MAX_JSON_CONTROL_BYTES).await
            {
                Ok(b) => b,
                Err(e) => return Ok(fs_error_response(e)),
            };
            let payload: AutosavePayload = if body_bytes.is_empty() {
                AutosavePayload { name: None }
            } else {
                match serde_json::from_slice(&body_bytes) {
                    Ok(p) => p,
                    Err(_) => return Ok(error_response(StatusCode::BAD_REQUEST, "invalid JSON")),
                }
            };
            match state.fs.allocate_autosave_path(payload.name.as_deref()) {
                Ok(path) => json_response(StatusCode::OK, json!({ "path": path })),
                Err(e) => fs_error_response(e),
            }
        }
        (_, "/api/autosave-path") => {
            error_response(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed")
        }
        (Method::GET, "/api/attachments") => {
            let doc_path = match parse_query_param(query.as_deref(), "documentPath") {
                Ok(Some(v)) => v,
                Ok(None) => {
                    return Ok(error_response(
                        StatusCode::BAD_REQUEST,
                        "missing documentPath",
                    ));
                }
                Err(e) => return Ok(fs_error_response(e)),
            };
            let relative = match parse_query_param(query.as_deref(), "relative") {
                Ok(Some(v)) => v,
                Ok(None) => return Ok(error_response(StatusCode::BAD_REQUEST, "missing relative")),
                Err(e) => return Ok(fs_error_response(e)),
            };
            match state.fs.read_attachment(&doc_path, &relative) {
                Ok(bytes) => bytes_response(
                    StatusCode::OK,
                    "application/octet-stream",
                    bytes,
                    "no-store",
                    false,
                ),
                Err(e) => fs_error_response(e),
            }
        }
        (Method::POST, "/api/attachments") => {
            let doc_path = match parse_query_param(query.as_deref(), "documentPath") {
                Ok(Some(v)) => v,
                Ok(None) => {
                    return Ok(error_response(
                        StatusCode::BAD_REQUEST,
                        "missing documentPath",
                    ));
                }
                Err(e) => return Ok(fs_error_response(e)),
            };
            let extension = match parse_query_param(query.as_deref(), "extension") {
                Ok(Some(v)) => v,
                Ok(None) => {
                    return Ok(error_response(StatusCode::BAD_REQUEST, "missing extension"));
                }
                Err(e) => return Ok(fs_error_response(e)),
            };
            let bytes = match read_body_limited(req.into_body(), MAX_ATTACHMENT_BYTES).await {
                Ok(b) => b,
                Err(e) => return Ok(fs_error_response(e)),
            };
            match state.fs.store_attachment(&doc_path, &extension, &bytes) {
                Ok(rel) => json_response(StatusCode::OK, json!({ "path": rel })),
                Err(e) => fs_error_response(e),
            }
        }
        (Method::GET, "/api/recent") => {
            json_response(StatusCode::OK, json!({ "entries": state.fs.list_recent() }))
        }
        (Method::POST, "/api/recent") => {
            let body_bytes = match read_body_limited(req.into_body(), MAX_JSON_CONTROL_BYTES).await
            {
                Ok(b) => b,
                Err(e) => return Ok(fs_error_response(e)),
            };
            let payload: PathPayload = match serde_json::from_slice(&body_bytes) {
                Ok(p) => p,
                Err(_) => return Ok(error_response(StatusCode::BAD_REQUEST, "invalid JSON")),
            };
            match state.fs.add_recent(&payload.path) {
                Ok(entries) => json_response(StatusCode::OK, json!({ "entries": entries })),
                Err(e) => fs_error_response(e),
            }
        }
        (Method::DELETE, "/api/recent") => {
            let rel = match parse_query_param(query.as_deref(), "path") {
                Ok(Some(v)) => v,
                Ok(None) => return Ok(error_response(StatusCode::BAD_REQUEST, "missing path")),
                Err(e) => return Ok(fs_error_response(e)),
            };
            match state.fs.remove_recent(&rel) {
                Ok(entries) => json_response(StatusCode::OK, json!({ "entries": entries })),
                Err(e) => fs_error_response(e),
            }
        }
        (Method::POST, "/api/watch") => {
            let client_id = match extract_client_id(&req, false) {
                Ok(c) => c,
                Err(e) => return Ok(fs_error_response(e)),
            };
            let body_bytes = match read_body_limited(req.into_body(), MAX_JSON_CONTROL_BYTES).await
            {
                Ok(b) => b,
                Err(e) => return Ok(fs_error_response(e)),
            };
            let payload: PathPayload = match serde_json::from_slice(&body_bytes) {
                Ok(p) => p,
                Err(_) => return Ok(error_response(StatusCode::BAD_REQUEST, "invalid JSON")),
            };
            match state.watch.set_watch(&client_id, &payload.path) {
                Ok(rel) => json_response(StatusCode::OK, json!({ "ok": true, "path": rel })),
                Err(e) => fs_error_response(e),
            }
        }
        (Method::DELETE, "/api/watch") => {
            let client_id = match extract_client_id(&req, false) {
                Ok(c) => c,
                Err(e) => return Ok(fs_error_response(e)),
            };
            state.watch.clear_watch(&client_id);
            json_response(StatusCode::OK, json!({ "ok": true }))
        }
        (Method::GET, "/api/events") => {
            let client_id = match extract_client_id(&req, true) {
                Ok(c) => c,
                Err(e) => return Ok(fs_error_response(e)),
            };
            let (rx, guard) = state.watch.attach_stream(&client_id);
            let resp = Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "text/event-stream; charset=utf-8")
                .header(header::CONNECTION, "keep-alive")
                .body(ServeBody::Stream(SseBody { rx, _guard: guard }))
                .unwrap();
            with_security_headers(resp, "no-store")
        }
        (_, p) if p.starts_with("/api/") => error_response(StatusCode::NOT_FOUND, "Not found"),
        (m, p) if m == Method::GET || m == Method::HEAD => {
            let head_only = m == Method::HEAD;
            let trimmed = p.trim_start_matches('/');
            let decoded_path = match strict_percent_decode(trimmed) {
                Ok(s) => s,
                Err(()) => return Ok(error_response(StatusCode::BAD_REQUEST, "invalid URL path")),
            };
            if decoded_path.is_empty() || decoded_path == "index.html" {
                match state.fs.read_static_asset("index.html") {
                    Ok((bytes, mime)) => {
                        bytes_response(StatusCode::OK, mime, bytes, "no-store", head_only)
                    }
                    Err(e) => fs_error_response(e),
                }
            } else {
                match state.fs.read_static_asset(&decoded_path) {
                    Ok((bytes, mime)) => {
                        bytes_response(StatusCode::OK, mime, bytes, "no-cache", head_only)
                    }
                    Err(e) if e.status == 404 => {
                        let last_seg = decoded_path.rsplit('/').next().unwrap_or("");
                        let is_spa_route =
                            !decoded_path.starts_with("assets/") && !last_seg.contains('.');
                        if is_spa_route {
                            match state.fs.read_static_asset("index.html") {
                                Ok((bytes, mime)) => bytes_response(
                                    StatusCode::OK,
                                    mime,
                                    bytes,
                                    "no-store",
                                    head_only,
                                ),
                                Err(err) => fs_error_response(err),
                            }
                        } else {
                            fs_error_response(e)
                        }
                    }
                    Err(e) => fs_error_response(e),
                }
            }
        }
        _ => error_response(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed"),
    };

    Ok(response)
}

#[cfg(unix)]
mod shutdown {
    use std::io;
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
    use std::sync::atomic::{AtomicI32, Ordering};
    use tokio::io::unix::AsyncFd;

    static SIGNAL_WRITE_FD: AtomicI32 = AtomicI32::new(-1);

    extern "C" fn signal_handler(_sig: libc::c_int) {
        let fd = SIGNAL_WRITE_FD.load(Ordering::Relaxed);
        if fd >= 0 {
            let byte: u8 = 1;
            unsafe {
                let _ = libc::write(fd, (&byte as *const u8).cast(), 1);
            }
        }
    }

    pub struct ShutdownSignal {
        read_fd: AsyncFd<OwnedFd>,
        _write_fd: OwnedFd,
    }

    impl ShutdownSignal {
        pub fn install() -> io::Result<Self> {
            let mut fds = [0 as RawFd; 2];
            if unsafe { libc::pipe(fds.as_mut_ptr()) } < 0 {
                return Err(io::Error::last_os_error());
            }
            for &fd in &fds {
                unsafe {
                    let flags = libc::fcntl(fd, libc::F_GETFL);
                    let _ = libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK);
                    let fdflags = libc::fcntl(fd, libc::F_GETFD);
                    let _ = libc::fcntl(fd, libc::F_SETFD, fdflags | libc::FD_CLOEXEC);
                }
            }
            let read_owned = unsafe { OwnedFd::from_raw_fd(fds[0]) };
            let write_owned = unsafe { OwnedFd::from_raw_fd(fds[1]) };
            SIGNAL_WRITE_FD.store(write_owned.as_raw_fd(), Ordering::SeqCst);

            let mut sa: libc::sigaction = unsafe { std::mem::zeroed() };
            sa.sa_sigaction = signal_handler as *const () as usize;
            sa.sa_flags = libc::SA_RESTART;
            unsafe {
                libc::sigemptyset(&mut sa.sa_mask);
                libc::sigaction(libc::SIGINT, &sa, std::ptr::null_mut());
                libc::sigaction(libc::SIGTERM, &sa, std::ptr::null_mut());
            }

            let async_read = match AsyncFd::new(read_owned) {
                Ok(fd) => fd,
                Err(err) => {
                    SIGNAL_WRITE_FD.store(-1, Ordering::SeqCst);
                    return Err(err);
                }
            };
            Ok(Self {
                read_fd: async_read,
                _write_fd: write_owned,
            })
        }

        pub async fn wait(self) {
            let _ = self.read_fd.readable().await;
            SIGNAL_WRITE_FD.store(-1, Ordering::SeqCst);
        }
    }
}

#[cfg(windows)]
mod shutdown {
    use std::io;
    use std::sync::{Arc, OnceLock};
    use tokio::sync::Notify;
    use windows_sys::Win32::System::Console::SetConsoleCtrlHandler;

    static SHUTDOWN_NOTIFY: OnceLock<Arc<Notify>> = OnceLock::new();

    unsafe extern "system" fn ctrl_handler(_ctrl_type: u32) -> i32 {
        if let Some(n) = SHUTDOWN_NOTIFY.get() {
            n.notify_waiters();
            1
        } else {
            0
        }
    }

    pub struct ShutdownSignal {
        notify: Arc<Notify>,
    }

    impl ShutdownSignal {
        pub fn install() -> io::Result<Self> {
            let notify = SHUTDOWN_NOTIFY
                .get_or_init(|| Arc::new(Notify::new()))
                .clone();
            unsafe {
                if SetConsoleCtrlHandler(Some(ctrl_handler), 1) == 0 {
                    return Err(io::Error::last_os_error());
                }
            }
            Ok(Self { notify })
        }

        pub async fn wait(self) {
            self.notify.notified().await;
        }
    }
}

pub async fn run(args: &[String]) -> Result<(), ServeArgsError> {
    let cwd = std::env::current_dir()
        .map_err(|e| ServeArgsError::new(format!("Cannot determine current directory: {e}")))?;
    let exe = std::env::current_exe().ok();
    let env_assets = std::env::var("NODETTO_SERVE_ASSETS_DIR").ok();
    let mut parsed = parse_serve_args(args, env_assets.as_deref(), &cwd, exe.as_deref())?;

    let token = parsed.token.take().unwrap_or_else(generate_random_token);

    let ws_fs = Arc::new(
        ServeWorkspaceFs::open(
            &parsed.workspace_root,
            &parsed.assets_dir,
            parsed.initial_file.clone(),
            parsed.policy.readonly,
        )
        .map_err(|e| ServeArgsError::new(e.message))?,
    );

    let bind_addr = format!(
        "{}:{}",
        format_host_for_url(&parsed.policy.bind_host),
        parsed.policy.bound_port
    );
    let listener = TcpListener::bind(&bind_addr)
        .await
        .map_err(|e| ServeArgsError::new(format!("Cannot bind {bind_addr}: {e}")))?;
    let local_addr: SocketAddr = listener
        .local_addr()
        .map_err(|e| ServeArgsError::new(format!("Cannot query bound address: {e}")))?;
    parsed.policy.bound_port = u64::from(local_addr.port());

    let signal = shutdown::ShutdownSignal::install()
        .map_err(|e| ServeArgsError::new(format!("Cannot install signal handler: {e}")))?;

    let display_host = format_host_for_url(&parsed.policy.bind_host);
    let base_url = format!("http://{display_host}:{}/", parsed.policy.bound_port);
    let browser_url = build_browser_url(
        &parsed.policy.bind_host,
        parsed.policy.bound_port,
        &token,
        parsed.policy.disclose_token_in_bootstrap,
    );

    {
        let mut stdout = io::stdout().lock();
        let _ = writeln!(stdout, "Nodetto serve listening on {base_url}");
        let _ = writeln!(stdout, "Workspace: {}", ws_fs.workspace_root().display());
        if let Some(ref initial) = parsed.initial_file {
            let _ = writeln!(stdout, "Initial file: {initial}");
        }
        if parsed.policy.readonly {
            let _ = writeln!(stdout, "Mode: readonly");
        }
        if !parsed.policy.disclose_token_in_bootstrap {
            let _ = writeln!(stdout, "Browser URL: {browser_url}");
        }
        let _ = stdout.flush();
    }

    if parsed.open {
        launch_browser(&browser_url);
    }

    ws_fs
        .activate_process_sandbox()
        .map_err(|e| ServeArgsError::new(e.message))?;

    let watch = ServeWatchManager::new(Arc::clone(&ws_fs) as Arc<dyn crate::serve_watch::WatchFs>);
    let state = Arc::new(ServerState {
        policy: parsed.policy,
        token,
        initial_file: parsed.initial_file,
        fs: ws_fs,
        watch: Arc::clone(&watch),
    });

    let shutdown_notify = Arc::new(Notify::new());
    let mut conn_handles = Vec::new();

    tokio::pin! {
        let sig_fut = signal.wait();
    }

    loop {
        tokio::select! {
            _ = &mut sig_fut => {
                break;
            }
            accepted = listener.accept() => {
                let Ok((stream, _peer)) = accepted else {
                    continue;
                };
                let state_c = Arc::clone(&state);
                let notify_c = Arc::clone(&shutdown_notify);
                let handle = tokio::spawn(async move {
                    let io = TokioIo::new(stream);
                    let svc = service_fn(move |req| {
                        let st = Arc::clone(&state_c);
                        async move { handle_request(st, req).await }
                    });
                    let conn = http1::Builder::new().serve_connection(io, svc);
                    tokio::pin!(conn);
                    tokio::select! {
                        _ = conn.as_mut() => {}
                        _ = notify_c.notified() => {
                            conn.as_mut().graceful_shutdown();
                            let _ = tokio::time::timeout(Duration::from_secs(2), conn).await;
                        }
                    }
                });
                conn_handles.push(handle);
                conn_handles.retain(|h| !h.is_finished());
            }
        }
    }

    watch.close();
    shutdown_notify.notify_waiters();
    let _ = tokio::time::timeout(Duration::from_secs(2), async {
        for handle in conn_handles {
            let _ = handle.await;
        }
    })
    .await;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| (*x).to_owned()).collect()
    }

    #[test]
    fn serve_args_defaults_flags_and_errors() {
        let tmp = tempfile::tempdir().unwrap();
        let assets = tmp.path().join("assets");
        fs::create_dir(&assets).unwrap();
        fs::write(assets.join("index.html"), "<html></html>").unwrap();
        fs::write(tmp.path().join("doc.jsonl"), "{}\n").unwrap();
        fs::write(tmp.path().join("-dash.jsonl"), "{}\n").unwrap();
        let assets_str = assets.to_string_lossy().into_owned();

        let def = parse_serve_args(&[], Some(&assets_str), tmp.path(), None).unwrap();
        assert_eq!(def.policy.bind_host, "127.0.0.1");
        assert_eq!(def.policy.bound_port, 4747);
        assert!(def.initial_file.is_none());
        assert!(!def.open);
        assert!(!def.policy.readonly);

        let full = parse_serve_args(
            &s(&[
                "doc.jsonl",
                "--host=0.0.0.0",
                "--port=0",
                "--token=local+demo%20&a=b",
                "--open",
                "--readonly",
                &format!("--assets-dir={assets_str}"),
            ]),
            None,
            tmp.path(),
            None,
        )
        .unwrap();
        assert_eq!(full.initial_file.as_deref(), Some("doc.jsonl"));
        assert_eq!(full.policy.bind_host, "0.0.0.0");
        assert_eq!(full.policy.bound_port, 0);
        assert!(full.policy.readonly);
        assert!(!full.policy.disclose_token_in_bootstrap);
        assert_eq!(full.token.as_deref(), Some("local+demo%20&a=b"));
        assert!(full.open);

        // --open --no-open last wins
        let no_open = parse_serve_args(
            &s(&["--open", "--no-open"]),
            Some(&assets_str),
            tmp.path(),
            None,
        )
        .unwrap();
        assert!(!no_open.open);

        // -- end of options allows leading dash filename
        let dash = parse_serve_args(
            &s(&["--", "-dash.jsonl"]),
            Some(&assets_str),
            tmp.path(),
            None,
        )
        .unwrap();
        assert_eq!(dash.initial_file.as_deref(), Some("-dash.jsonl"));

        // Invalid cases return exit_code 2
        for bad in [
            s(&["missing"]),
            s(&["--host", "0.0.0.0"]),
            s(&["--port", "65536"]),
            s(&["--port", "-1"]),
            s(&["--token"]),
            s(&["--unknown"]),
            s(&["a", "b"]),
            s(&["--assets-dir", "missing"]),
            s(&["--assets-dir="]),
            s(&["--open=true"]),
            s(&["--readonly=true"]),
        ] {
            let err = parse_serve_args(&bad, Some(&assets_str), tmp.path(), None).unwrap_err();
            assert_eq!(err.exit_code, 2, "expected exit 2 for {bad:?}");
        }
        // Invalid NODETTO_SERVE_ASSETS_DIR fails fast (no fallback)
        assert_eq!(
            parse_serve_args(&[], Some("missing"), tmp.path(), None)
                .unwrap_err()
                .exit_code,
            2
        );
    }

    #[test]
    fn serve_url_encoding_and_launcher_spec() {
        let token = "local+demo%20&a=b";
        let url = build_browser_url("::1", 4747, token, false);
        assert!(url.starts_with("http://[::1]:4747/#token="));
        let encoded = url.split("#token=").nth(1).unwrap();
        assert_eq!(percent_decode_str(encoded).decode_utf8().unwrap(), token);
        assert_eq!(
            build_browser_url("127.0.0.1", 4747, token, true),
            "http://127.0.0.1:4747/"
        );

        let (cmd, args) = browser_launch_spec(&url);
        #[cfg(target_os = "macos")]
        {
            assert_eq!(cmd, "/usr/bin/open");
            assert_eq!(args, vec![url]);
        }
        #[cfg(windows)]
        {
            assert_eq!(cmd, "rundll32.exe");
            assert_eq!(args, vec!["url.dll,FileProtocolHandler", &url]);
        }
        #[cfg(all(not(target_os = "macos"), not(windows)))]
        {
            assert_eq!(cmd, "xdg-open");
            assert_eq!(args, vec![url]);
        }
    }

    #[test]
    fn serve_query_param_strict_percent_decode() {
        let q = "token=local%2Bdemo%2520%26a%3Db&client=tab%2B1";
        assert_eq!(
            parse_query_param(Some(q), "token").unwrap().as_deref(),
            Some("local+demo%20&a=b")
        );
        assert_eq!(
            parse_query_param(Some(q), "client").unwrap().as_deref(),
            Some("tab+1")
        );
        // Literal '+' is NOT decoded as space!
        assert_eq!(
            parse_query_param(Some("token=a+b"), "token")
                .unwrap()
                .as_deref(),
            Some("a+b")
        );
        // Malformed %XX escapes return 400
        for bad in ["token=%ZZ", "token=abc%2", "token=abc%", "token=%FF"] {
            let err = parse_query_param(Some(bad), "token").unwrap_err();
            assert_eq!(err.status, 400, "expected 400 for {bad}");
        }
    }

    #[tokio::test]
    async fn serve_http_routes_security_and_sse() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpStream;

        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let assets = tmp.path().join("assets");
        fs::create_dir_all(assets.join("assets")).unwrap();
        fs::create_dir_all(&ws).unwrap();
        fs::write(assets.join("index.html"), "<!doctype html><html>spa</html>").unwrap();
        fs::write(assets.join("assets/app.js"), "console.log(1);").unwrap();
        fs::write(ws.join("init.jsonl"), "{\"v\":1}\n").unwrap();

        let token = "local+demo%20&a=b".to_owned();
        let ws_fs = Arc::new(
            ServeWorkspaceFs::open(&ws, &assets, Some("init.jsonl".into()), false).unwrap(),
        );
        let watch =
            ServeWatchManager::new(Arc::clone(&ws_fs) as Arc<dyn crate::serve_watch::WatchFs>);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = u64::from(listener.local_addr().unwrap().port());
        let policy = ServePolicy {
            bind_host: "127.0.0.1".into(),
            bound_port: port,
            loopback: true,
            wildcard: false,
            readonly: false,
            disclose_token_in_bootstrap: true,
        };
        let state = Arc::new(ServerState {
            policy,
            token: token.clone(),
            initial_file: Some("init.jsonl".into()),
            fs: ws_fs,
            watch: Arc::clone(&watch),
        });

        let server_state = Arc::clone(&state);
        let server_task = tokio::spawn(async move {
            loop {
                let Ok((stream, _)) = listener.accept().await else {
                    break;
                };
                let st = Arc::clone(&server_state);
                tokio::spawn(async move {
                    let io = TokioIo::new(stream);
                    let svc = service_fn(move |req| {
                        let s = Arc::clone(&st);
                        async move { handle_request(s, req).await }
                    });
                    let _ = http1::Builder::new().serve_connection(io, svc).await;
                });
            }
        });

        async fn send_req(port: u64, raw: &str) -> String {
            let mut s = TcpStream::connect(format!("127.0.0.1:{port}"))
                .await
                .unwrap();
            s.write_all(raw.as_bytes()).await.unwrap();
            let mut buf = Vec::new();
            s.read_to_end(&mut buf).await.unwrap();
            String::from_utf8_lossy(&buf).into_owned()
        }

        // 1. Bootstrap returns token + security headers + no CORS
        let resp = send_req(
            port,
            &format!("GET /api/bootstrap HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"),
        )
        .await;
        assert!(resp.starts_with("HTTP/1.1 200 OK"));
        assert!(resp.contains("x-content-type-options: nosniff"));
        assert!(resp.contains("cache-control: no-store"));
        assert!(!resp.to_ascii_lowercase().contains("access-control-allow-"));
        assert!(resp.contains("\"protocolVersion\":1"));
        assert!(resp.contains("\"initialFile\":\"init.jsonl\""));

        // 2. Host DNS rebinding rejected 403
        let bad_host = send_req(
            port,
            &format!("GET /api/bootstrap HTTP/1.1\r\nHost: evil.example:{port}\r\nConnection: close\r\n\r\n"),
        )
        .await;
        assert!(bad_host.starts_with("HTTP/1.1 403 Forbidden"));

        // 3. Cross-origin rejected 403
        let bad_origin = send_req(
            port,
            &format!(
                "GET /api/bootstrap HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://evil.example:{port}\r\nConnection: close\r\n\r\n"
            ),
        )
        .await;
        assert!(bad_origin.starts_with("HTTP/1.1 403 Forbidden"));

        // 4. PUT /api/file with If-None-Match: * collides 409 on init.jsonl
        let collision = send_req(
            port,
            &format!(
                "PUT /api/file?path=init.jsonl HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Nodetto-Token: {token}\r\nIf-None-Match: *\r\nContent-Length: 4\r\nConnection: close\r\n\r\ntest"
            ),
        )
        .await;
        assert!(collision.starts_with("HTTP/1.1 409 Conflict"));

        // 5. SSE /api/events with percent-encoded punctuation token receives event: ready
        let encoded_tok = utf8_percent_encode(&token, NON_ALPHANUMERIC).to_string();
        let mut sse = TcpStream::connect(format!("127.0.0.1:{port}"))
            .await
            .unwrap();
        sse.write_all(
            format!(
                "GET /api/events?token={encoded_tok}&client=tab1 HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n"
            )
            .as_bytes(),
        )
        .await
        .unwrap();
        let mut sse_buf = [0u8; 512];
        let n = tokio::time::timeout(Duration::from_secs(2), sse.read(&mut sse_buf))
            .await
            .unwrap()
            .unwrap();
        let sse_head = String::from_utf8_lossy(&sse_buf[..n]);
        assert!(sse_head.starts_with("HTTP/1.1 200 OK"));
        assert!(sse_head.contains("text/event-stream"));

        watch.close();
        server_task.abort();
    }

    #[tokio::test]
    async fn serve_http_bootstrap_token_required_autosave_method_and_bad_percent() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpStream;

        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let assets = tmp.path().join("assets");
        fs::create_dir_all(assets.join("assets")).unwrap();
        fs::create_dir_all(&ws).unwrap();
        fs::write(assets.join("index.html"), "<!doctype html><html>spa</html>").unwrap();

        let token = "secret-token-123".to_owned();
        let ws_fs = Arc::new(ServeWorkspaceFs::open(&ws, &assets, None, false).unwrap());
        let watch =
            ServeWatchManager::new(Arc::clone(&ws_fs) as Arc<dyn crate::serve_watch::WatchFs>);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = u64::from(listener.local_addr().unwrap().port());
        let policy = ServePolicy {
            bind_host: "0.0.0.0".into(),
            bound_port: port,
            loopback: false,
            wildcard: true,
            readonly: false,
            disclose_token_in_bootstrap: false,
        };
        let state = Arc::new(ServerState {
            policy,
            token: token.clone(),
            initial_file: None,
            fs: ws_fs,
            watch: Arc::clone(&watch),
        });

        let server_state = Arc::clone(&state);
        let server_task = tokio::spawn(async move {
            loop {
                let Ok((stream, _)) = listener.accept().await else {
                    break;
                };
                let st = Arc::clone(&server_state);
                tokio::spawn(async move {
                    let io = TokioIo::new(stream);
                    let svc = service_fn(move |req| {
                        let s = Arc::clone(&st);
                        async move { handle_request(s, req).await }
                    });
                    let _ = http1::Builder::new().serve_connection(io, svc).await;
                });
            }
        });

        async fn send_req(port: u64, raw: &str) -> String {
            let mut s = TcpStream::connect(format!("127.0.0.1:{port}"))
                .await
                .unwrap();
            s.write_all(raw.as_bytes()).await.unwrap();
            let mut buf = Vec::new();
            s.read_to_end(&mut buf).await.unwrap();
            String::from_utf8_lossy(&buf).into_owned()
        }

        // 1. Bootstrap without token -> token: null, tokenRequired: true
        let boot_no_tok = send_req(
            port,
            &format!("GET /api/bootstrap HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"),
        )
        .await;
        assert!(boot_no_tok.starts_with("HTTP/1.1 200 OK"));
        assert!(boot_no_tok.contains("\"token\":null"));
        assert!(boot_no_tok.contains("\"tokenRequired\":true"));

        // 2. Bootstrap with valid token -> token disclosed, tokenRequired: false
        let boot_with_tok = send_req(
            port,
            &format!(
                "GET /api/bootstrap HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Nodetto-Token: {token}\r\nConnection: close\r\n\r\n"
            ),
        )
        .await;
        assert!(boot_with_tok.starts_with("HTTP/1.1 200 OK"));
        assert!(boot_with_tok.contains(&format!("\"token\":\"{token}\"")));
        assert!(boot_with_tok.contains("\"tokenRequired\":false"));

        // 3. /api/autosave-path rejects GET and PUT with 405, accepts POST with 200
        let get_autosave = send_req(
            port,
            &format!(
                "GET /api/autosave-path HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Nodetto-Token: {token}\r\nConnection: close\r\n\r\n"
            ),
        )
        .await;
        assert!(get_autosave.starts_with("HTTP/1.1 405 Method Not Allowed"));

        let put_autosave = send_req(
            port,
            &format!(
                "PUT /api/autosave-path HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Nodetto-Token: {token}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
            ),
        )
        .await;
        assert!(put_autosave.starts_with("HTTP/1.1 405 Method Not Allowed"));

        let post_autosave = send_req(
            port,
            &format!(
                "POST /api/autosave-path HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Nodetto-Token: {token}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
            ),
        )
        .await;
        assert!(post_autosave.starts_with("HTTP/1.1 200 OK"));

        // 4. Malformed %ZZ in query and static path returns 400
        let bad_query = send_req(
            port,
            &format!(
                "GET /api/file?path=%ZZ HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Nodetto-Token: {token}\r\nConnection: close\r\n\r\n"
            ),
        )
        .await;
        assert!(bad_query.starts_with("HTTP/1.1 400 Bad Request"));

        let bad_path = send_req(
            port,
            &format!("GET /assets/%ZZ.js HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"),
        )
        .await;
        assert!(bad_path.starts_with("HTTP/1.1 400 Bad Request"));

        watch.close();
        server_task.abort();
    }
}
