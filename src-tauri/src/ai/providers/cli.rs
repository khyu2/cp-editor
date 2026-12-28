use crate::ai::providers::{BuiltPrompt, DeltaCallback, StreamRunTarget};
use crate::ai::types::AiProviderId;
use crate::error::{AppError, AppResult};
use crate::runner::platform::{kill_process_tree, SpawnedProcess};
use serde_json::Value;
use std::path::PathBuf;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::watch;

fn sandbox_dir() -> AppResult<PathBuf> {
    let dir = std::env::temp_dir().join("cp-editor-ai-sandbox");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn build_cli_args(provider: AiProviderId, model: &str) -> Vec<String> {
    let custom_model = !model.trim().is_empty() && model.trim() != "default";
    match provider {
        AiProviderId::AgyCli => {
            let mut args = vec![
                "--input-format".into(),
                "stream-json".into(),
                "--output-format".into(),
                "stream-json".into(),
                "--disable-slash-commands".into(),
                "--sandbox".into(),
            ];
            if custom_model {
                args.push("--model".into());
                args.push(model.trim().to_string());
            }
            args
        }
        AiProviderId::ClaudeCli => {
            let mut args = vec![
                "-p".into(),
                "--output-format".into(),
                "stream-json".into(),
                "--verbose".into(),
                "--no-session-persistence".into(),
                "--tools".into(),
                "".into(),
            ];
            if custom_model {
                args.push("--model".into());
                args.push(model.trim().to_string());
            }
            args
        }
        AiProviderId::CodexCli => {
            let mut args = vec![
                "exec".into(),
                "--sandbox".into(),
                "read-only".into(),
                "--skip-git-repo-check".into(),
                "--json".into(),
            ];
            if custom_model {
                args.push("--model".into());
                args.push(model.trim().to_string());
            }
            args.push("-".into());
            args
        }
        _ => vec![],
    }
}

fn build_stdin_payload(provider: AiProviderId, prompt: &BuiltPrompt) -> String {
    let single = prompt.to_single_prompt();
    match provider {
        AiProviderId::AgyCli => {
            let envelope = serde_json::json!({
                "event": "user",
                "message": {
                    "content": single,
                }
            });
            format!("{envelope}\n")
        }
        _ => single,
    }
}

#[derive(Default)]
struct CliParserState {
    emitted_any: bool,
    emitted_streaming_deltas: bool,
    last_cumulative_text: String,
    reported_error: Option<String>,
}

impl CliParserState {
    fn emit_cumulative(&mut self, full: &str, out: &mut Vec<String>) {
        if full.is_empty() {
            return;
        }
        if let Some(suffix) = full.strip_prefix(&self.last_cumulative_text) {
            if !suffix.is_empty() {
                out.push(suffix.to_string());
                self.emitted_any = true;
            }
        } else if !self.emitted_any {
            out.push(full.to_string());
            self.emitted_any = true;
        }
        self.last_cumulative_text = full.to_string();
    }

    fn parse_line(&mut self, provider: AiProviderId, raw_line: &str) -> Vec<String> {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            return vec![];
        }

        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            // Plain text fallback for CLI versions that do not emit JSON lines.
            if !trimmed.starts_with("{\"") {
                self.emitted_any = true;
                return vec![format!("{raw_line}\n")];
            }
            return vec![];
        };

        let mut chunks = Vec::new();
        let event_type = val.get("type").and_then(Value::as_str).unwrap_or("");

        match provider {
            AiProviderId::AgyCli => {
                let agy_event = val.get("event").and_then(Value::as_str).unwrap_or("");
                if agy_event == "step_update" {
                    let step_type = val
                        .pointer("/step_update/step_type")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    if step_type == "agent_response" {
                        if let Some(delta) = val
                            .pointer("/step_update/text_delta")
                            .and_then(Value::as_str)
                            .filter(|s| !s.is_empty())
                        {
                            self.emitted_any = true;
                            self.emitted_streaming_deltas = true;
                            chunks.push(delta.to_string());
                            return chunks;
                        }
                    }
                } else if agy_event == "result" {
                    if let Some(err) = val
                        .pointer("/result/error")
                        .and_then(Value::as_str)
                        .filter(|s| !s.trim().is_empty())
                    {
                        self.reported_error = Some(err.to_string());
                    }
                    if !self.emitted_any {
                        if let Some(resp) = val
                            .pointer("/result/response")
                            .and_then(Value::as_str)
                            .filter(|s| !s.is_empty())
                        {
                            self.emitted_any = true;
                            chunks.push(resp.to_string());
                        }
                    }
                }
            }
            AiProviderId::ClaudeCli => {
                // Streaming content_block_delta (if stream_event is emitted)
                if event_type == "stream_event" {
                    if let Some(text) = val
                        .pointer("/event/delta/text")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        self.emitted_any = true;
                        self.emitted_streaming_deltas = true;
                        chunks.push(text.to_string());
                        return chunks;
                    }
                }
                // Assistant message snapshots
                if event_type == "assistant" && !self.emitted_streaming_deltas {
                    if let Some(arr) = val.pointer("/message/content").and_then(Value::as_array) {
                        let mut combined = String::new();
                        for block in arr {
                            if block.get("type").and_then(Value::as_str) == Some("text") {
                                if let Some(text) = block.get("text").and_then(Value::as_str) {
                                    combined.push_str(text);
                                }
                            }
                        }
                        self.emit_cumulative(&combined, &mut chunks);
                        return chunks;
                    }
                }
                // Final result fallback
                if event_type == "result" && !self.emitted_any {
                    if let Some(res) = val
                        .get("result")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        self.emitted_any = true;
                        chunks.push(res.to_string());
                    }
                }
            }
            AiProviderId::CodexCli => {
                if event_type == "agent_message_delta"
                    || event_type == "response.output_text.delta"
                {
                    if let Some(delta) = val
                        .get("delta")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        self.emitted_any = true;
                        self.emitted_streaming_deltas = true;
                        chunks.push(delta.to_string());
                        return chunks;
                    }
                }

                if (event_type == "item.updated" || event_type == "item.completed")
                    && !self.emitted_streaming_deltas
                {
                    let item_type = val.pointer("/item/type").and_then(Value::as_str);
                    if matches!(item_type, Some("agent_message") | Some("message")) {
                        if let Some(text) = val.pointer("/item/text").and_then(Value::as_str) {
                            self.emit_cumulative(text, &mut chunks);
                            return chunks;
                        }
                        if let Some(arr) = val.pointer("/item/content").and_then(Value::as_array) {
                            let mut combined = String::new();
                            for part in arr {
                                if let Some(text) = part.get("text").and_then(Value::as_str) {
                                    combined.push_str(text);
                                }
                            }
                            self.emit_cumulative(&combined, &mut chunks);
                            return chunks;
                        }
                    }
                }

                if event_type == "message" && !self.emitted_streaming_deltas {
                    if let Some(text) = val.get("content").and_then(Value::as_str) {
                        self.emit_cumulative(text, &mut chunks);
                    }
                }
            }
            _ => {}
        }

        chunks
    }
}

pub async fn stream_cli(
    target: &StreamRunTarget,
    prompt: &BuiltPrompt,
    mut cancel_rx: watch::Receiver<bool>,
    mut on_delta: DeltaCallback,
) -> AppResult<()> {
    let binary = target
        .binary_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| {
            AppError::Ai(format!(
                "{} 실행 파일 경로를 찾을 수 없습니다.",
                target.provider_id.label()
            ))
        })?;

    let cwd = sandbox_dir()?;
    let args = build_cli_args(target.provider_id, &target.model);

    let mut proc = SpawnedProcess::spawn(binary, &args, &cwd).map_err(|err| {
        AppError::Ai(format!(
            "{} 프로세스를 시작하지 못했습니다 ({binary}): {err}",
            target.provider_id.label()
        ))
    })?;

    let pid = proc.pid;
    let payload = build_stdin_payload(target.provider_id, prompt);

    if let Some(mut stdin) = proc.stdin.take() {
        tokio::spawn(async move {
            let _ = stdin.write_all(payload.as_bytes()).await;
            let _ = stdin.shutdown().await;
        });
    }

    let stderr_handle = proc.stderr.take().map(|mut err_pipe| {
        tokio::spawn(async move {
            let mut buf = Vec::new();
            let _ = err_pipe.read_to_end(&mut buf).await;
            String::from_utf8_lossy(&buf).to_string()
        })
    });

    let stdout = proc.stdout.take().ok_or_else(|| {
        kill_process_tree(pid);
        AppError::Ai("CLI stdout 파이프를 열지 못했습니다.".into())
    })?;

    let waiter = proc.spawn_wait();
    let mut lines = BufReader::new(stdout).lines();
    let mut parser = CliParserState::default();
    let mut cancelled = false;

    loop {
        tokio::select! {
            changed = cancel_rx.changed() => {
                if changed.is_ok() && *cancel_rx.borrow() {
                    cancelled = true;
                    kill_process_tree(pid);
                    break;
                }
            }
            next = lines.next_line() => {
                match next {
                    Ok(Some(line)) => {
                        for chunk in parser.parse_line(target.provider_id, &line) {
                            on_delta(chunk);
                        }
                    }
                    Ok(None) => break,
                    Err(err) => {
                        kill_process_tree(pid);
                        return Err(AppError::Ai(format!("CLI 출력 읽기 실패: {err}")));
                    }
                }
            }
        }
    }

    let exit = waiter
        .await
        .map_err(|err| AppError::Ai(format!("CLI 대기 오류: {err}")))?
        .map_err(|err| AppError::Ai(format!("CLI 종료 오류: {err}")))?;

    let stderr_text = match stderr_handle {
        Some(h) => h.await.unwrap_or_default(),
        None => String::new(),
    };

    if cancelled {
        return Ok(());
    }

    if let Some(err_msg) = parser.reported_error {
        if !parser.emitted_any {
            return Err(AppError::Ai(format!(
                "{} 오류: {err_msg}",
                target.provider_id.label()
            )));
        }
    }

    if !exit.status.success() && !parser.emitted_any {
        let trimmed_err = stderr_text.trim();
        let detail = if trimmed_err.is_empty() {
            format!("종료 코드 {:?}", exit.status.code())
        } else {
            trimmed_err.chars().take(500).collect()
        };
        return Err(AppError::Ai(format!(
            "{} 실행 실패: {detail}",
            target.provider_id.label()
        )));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_claude_assistant_and_skips_duplicate_result() {
        let mut parser = CliParserState::default();
        let l1 = r#"{"type":"assistant","message":{"content":[{"type":"text","text":"힌트 1단계입니다."}]}}"#;
        let l2 = r#"{"type":"result","result":"힌트 1단계입니다."}"#;
        assert_eq!(
            parser.parse_line(AiProviderId::ClaudeCli, l1),
            vec!["힌트 1단계입니다."]
        );
        assert!(parser.parse_line(AiProviderId::ClaudeCli, l2).is_empty());
    }

    #[test]
    fn parses_codex_item_completed_agent_message() {
        let mut parser = CliParserState::default();
        let l1 = r#"{"type":"item.completed","item":{"type":"agent_message","text":"세미콜론이 누락되었습니다."}}"#;
        assert_eq!(
            parser.parse_line(AiProviderId::CodexCli, l1),
            vec!["세미콜론이 누락되었습니다."]
        );
    }

    #[test]
    fn parses_agy_step_update_deltas_and_skips_duplicate_result() {
        let mut parser = CliParserState::default();
        let l1 = r#"{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"힌트 "}}"#;
        let l2 = r#"{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"1단계"}}"#;
        let l3 = r#"{"event":"result","result":{"status":"SUCCESS","response":"힌트 1단계"}}"#;
        assert_eq!(parser.parse_line(AiProviderId::AgyCli, l1), vec!["힌트 "]);
        assert_eq!(parser.parse_line(AiProviderId::AgyCli, l2), vec!["1단계"]);
        assert!(parser.parse_line(AiProviderId::AgyCli, l3).is_empty());
    }
}
