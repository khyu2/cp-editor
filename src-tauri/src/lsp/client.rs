use crate::compiler::new_command;
use crate::error::{AppError, AppResult};
use crate::models::{
    Diagnostic, DiagnosticSeverity, LanguageProfile, LspCompletionItem, LspDiagnosticsEvent,
    LspHoverResult, LspSignatureHelpResult, LspSignatureInfo, LspSignatureParam, LspTextEdit,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio::sync::{oneshot, Mutex as AsyncMutex};
use url::Url;

pub const DEFAULT_CLANG_FORMAT: &str = "\
BasedOnStyle: LLVM
IndentWidth: 4
TabWidth: 4
UseTab: Never
BreakBeforeBraces: Attach
ColumnLimit: 100
AccessModifierOffset: -4
AllowShortFunctionsOnASingleLine: Empty
";

pub type DiagnosticsCallback = Arc<dyn Fn(LspDiagnosticsEvent) + Send + Sync>;
pub type ExitCallback = Arc<dyn Fn() + Send + Sync>;

struct OpenDocState {
    uri: String,
    version: i32,
}

pub struct ClangdClient {
    workspace_dir: PathBuf,
    stdin: AsyncMutex<ChildStdin>,
    child: AsyncMutex<Option<Child>>,
    format_lock: AsyncMutex<()>,
    next_id: AtomicI64,
    alive: Arc<AtomicBool>,
    pending: Arc<Mutex<HashMap<i64, oneshot::Sender<Result<Value, String>>>>>,
    tab_docs: Arc<RwLock<HashMap<String, OpenDocState>>>,
    uri_to_tab: Arc<RwLock<HashMap<String, String>>>,
}

impl ClangdClient {
    pub async fn start(
        clangd_binary: &Path,
        workspace_dir: PathBuf,
        profile: &LanguageProfile,
        on_diagnostics: DiagnosticsCallback,
        on_exit: ExitCallback,
    ) -> AppResult<Arc<Self>> {
        tokio::fs::create_dir_all(&workspace_dir).await?;
        let resolved_compiler = write_workspace_configs(&workspace_dir, profile).await?;

        let mut cmd = new_command(&clangd_binary.to_string_lossy());
        cmd.args([
            "--background-index=false",
            "--clang-tidy=false",
            "--completion-style=detailed",
            "--header-insertion=never",
            "--function-arg-placeholders=1",
            "--limit-results=60",
            "--log=error",
        ]);

        if let Some(ref compiler_path) = resolved_compiler {
            let query_driver = build_query_driver_arg(compiler_path);
            cmd.arg(format!("--query-driver={query_driver}"));
        }

        if let Some(resource_dir) = detect_clangd_resource_dir(clangd_binary) {
            cmd.arg(format!("--resource-dir={}", resource_dir.to_string_lossy()));
        }

        cmd.current_dir(&workspace_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);

        let mut child = cmd.spawn().map_err(|e| {
            AppError::Toolchain(format!(
                "Failed to spawn clangd '{}': {e}",
                clangd_binary.display()
            ))
        })?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| AppError::Toolchain("clangd stdin unavailable".into()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::Toolchain("clangd stdout unavailable".into()))?;

        let alive = Arc::new(AtomicBool::new(true));
        let pending: Arc<Mutex<HashMap<i64, oneshot::Sender<Result<Value, String>>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let tab_docs: Arc<RwLock<HashMap<String, OpenDocState>>> =
            Arc::new(RwLock::new(HashMap::new()));
        let uri_to_tab: Arc<RwLock<HashMap<String, String>>> =
            Arc::new(RwLock::new(HashMap::new()));

        let client = Arc::new(Self {
            workspace_dir: workspace_dir.clone(),
            stdin: AsyncMutex::new(stdin),
            child: AsyncMutex::new(Some(child)),
            format_lock: AsyncMutex::new(()),
            next_id: AtomicI64::new(1),
            alive: Arc::clone(&alive),
            pending: Arc::clone(&pending),
            tab_docs: Arc::clone(&tab_docs),
            uri_to_tab: Arc::clone(&uri_to_tab),
        });

        // Spawn reader loop for JSON-RPC responses and notifications.
        let reader_client = Arc::downgrade(&client);
        let reader_alive = Arc::clone(&alive);
        let reader_pending = Arc::clone(&pending);
        let reader_uri_map = Arc::clone(&uri_to_tab);
        let reader_docs = Arc::clone(&tab_docs);
        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout);
            loop {
                match read_lsp_message(&mut reader).await {
                    Ok(Some(msg)) => {
                        let has_method = msg.get("method").and_then(Value::as_str).is_some();
                        let has_id = msg.get("id").is_some();

                        if has_id && !has_method {
                            if let Some(id) = msg.get("id").and_then(Value::as_i64) {
                                let tx = reader_pending
                                    .lock()
                                    .ok()
                                    .and_then(|mut map| map.remove(&id));
                                if let Some(tx) = tx {
                                    if let Some(err) = msg.get("error") {
                                        let err_msg = err
                                            .get("message")
                                            .and_then(Value::as_str)
                                            .unwrap_or("LSP error")
                                            .to_string();
                                        let _ = tx.send(Err(err_msg));
                                    } else {
                                        let _ = tx.send(Ok(msg
                                            .get("result")
                                            .cloned()
                                            .unwrap_or(Value::Null)));
                                    }
                                }
                            }
                        } else if has_method && has_id {
                            // Server-to-client request: reply with null so clangd never blocks.
                            if let Some(c) = reader_client.upgrade() {
                                let reply = json!({
                                    "jsonrpc": "2.0",
                                    "id": msg["id"],
                                    "result": Value::Null,
                                });
                                let _ = c.send_raw(&reply).await;
                            }
                        } else if let Some(method) = msg.get("method").and_then(Value::as_str) {
                            if method == "textDocument/publishDiagnostics" {
                                if let Some(params) = msg.get("params") {
                                    if let Some(uri) = params.get("uri").and_then(Value::as_str) {
                                        let norm = normalize_uri_key(uri);
                                        let tab_id = reader_uri_map
                                            .read()
                                            .ok()
                                            .and_then(|m| m.get(&norm).cloned());
                                        if let Some(tab_id) = tab_id {
                                            let version = params
                                                .get("version")
                                                .and_then(Value::as_i64)
                                                .map(|v| v as i32)
                                                .or_else(|| {
                                                    reader_docs
                                                        .read()
                                                        .ok()
                                                        .and_then(|m| m.get(&tab_id).map(|d| d.version))
                                                })
                                                .unwrap_or(0);
                                            let diagnostics = parse_lsp_diagnostics(params);
                                            on_diagnostics(LspDiagnosticsEvent {
                                                tab_id,
                                                version,
                                                source: "clangd".to_string(),
                                                diagnostics,
                                            });
                                        }
                                    }
                                }
                            }
                        }
                    }
                    Ok(None) | Err(_) => break,
                }
            }

            reader_alive.store(false, Ordering::SeqCst);
            if let Ok(mut map) = reader_pending.lock() {
                for (_, tx) in map.drain() {
                    let _ = tx.send(Err("clangd process exited".into()));
                }
            }
            on_exit();
        });

        client.initialize(&workspace_dir).await?;
        Ok(client)
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }

    async fn initialize(&self, workspace_dir: &Path) -> AppResult<()> {
        let root_uri = path_to_file_uri(workspace_dir)?;
        let params = json!({
            "processId": std::process::id(),
            "rootUri": root_uri,
            "capabilities": {
                "textDocument": {
                    "synchronization": {
                        "dynamicRegistration": false,
                        "didSave": false
                    },
                    "completion": {
                        "completionItem": {
                            "snippetSupport": true,
                            "documentationFormat": ["plaintext", "markdown"],
                            "insertReplaceSupport": false,
                            "labelDetailsSupport": true
                        }
                    },
                    "hover": {
                        "contentFormat": ["plaintext", "markdown"]
                    },
                    "signatureHelp": {
                        "signatureInformation": {
                            "documentationFormat": ["plaintext"],
                            "parameterInformation": {
                                "labelOffsetSupport": true
                            },
                            "activeParameterSupport": true
                        }
                    },
                    "publishDiagnostics": {
                        "relatedInformation": false
                    },
                    "formatting": {
                        "dynamicRegistration": false
                    }
                }
            }
        });

        self.send_request("initialize", params, 6000).await?;
        self.send_notification("initialized", json!({})).await?;
        Ok(())
    }

    pub async fn sync_document(&self, tab_id: &str, code: &str) -> AppResult<i32> {
        let existing = self
            .tab_docs
            .read()
            .ok()
            .and_then(|m| m.get(tab_id).map(|d| (d.uri.clone(), d.version)));

        if let Some((uri, prev_ver)) = existing {
            let next_ver = prev_ver + 1;
            if let Ok(mut m) = self.tab_docs.write() {
                if let Some(doc) = m.get_mut(tab_id) {
                    doc.version = next_ver;
                }
            }
            self.send_notification(
                "textDocument/didChange",
                json!({
                    "textDocument": {
                        "uri": uri,
                        "version": next_ver
                    },
                    "contentChanges": [{ "text": code }]
                }),
            )
            .await?;
            Ok(next_ver)
        } else {
            let doc_path = self.virtual_doc_path(tab_id);
            let uri = path_to_file_uri(&doc_path)?;
            let norm = normalize_uri_key(&uri);
            if let Ok(mut m) = self.tab_docs.write() {
                m.insert(
                    tab_id.to_string(),
                    OpenDocState {
                        uri: uri.clone(),
                        version: 1,
                    },
                );
            }
            if let Ok(mut m) = self.uri_to_tab.write() {
                m.insert(norm, tab_id.to_string());
            }
            self.send_notification(
                "textDocument/didOpen",
                json!({
                    "textDocument": {
                        "uri": uri,
                        "languageId": "cpp",
                        "version": 1,
                        "text": code
                    }
                }),
            )
            .await?;
            Ok(1)
        }
    }

    pub async fn close_document(&self, tab_id: &str) {
        let removed = self.tab_docs.write().ok().and_then(|mut m| m.remove(tab_id));
        if let Some(doc) = removed {
            let norm = normalize_uri_key(&doc.uri);
            if let Ok(mut m) = self.uri_to_tab.write() {
                m.remove(&norm);
            }
            let _ = self
                .send_notification(
                    "textDocument/didClose",
                    json!({
                        "textDocument": { "uri": doc.uri }
                    }),
                )
                .await;
        }
    }

    pub async fn complete(
        &self,
        tab_id: &str,
        code: &str,
        line: u32,
        character: u32,
        trigger_character: Option<&str>,
    ) -> AppResult<Vec<LspCompletionItem>> {
        self.sync_document(tab_id, code).await?;
        let uri = self.doc_uri(tab_id)?;
        let context = match trigger_character {
            Some(ch) if !ch.is_empty() => json!({
                "triggerKind": 2,
                "triggerCharacter": ch
            }),
            _ => json!({ "triggerKind": 1 }),
        };

        let result = self
            .send_request(
                "textDocument/completion",
                json!({
                    "textDocument": { "uri": uri },
                    "position": { "line": line, "character": character },
                    "context": context
                }),
                2500,
            )
            .await?;

        Ok(parse_completion_items(&result))
    }

    pub async fn hover(
        &self,
        tab_id: &str,
        line: u32,
        character: u32,
    ) -> AppResult<Option<LspHoverResult>> {
        let uri = self.doc_uri(tab_id)?;
        let result = self
            .send_request(
                "textDocument/hover",
                json!({
                    "textDocument": { "uri": uri },
                    "position": { "line": line, "character": character }
                }),
                2000,
            )
            .await?;

        Ok(parse_hover_result(&result))
    }

    pub async fn signature_help(
        &self,
        tab_id: &str,
        code: &str,
        line: u32,
        character: u32,
        trigger_character: Option<&str>,
    ) -> AppResult<Option<LspSignatureHelpResult>> {
        self.sync_document(tab_id, code).await?;
        let uri = self.doc_uri(tab_id)?;
        let mut ctx = json!({
            "triggerKind": if trigger_character.is_some() { 2 } else { 1 },
            "isRetrigger": false
        });
        if let Some(ch) = trigger_character {
            ctx["triggerCharacter"] = json!(ch);
        }

        let result = self
            .send_request(
                "textDocument/signatureHelp",
                json!({
                    "textDocument": { "uri": uri },
                    "position": { "line": line, "character": character },
                    "context": ctx
                }),
                2000,
            )
            .await?;

        Ok(parse_signature_help(&result))
    }

    pub async fn format_document(
        &self,
        tab_id: &str,
        code: &str,
        file_path: Option<&str>,
    ) -> AppResult<Vec<LspTextEdit>> {
        let _guard = self.format_lock.lock().await;
        let custom_style = file_path.and_then(|p| find_ancestor_clang_format(Path::new(p)));
        let ws_format_path = self.workspace_dir.join(".clang-format");
        let mut swapped = false;

        if let Some(custom_path) = custom_style {
            if let Ok(content) = tokio::fs::read(&custom_path).await {
                if tokio::fs::write(&ws_format_path, content).await.is_ok() {
                    swapped = true;
                }
            }
        }

        self.sync_document(tab_id, code).await?;
        let uri = self.doc_uri(tab_id)?;

        let result = self
            .send_request(
                "textDocument/formatting",
                json!({
                    "textDocument": { "uri": uri },
                    "options": {
                        "tabSize": 4,
                        "insertSpaces": true
                    }
                }),
                3000,
            )
            .await;

        if swapped {
            let _ = tokio::fs::write(&ws_format_path, DEFAULT_CLANG_FORMAT).await;
        }

        let val = result?;
        Ok(parse_text_edits(&val))
    }

    pub async fn shutdown(&self) {
        self.alive.store(false, Ordering::SeqCst);
        let _ = self.send_request("shutdown", Value::Null, 500).await;
        let _ = self.send_notification("exit", Value::Null).await;
        if let Some(mut child) = self.child.lock().await.take() {
            let _ = child.kill().await;
            let _ = child.wait().await;
        }
    }

    fn virtual_doc_path(&self, tab_id: &str) -> PathBuf {
        let safe: String = tab_id
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
            .collect();
        self.workspace_dir.join(format!("tab_{safe}.cpp"))
    }

    fn doc_uri(&self, tab_id: &str) -> AppResult<String> {
        self.tab_docs
            .read()
            .ok()
            .and_then(|m| m.get(tab_id).map(|d| d.uri.clone()))
            .ok_or_else(|| AppError::Toolchain("Document not synced to clangd".into()))
    }

    async fn send_request(
        &self,
        method: &str,
        params: Value,
        timeout_ms: u64,
    ) -> AppResult<Value> {
        if !self.is_alive() {
            return Err(AppError::Toolchain("clangd is not running".into()));
        }
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        {
            let mut map = self
                .pending
                .lock()
                .map_err(|_| AppError::Toolchain("LSP pending map poisoned".into()))?;
            map.insert(id, tx);
        }

        let msg = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params
        });

        if let Err(err) = self.send_raw(&msg).await {
            if let Ok(mut map) = self.pending.lock() {
                map.remove(&id);
            }
            return Err(err);
        }

        match tokio::time::timeout(std::time::Duration::from_millis(timeout_ms), rx).await {
            Ok(Ok(Ok(val))) => Ok(val),
            Ok(Ok(Err(e))) => Err(AppError::Toolchain(e)),
            Ok(Err(_)) => Err(AppError::Toolchain("LSP response channel closed".into())),
            Err(_) => {
                if let Ok(mut map) = self.pending.lock() {
                    map.remove(&id);
                }
                Err(AppError::Toolchain(format!("clangd '{method}' timed out")))
            }
        }
    }

    async fn send_notification(&self, method: &str, params: Value) -> AppResult<()> {
        if !self.is_alive() {
            return Err(AppError::Toolchain("clangd is not running".into()));
        }
        let msg = json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params
        });
        self.send_raw(&msg).await
    }

    async fn send_raw(&self, payload: &Value) -> AppResult<()> {
        let bytes = encode_lsp_message(payload);
        let mut stdin = self.stdin.lock().await;
        stdin.write_all(&bytes).await?;
        stdin.flush().await?;
        Ok(())
    }
}

pub fn encode_lsp_message(payload: &Value) -> Vec<u8> {
    let body = payload.to_string();
    let header = format!("Content-Length: {}\r\n\r\n", body.len());
    let mut out = Vec::with_capacity(header.len() + body.len());
    out.extend_from_slice(header.as_bytes());
    out.extend_from_slice(body.as_bytes());
    out
}

pub async fn read_lsp_message<R: AsyncBufRead + Unpin>(
    reader: &mut R,
) -> std::io::Result<Option<Value>> {
    let mut content_length: Option<usize> = None;
    let mut line = String::new();

    loop {
        line.clear();
        let n = reader.read_line(&mut line).await?;
        if n == 0 {
            return Ok(None);
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some(rest) = trimmed
            .strip_prefix("Content-Length:")
            .or_else(|| trimmed.strip_prefix("content-length:"))
        {
            if let Ok(len) = rest.trim().parse::<usize>() {
                content_length = Some(len);
            }
        }
    }

    let Some(len) = content_length else {
        return Ok(None);
    };
    let mut buf = vec![0u8; len];
    reader.read_exact(&mut buf).await?;
    let val: Value = serde_json::from_slice(&buf)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    Ok(Some(val))
}

pub async fn write_workspace_configs(
    workspace_dir: &Path,
    profile: &LanguageProfile,
) -> AppResult<Option<PathBuf>> {
    let resolved_compiler = which::which(&profile.compiler_path)
        .ok()
        .or_else(|| {
            let p = PathBuf::from(&profile.compiler_path);
            p.is_file().then_some(p)
        });

    let yaml = build_clangd_config_yaml(resolved_compiler.as_deref(), &profile.compile_flags);
    tokio::fs::write(workspace_dir.join(".clangd"), yaml).await?;
    tokio::fs::write(workspace_dir.join(".clang-format"), DEFAULT_CLANG_FORMAT).await?;
    Ok(resolved_compiler)
}

pub fn build_clangd_config_yaml(compiler_path: Option<&Path>, compile_flags: &[String]) -> String {
    let mut lines = vec!["CompileFlags:".to_string()];
    if let Some(comp) = compiler_path {
        let normalized = comp.to_string_lossy().replace('\\', "/");
        let escaped = normalized.replace('"', "\\\"");
        lines.push(format!("  Compiler: \"{escaped}\""));
    }

    let mut filtered_flags: Vec<String> = Vec::new();
    let mut skip_next = false;
    for flag in compile_flags {
        if skip_next {
            skip_next = false;
            continue;
        }
        if flag == "-o" {
            skip_next = true;
            continue;
        }
        if flag == "-c" {
            continue;
        }
        let escaped = flag.replace('\\', "\\\\").replace('"', "\\\"");
        filtered_flags.push(format!("\"{escaped}\""));
    }

    if !filtered_flags.is_empty() {
        lines.push(format!("  Add: [{}]", filtered_flags.join(", ")));
    }
    lines.push("Diagnostics:".to_string());
    lines.push("  UnusedIncludes: None".to_string());
    lines.push(String::new());
    lines.join("\n")
}

fn build_query_driver_arg(compiler_path: &Path) -> String {
    let forward = compiler_path.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        let native = compiler_path.to_string_lossy().to_string();
        if let Some(parent) = compiler_path.parent() {
            let parent_fwd = parent.to_string_lossy().replace('\\', "/");
            return format!("{forward},{native},{parent_fwd}/*");
        }
        format!("{forward},{native}")
    } else {
        forward
    }
}

fn detect_clangd_resource_dir(clangd_binary: &Path) -> Option<PathBuf> {
    let root = clangd_binary.parent()?.parent()?;
    let clang_lib_dir = root.join("lib").join("clang");
    let entries = std::fs::read_dir(&clang_lib_dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() && path.join("include").is_dir() {
            return Some(path);
        }
    }
    None
}

fn find_ancestor_clang_format(source_path: &Path) -> Option<PathBuf> {
    let mut cur = source_path.parent();
    while let Some(dir) = cur {
        for candidate in [".clang-format", "_clang-format"] {
            let p = dir.join(candidate);
            if p.is_file() {
                return Some(p);
            }
        }
        cur = dir.parent();
    }
    None
}

fn path_to_file_uri(path: &Path) -> AppResult<String> {
    Url::from_file_path(path)
        .map(|u| u.to_string())
        .map_err(|_| AppError::Toolchain(format!("Cannot convert path to URI: {}", path.display())))
}

pub fn normalize_uri_key(uri: &str) -> String {
    let decoded = uri.replace("%3A", ":").replace("%3a", ":");
    if cfg!(windows) {
        decoded.to_ascii_lowercase()
    } else {
        decoded
    }
}

fn parse_lsp_diagnostics(params: &Value) -> Vec<Diagnostic> {
    let Some(arr) = params.get("diagnostics").and_then(Value::as_array) else {
        return vec![];
    };

    arr.iter()
        .filter_map(|d| {
            let range = d.get("range")?;
            let start = range.get("start")?;
            let end = range.get("end")?;

            let line = start.get("line")?.as_u64()? as u32 + 1;
            let column = Some(start.get("character")?.as_u64()? as u32 + 1);
            let end_line = Some(end.get("line")?.as_u64()? as u32 + 1);
            let end_column = Some(end.get("character")?.as_u64()? as u32 + 1);

            let severity = match d.get("severity").and_then(Value::as_u64).unwrap_or(1) {
                1 => DiagnosticSeverity::Error,
                2 => DiagnosticSeverity::Warning,
                _ => DiagnosticSeverity::Info,
            };
            let message = d.get("message")?.as_str()?.trim().to_string();
            Some(Diagnostic {
                line,
                column,
                end_line,
                end_column,
                severity,
                message,
            })
        })
        .collect()
}

fn map_completion_kind(kind: u64) -> &'static str {
    match kind {
        2 => "method",
        3 | 4 => "function",
        5 => "property",
        6 => "variable",
        7 | 8 | 22 | 23 => "class",
        9 => "namespace",
        10 | 13 | 20 => "enum",
        14 => "keyword",
        15 => "snippet",
        21 => "constant",
        25 => "type",
        _ => "text",
    }
}

fn extract_markup(val: Option<&Value>) -> Option<String> {
    let v = val?;
    if let Some(s) = v.as_str() {
        let trimmed = s.trim();
        return (!trimmed.is_empty()).then(|| trimmed.to_string());
    }
    if let Some(s) = v.get("value").and_then(Value::as_str) {
        let trimmed = s.trim();
        return (!trimmed.is_empty()).then(|| trimmed.to_string());
    }
    if let Some(arr) = v.as_array() {
        let parts: Vec<String> = arr
            .iter()
            .filter_map(|item| extract_markup(Some(item)))
            .collect();
        if !parts.is_empty() {
            return Some(parts.join("\n\n"));
        }
    }
    None
}

fn parse_completion_items(result: &Value) -> Vec<LspCompletionItem> {
    let items = if let Some(arr) = result.as_array() {
        arr
    } else if let Some(arr) = result.get("items").and_then(Value::as_array) {
        arr
    } else {
        return vec![];
    };

    items
        .iter()
        .take(60)
        .filter_map(|item| {
            let label = item.get("label")?.as_str()?.trim().to_string();
            if label.is_empty() {
                return None;
            }
            let kind = map_completion_kind(item.get("kind").and_then(Value::as_u64).unwrap_or(1))
                .to_string();
            let detail = item
                .get("detail")
                .and_then(Value::as_str)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let documentation = extract_markup(item.get("documentation"));
            let insert_text = item
                .get("textEdit")
                .and_then(|te| te.get("newText"))
                .and_then(Value::as_str)
                .or_else(|| item.get("insertText").and_then(Value::as_str))
                .unwrap_or(&label)
                .to_string();
            let is_snippet = item
                .get("insertTextFormat")
                .and_then(Value::as_u64)
                .map(|f| f == 2)
                .unwrap_or(false);
            let filter_text = item
                .get("filterText")
                .and_then(Value::as_str)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let sort_text = item
                .get("sortText")
                .and_then(Value::as_str)
                .map(ToString::to_string);

            Some(LspCompletionItem {
                label,
                kind,
                detail,
                documentation,
                insert_text,
                is_snippet,
                filter_text,
                sort_text,
            })
        })
        .collect()
}

fn parse_hover_result(result: &Value) -> Option<LspHoverResult> {
    if result.is_null() {
        return None;
    }
    let contents = extract_markup(result.get("contents"))?;
    let range = result.get("range");
    let start_line = range
        .and_then(|r| r.get("start"))
        .and_then(|s| s.get("line"))
        .and_then(Value::as_u64)
        .map(|n| n as u32);
    let start_col = range
        .and_then(|r| r.get("start"))
        .and_then(|s| s.get("character"))
        .and_then(Value::as_u64)
        .map(|n| n as u32);
    let end_line = range
        .and_then(|r| r.get("end"))
        .and_then(|s| s.get("line"))
        .and_then(Value::as_u64)
        .map(|n| n as u32);
    let end_col = range
        .and_then(|r| r.get("end"))
        .and_then(|s| s.get("character"))
        .and_then(Value::as_u64)
        .map(|n| n as u32);

    Some(LspHoverResult {
        contents,
        start_line,
        start_col,
        end_line,
        end_col,
    })
}

fn parse_signature_help(result: &Value) -> Option<LspSignatureHelpResult> {
    if result.is_null() {
        return None;
    }
    let sigs = result.get("signatures")?.as_array()?;
    if sigs.is_empty() {
        return None;
    }

    let active_signature = result
        .get("activeSignature")
        .and_then(Value::as_u64)
        .unwrap_or(0) as u32;
    let active_parameter = result
        .get("activeParameter")
        .and_then(Value::as_u64)
        .map(|n| n as u32);

    let signatures: Vec<LspSignatureInfo> = sigs
        .iter()
        .filter_map(|sig| {
            let label = sig.get("label")?.as_str()?.to_string();
            let documentation = extract_markup(sig.get("documentation"));
            let sig_active_param = sig
                .get("activeParameter")
                .and_then(Value::as_u64)
                .map(|n| n as u32);
            let parameters = sig
                .get("parameters")
                .and_then(Value::as_array)
                .map(|params| {
                    params
                        .iter()
                        .filter_map(|p| {
                            let plabel = p.get("label")?;
                            if let Some(s) = plabel.as_str() {
                                return Some(LspSignatureParam {
                                    label: s.to_string(),
                                });
                            }
                            if let Some(arr) = plabel.as_array() {
                                let start = arr.first()?.as_u64()? as usize;
                                let end = arr.get(1)?.as_u64()? as usize;
                                let utf16: Vec<u16> = label.encode_utf16().collect();
                                if start <= end && end <= utf16.len() {
                                    let sliced = String::from_utf16_lossy(&utf16[start..end]);
                                    return Some(LspSignatureParam { label: sliced });
                                }
                            }
                            None
                        })
                        .collect()
                })
                .unwrap_or_default();

            Some(LspSignatureInfo {
                label,
                documentation,
                parameters,
                active_parameter: sig_active_param,
            })
        })
        .collect();

    if signatures.is_empty() {
        return None;
    }

    Some(LspSignatureHelpResult {
        signatures,
        active_signature,
        active_parameter,
    })
}

fn parse_text_edits(result: &Value) -> Vec<LspTextEdit> {
    let Some(arr) = result.as_array() else {
        return vec![];
    };
    arr.iter()
        .filter_map(|edit| {
            let range = edit.get("range")?;
            let start = range.get("start")?;
            let end = range.get("end")?;
            Some(LspTextEdit {
                start_line: start.get("line")?.as_u64()? as u32,
                start_col: start.get("character")?.as_u64()? as u32,
                end_line: end.get("line")?.as_u64()? as u32,
                end_col: end.get("character")?.as_u64()? as u32,
                new_text: edit.get("newText")?.as_str()?.to_string(),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[tokio::test]
    async fn jsonrpc_message_framing_roundtrip() {
        let msg = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": { "locale": "한글-utf8" }
        });
        let encoded = encode_lsp_message(&msg);
        let mut reader = BufReader::new(Cursor::new(encoded));
        let decoded = read_lsp_message(&mut reader).await.unwrap().unwrap();
        assert_eq!(decoded, msg);
    }

    #[test]
    fn builds_clangd_yaml_with_normalized_windows_path_and_flags() {
        let yaml = build_clangd_config_yaml(
            Some(Path::new(r"C:\mingw64\bin\g++.exe")),
            &[
                "-std=c++20".into(),
                "-O2".into(),
                "-Wall".into(),
                "-o".into(),
                "main.exe".into(),
                "-DLOCAL".into(),
            ],
        );
        assert!(yaml.contains(r#"Compiler: "C:/mingw64/bin/g++.exe""#));
        assert!(yaml.contains(r#""-std=c++20""#));
        assert!(yaml.contains(r#""-DLOCAL""#));
        assert!(!yaml.contains("main.exe"));
    }

    #[test]
    fn parses_lsp_diagnostics_and_completion_items() {
        let diag_params = json!({
            "uri": "file:///tmp/tab_1.cpp",
            "diagnostics": [{
                "range": {
                    "start": { "line": 4, "character": 8 },
                    "end": { "line": 4, "character": 12 }
                },
                "severity": 1,
                "message": "use of undeclared identifier 'foo'"
            }]
        });
        let diags = parse_lsp_diagnostics(&diag_params);
        assert_eq!(diags.len(), 1);
        assert_eq!(diags[0].line, 5);
        assert_eq!(diags[0].column, Some(9));
        assert_eq!(diags[0].end_line, Some(5));
        assert_eq!(diags[0].end_column, Some(13));

        let comp = json!({
            "isIncomplete": false,
            "items": [{
                "label": " push_back(const int &__x)",
                "kind": 2,
                "detail": "void",
                "insertText": "push_back(${1:const int &__x})",
                "insertTextFormat": 2,
                "filterText": "push_back"
            }]
        });
        let items = parse_completion_items(&comp);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].kind, "method");
        assert!(items[0].is_snippet);
        assert_eq!(items[0].filter_text.as_deref(), Some("push_back"));
    }
}
