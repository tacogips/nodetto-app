use crate::engine::{self, CommandResult, Input};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use rmcp::{model::*, service::RequestContext, ErrorData, RoleServer, ServerHandler, ServiceExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{borrow::Cow, collections::HashMap, io, path::Path, sync::Arc};

use engine::MCP_INLINE_MAX_BYTES;

const SKILLS_EXTENSION_ID: &str = "io.modelcontextprotocol/skills";

/// The capture tokens of a tool call and its `--cwd` folder, when the call
/// is a capture. The global options are the ones the engine itself accepts
/// before a command: a leading `--cwd <dir>` and `--quiet` before `--`.
fn capture_call(args: &[String]) -> Option<(Option<&Path>, Vec<&str>)> {
    let (directory, rest) = match args {
        [flag, directory, rest @ ..] if flag == "--cwd" => (Some(Path::new(directory)), rest),
        rest => (None, rest),
    };
    let mut tokens = rest
        .iter()
        .map(String::as_str)
        .take_while(|arg| *arg != "--")
        .filter(|arg| *arg != "--quiet");
    (tokens.next()? == "capture").then(|| (directory, tokens.collect()))
}

fn wants_inline_image(args: &[String]) -> bool {
    capture_call(args).is_some_and(|(_, tokens)| tokens.contains(&"--inline"))
}

fn captured_image(stdout: &str) -> Option<(Cow<'_, str>, &'static str)> {
    let path = if let Some(path) = stdout.lines().next()?.strip_prefix("path: ") {
        Cow::Borrowed(path)
    } else {
        let report: serde_json::Value = serde_json::from_str(stdout).ok()?;
        Cow::Owned(report.get("path")?.as_str()?.to_owned())
    };
    let (_, extension) = path.rsplit_once('.')?;
    let mime_type = if extension.eq_ignore_ascii_case("png") {
        "image/png"
    } else if extension.eq_ignore_ascii_case("jpg") || extension.eq_ignore_ascii_case("jpeg") {
        "image/jpeg"
    } else {
        return None;
    };
    Some((path, mime_type))
}

/// A text path can be truncated by an embedded newline. Check it against
/// the explicit output or the private default directory before opening it.
fn capture_path_matches(path: &Path, args: &[String]) -> io::Result<bool> {
    let Some((directory, tokens)) = capture_call(args) else {
        return Ok(false);
    };
    let mut tokens = tokens.into_iter();
    while let Some(arg) = tokens.next() {
        let explicit = if arg == "--output" {
            tokens.next()
        } else {
            arg.strip_prefix("--output=")
        };
        if let Some(output) = explicit {
            let output = directory.map_or_else(|| output.into(), |folder| folder.join(output));
            return Ok(path == std::path::absolute(output)?);
        }
    }
    let directory = std::path::absolute(crate::files::capture_dir()?)?;
    Ok(path.parent() == Some(directory.as_path()))
}

fn capture_content(
    args: &[String],
    output: &CommandResult,
    written: Option<&engine::CaptureWrite>,
) -> Option<ContentBlock> {
    let written = written?;
    if !matches!(output.exit_code, 0 | 1) || !wants_inline_image(args) {
        return None;
    }
    let (path, mime_type) = captured_image(&output.stdout)?;
    let path = Path::new(path.as_ref());
    let block = capture_path_matches(path, args).and_then(|matches| {
        if !matches || path != written.path {
            return Err(io::Error::other(
                "could not read the written path from capture output. Try --json.",
            ));
        }
        Ok(if let Some(bytes) = &written.bytes {
            ContentBlock::image(STANDARD.encode(bytes), mime_type)
        } else {
            ContentBlock::text(format!("Image not inlined: {} bytes exceed {}. Open the path instead, or capture with a smaller --size or --format jpg.", written.len, MCP_INLINE_MAX_BYTES))
        })
    });
    Some(block.unwrap_or_else(|error| ContentBlock::text(format!("Image not inlined: {error}"))))
}

struct SkillsCatalog {
    skills: Vec<Value>,
    by_uri: HashMap<String, Value>,
    by_name: HashMap<String, Value>,
    resources: Vec<Resource>,
    contents: HashMap<String, (String, String)>,
}

impl SkillsCatalog {
    fn from_value(payload: Value) -> Result<Self, String> {
        let skills = payload
            .get("skills")
            .and_then(Value::as_array)
            .ok_or("Missing skills array in MCP skills catalog")?
            .clone();
        let mut by_uri = HashMap::new();
        let mut by_name = HashMap::new();
        for skill in &skills {
            if let Some(uri) = skill.get("uri").and_then(Value::as_str) {
                by_uri.insert(uri.to_owned(), skill.clone());
            }
            if let Some(name) = skill.get("name").and_then(Value::as_str) {
                by_name.insert(name.to_owned(), skill.clone());
            }
        }
        let mut resources = Vec::new();
        for item in payload
            .get("resources")
            .and_then(Value::as_array)
            .ok_or("Missing resources array in MCP skills catalog")?
        {
            let uri = item
                .get("uri")
                .and_then(Value::as_str)
                .ok_or("Missing resource uri")?;
            let name = item
                .get("name")
                .and_then(Value::as_str)
                .ok_or("Missing resource name")?;
            let mut raw = Resource::new(uri, name);
            if let Some(description) = item.get("description").and_then(Value::as_str) {
                raw.description = Some(description.to_owned());
            }
            if let Some(mime_type) = item.get("mimeType").and_then(Value::as_str) {
                raw.mime_type = Some(mime_type.to_owned());
            }
            resources.push(raw);
        }
        let mut contents = HashMap::new();
        for (uri, entry) in payload
            .get("contents")
            .and_then(Value::as_object)
            .ok_or("Missing contents map in MCP skills catalog")?
        {
            let mime_type = entry
                .get("mimeType")
                .and_then(Value::as_str)
                .unwrap_or("text/markdown")
                .to_owned();
            let text = entry
                .get("text")
                .and_then(Value::as_str)
                .ok_or("Missing resource text")?
                .to_owned();
            contents.insert(uri.clone(), (mime_type, text));
        }
        Ok(Self {
            skills,
            by_uri,
            by_name,
            resources,
            contents,
        })
    }

    fn get_skill(&self, uri: &str) -> Option<&Value> {
        if let Some(entry) = self.by_uri.get(uri) {
            return Some(entry);
        }
        if let Some(rest) = uri.strip_prefix("skill://") {
            let trimmed = rest.trim_end_matches('/');
            if !trimmed.contains('/') && !trimmed.contains("..") {
                return self.by_name.get(trimmed);
            }
        }
        None
    }
}

#[derive(Clone)]
struct Server {
    tools: Vec<Tool>,
    skills: Arc<SkillsCatalog>,
    gate: Arc<tokio::sync::Mutex<()>>,
}
#[derive(Deserialize)]
struct Arguments {
    args: Vec<String>,
    stdin: Option<String>,
}
fn tool(name: String, description: String) -> Tool {
    serde_json::from_value(json!({
        "name": name, "description": description,
        "inputSchema": { "type": "object", "required": ["args"], "properties": {
            "args": { "type": "array", "items": { "type": "string" }, "description": "CLI argument tokens. Omit the executable and, for a command-specific tool, the command name. All CLI options are supported." },
            "stdin": { "type": "string", "description": "Explicit input text for edit --ops -. Never reads the MCP protocol stream." }
        } },
        "outputSchema": { "type": "object", "required": ["exitCode", "stdout", "stderr"], "properties": { "exitCode": { "type": "integer" }, "stdout": { "type": "string" }, "stderr": { "type": "string" } } }
    })).expect("static tool schema is valid")
}
fn result(value: CommandResult) -> CallToolResult {
    let failed = value.exit_code != 0;
    let value = serde_json::to_value(value).expect("command results serialize");
    if failed {
        CallToolResult::structured_error(value)
    } else {
        CallToolResult::structured(value)
    }
}
impl ServerHandler for Server {
    fn get_info(&self) -> ServerConfig {
        let mut extensions = ExtensionCapabilities::new();
        let mut skills_settings = serde_json::Map::new();
        skills_settings.insert("directoryRead".into(), Value::Bool(false));
        extensions.insert(SKILLS_EXTENSION_ID.into(), skills_settings);
        let capabilities = ServerCapabilities::builder()
            .enable_tools()
            .enable_resources()
            .enable_extensions_with(extensions)
            .build();
        let mut config = ServerConfig::new(capabilities)
            .with_instructions("Nodetto native CLI. All local file commands and options are available. Use nodetto_help with args [] for usage, or discover built-in Agent Skills via Skills over MCP (skills/list, skills/get, and skill:// resources). Relative paths use the server working directory. Export binaries with --output. Tool results preserve exitCode, stdout and stderr; nonzero exit codes set isError. To look at a page, call nodetto_capture: it writes a PNG or JPG and returns its path; add --inline to also receive the image in the result.");
        config.server_info.name = "nodetto-cli".into();
        config.server_info.version = env!("CARGO_PKG_VERSION").into();
        config
    }
    fn get_tool(&self, name: &str) -> Option<Tool> {
        self.tools.iter().find(|tool| tool.name == name).cloned()
    }
    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult {
            tools: self.tools.clone(),
            ..Default::default()
        })
    }
    async fn list_resources(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListResourcesResult, ErrorData> {
        Ok(ListResourcesResult {
            resources: self.skills.resources.clone(),
            ..Default::default()
        })
    }
    async fn read_resource(
        &self,
        request: ReadResourceRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<ReadResourceResponse, ErrorData> {
        let Some((mime_type, text)) = self.skills.contents.get(&request.uri) else {
            return Err(ErrorData::resource_not_found(
                format!("Unknown skill resource: {}", request.uri),
                None,
            ));
        };
        Ok(
            ReadResourceResult::new(vec![ResourceContents::TextResourceContents {
                uri: request.uri,
                mime_type: Some(mime_type.clone()),
                text: text.clone(),
                meta: None,
            }])
            .into(),
        )
    }
    async fn on_custom_request(
        &self,
        request: CustomRequest,
        _context: RequestContext<RoleServer>,
    ) -> Result<CustomResult, ErrorData> {
        match request.method.as_str() {
            "skills/list" => Ok(CustomResult::new(json!({
                "skills": self.skills.skills,
                "resultType": "complete"
            }))),
            "skills/get" => {
                let uri = request
                    .params
                    .as_ref()
                    .and_then(|params| params.get("uri"))
                    .and_then(Value::as_str)
                    .ok_or_else(|| {
                        ErrorData::invalid_params("Missing required parameter: uri", None)
                    })?;
                let skill = self.skills.get_skill(uri).ok_or_else(|| {
                    ErrorData::invalid_params(format!("Unknown skill URI: {uri}"), None)
                })?;
                Ok(CustomResult::new(skill.clone()))
            }
            _ => Err(ErrorData::new(
                ErrorCode::METHOD_NOT_FOUND,
                format!("Method not found: {}", request.method),
                None,
            )),
        }
    }
    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        if self.get_tool(&request.name).is_none() {
            return Ok(result(CommandResult::error(format!(
                "Unknown tool: {}",
                request.name
            )))
            .into());
        }
        let Arguments { mut args, stdin } = match serde_json::from_value(serde_json::Value::Object(
            request.arguments.unwrap_or_default(),
        )) {
            Ok(input) => input,
            Err(error) => return Ok(result(CommandResult::error(error)).into()),
        };
        if request.name != "nodetto_cli" {
            args.insert(0, request.name.trim_start_matches("nodetto_").into());
        }
        if args.first().is_some_and(|arg| arg == "mcp")
            && !args.iter().any(|arg| arg == "--help" || arg == "-h")
        {
            return Ok(result(CommandResult::error(
                "The MCP server is already running. Use a document command or help mcp.",
            ))
            .into());
        }
        let _guard = self.gate.lock().await;
        if let Some(output) = crate::access::command(&args) {
            return Ok(result(output).into());
        }
        let response = tokio::task::spawn_blocking(move || {
            // Keep the actual argument tokens available for the capture readback.
            let (output, written) = if wants_inline_image(&args) {
                engine::run_inline(args.clone(), Input::Mcp(stdin))
            } else {
                (engine::run(args.clone(), Input::Mcp(stdin)), None)
            };
            let image = capture_content(&args, &output, written.as_ref());
            let mut response = result(output);
            response.content.extend(image);
            response
        })
        .await
        .unwrap_or_else(|error| result(CommandResult::error(error)));
        Ok(response.into())
    }
}

pub async fn serve() -> Result<(), Box<dyn std::error::Error>> {
    let (help, skills_payload) = engine::mcp_metadata()?;
    let mut tools = vec![
        tool(
            "nodetto_cli".into(),
            format!(
                "Run any CLI command, including help and --version.\n{}",
                help["overview"].as_str().unwrap_or_default()
            ),
        ),
        tool(
            "nodetto_help".into(),
            "Get usage. Pass args [] for the overview or [\"edit\"] for command help.".into(),
        ),
    ];
    for (name, description) in help["commands"].as_object().ok_or("Missing command help")? {
        if name != "mcp" {
            tools.push(tool(
                format!("nodetto_{name}"),
                description.as_str().unwrap_or_default().into(),
            ));
        }
    }
    let skills = Arc::new(SkillsCatalog::from_value(skills_payload)?);
    let server = Server {
        tools,
        skills,
        gate: Arc::new(tokio::sync::Mutex::new(())),
    };
    server
        .serve(rmcp::transport::stdio())
        .await?
        .waiting()
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tokens(args: &[&str]) -> Vec<String> {
        args.iter().map(|arg| (*arg).to_owned()).collect()
    }

    #[test]
    fn inline_flag_is_specific_to_capture_options() {
        for args in [
            &["capture", "drawing.jsonl", "--inline"][..],
            &["capture", "--inline", "--json", "drawing.jsonl"],
            &["--quiet", "capture", "drawing.jsonl", "--inline"],
            &["--cwd", "project", "capture", "drawing.jsonl", "--inline"],
            &["--cwd", "project", "--quiet", "capture", "--inline"],
        ] {
            assert!(wants_inline_image(&tokens(args)));
        }
        for args in [
            &[][..],
            &["export", "--inline"],
            &["capture", "drawing.jsonl"],
            &["capture", "--inline=true"],
            &["capture", "--", "--inline"],
            &["--cwd", "capture", "--inline"],
            &["--quiet", "export", "--inline"],
        ] {
            assert!(!wants_inline_image(&tokens(args)));
        }
    }

    #[test]
    fn explicit_output_is_matched_inside_the_cwd_folder() {
        let folder = std::path::absolute("project").unwrap();
        let call = tokens(&[
            "--cwd", "project", "--quiet", "capture", "--output", "a.png",
        ]);
        assert!(capture_path_matches(&folder.join("a.png"), &call).unwrap());
        assert!(!capture_path_matches(&folder.join("b.png"), &call).unwrap());
        let plain = tokens(&["capture", "--output=a.png"]);
        assert!(capture_path_matches(&std::path::absolute("a.png").unwrap(), &plain).unwrap());
        assert!(!capture_path_matches(&folder.join("a.png"), &plain).unwrap());
    }

    #[test]
    fn capture_reports_identify_png_and_jpeg_in_text_and_json() {
        for (stdout, path, mime_type) in [
            (
                "path: /mock/plan view.png\nformat: png\n",
                "/mock/plan view.png",
                "image/png",
            ),
            (
                "{\"path\":\"/mock/front.jpg\"}\n",
                "/mock/front.jpg",
                "image/jpeg",
            ),
            ("path: /mock/side.JPEG\r\n", "/mock/side.JPEG", "image/jpeg"),
            (
                "{\"path\":\"/mock/side\\nview.png\"}",
                "/mock/side\nview.png",
                "image/png",
            ),
        ] {
            assert_eq!(
                captured_image(stdout),
                Some((Cow::Borrowed(path), mime_type))
            );
        }
        for stdout in [
            "",
            "size: 80x60\npath: /mock/plan.png\n",
            "path: /mock/plan.svg",
            "{}",
            "{\"path\":17}",
            "[\"/mock/plan.png\"]",
        ] {
            assert!(captured_image(stdout).is_none());
        }
    }

    #[test]
    fn inline_capture_preserves_exit_one_and_checks_file_size_and_path() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("test capture.jpg");
        let path = path.to_str().unwrap();
        let args = tokens(&["capture", "drawing.jsonl", "--inline", "--output", path]);
        let mut output = CommandResult {
            exit_code: 1,
            stdout: format!("path: {path}\n"),
            stderr: String::new(),
        };
        let image = vec![91; MCP_INLINE_MAX_BYTES];
        let written = engine::CaptureWrite {
            path: path.into(),
            len: image.len() as u64,
            bytes: Some(image.clone()),
        };
        fs::write(path, &image).unwrap();
        let block =
            serde_json::to_value(capture_content(&args, &output, Some(&written)).unwrap()).unwrap();
        assert_eq!(block["type"], "image");
        assert_eq!(block["mimeType"], "image/jpeg");
        assert_eq!(
            STANDARD.decode(block["data"].as_str().unwrap()).unwrap(),
            image
        );

        let written = engine::CaptureWrite {
            path: path.into(),
            len: MCP_INLINE_MAX_BYTES as u64 + 1,
            bytes: None,
        };
        let block =
            serde_json::to_value(capture_content(&args, &output, Some(&written)).unwrap()).unwrap();
        assert_eq!(block["type"], "text");
        assert!(block["text"]
            .as_str()
            .unwrap()
            .contains("1048577 bytes exceed 1048576"));

        let different_path = format!("{path}\nother.jpg");
        let args = tokens(&[
            "capture",
            "drawing.jsonl",
            "--inline",
            "--output",
            &different_path,
        ]);
        let block =
            serde_json::to_value(capture_content(&args, &output, Some(&written)).unwrap()).unwrap();
        assert!(block["text"].as_str().unwrap().contains("Try --json"));
        output.exit_code = 2;
        assert!(capture_content(&args, &output, Some(&written)).is_none());
    }
    #[test]
    fn inline_capture_attaches_each_calls_own_write() {
        let folder = tempfile::tempdir().unwrap();
        let mut a = engine::inline_context(Input::Mcp(None), Some(folder.path().into())).unwrap();
        let mut b = engine::inline_context(Input::Mcp(None), Some(folder.path().into())).unwrap();
        a.eval(boa_engine::Source::from_bytes("native.writeCapture(native.path('shared.png'), Uint8Array.from({ length: 4096 }, (_, i) => i & 255), true)")).unwrap();
        b.eval(boa_engine::Source::from_bytes("native.writeCapture(native.path('shared.png'), Uint8Array.from({ length: 4096 }, (_, i) => 255 - (i & 255)), true)")).unwrap();
        let first = engine::take_capture_write(&a).unwrap();
        let second = engine::take_capture_write(&b).unwrap();
        let path = folder.path().join("shared.png");
        let args = tokens(&[
            "capture",
            "doc.jsonl",
            "--inline",
            "--output",
            path.to_str().unwrap(),
        ]);
        let output = CommandResult {
            exit_code: 0,
            stdout: format!("path: {}\n", path.display()),
            stderr: String::new(),
        };
        let expected_a: Vec<u8> = (0..4096).map(|i| (i & 255) as u8).collect();
        let expected_b: Vec<u8> = expected_a.iter().map(|n| 255 - n).collect();
        assert_eq!(fs::read(path).unwrap(), expected_b);
        for (record, expected) in [(&first, expected_a), (&second, expected_b)] {
            let block =
                serde_json::to_value(capture_content(&args, &output, Some(record)).unwrap())
                    .unwrap();
            assert_eq!(
                STANDARD.decode(block["data"].as_str().unwrap()).unwrap(),
                expected
            );
        }
    }
}
