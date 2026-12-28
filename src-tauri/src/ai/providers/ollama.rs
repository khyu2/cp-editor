use crate::ai::providers::{BuiltPrompt, DeltaCallback, StreamRunTarget};
use crate::error::{AppError, AppResult};
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::time::Duration;
use tokio::sync::watch;

pub async fn stream_ollama(
    target: &StreamRunTarget,
    prompt: &BuiltPrompt,
    mut cancel_rx: watch::Receiver<bool>,
    mut on_delta: DeltaCallback,
) -> AppResult<()> {
    let base = target.ollama_base_url.trim_end_matches('/');
    let url = format!("{base}/api/chat");

    let mut messages = Vec::with_capacity(prompt.turns.len() + 1);
    messages.push(json!({ "role": "system", "content": prompt.system }));
    for turn in &prompt.turns {
        messages.push(json!({ "role": turn.role, "content": turn.content }));
    }

    let body = json!({
        "model": target.model,
        "stream": true,
        "messages": messages,
        "options": {
            "num_predict": prompt.max_output_tokens,
        },
    });

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .build()
        .map_err(|err| AppError::Ai(format!("HTTP 클라이언트 초기화 실패: {err}")))?;

    let resp = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|err| AppError::Ai(format!("Ollama 요청 실패 ({url}): {err}")))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(AppError::Ai(format!(
            "Ollama 응답 오류 ({status}): {}",
            err_body.trim().chars().take(300).collect::<String>()
        )));
    }

    let mut stream = resp.bytes_stream();
    let mut buffer = String::new();

    loop {
        tokio::select! {
            changed = cancel_rx.changed() => {
                if changed.is_ok() && *cancel_rx.borrow() {
                    return Ok(());
                }
            }
            next = stream.next() => {
                let Some(chunk_res) = next else {
                    break;
                };
                let bytes = chunk_res
                    .map_err(|err| AppError::Ai(format!("Ollama 스트림 읽기 오류: {err}")))?;
                buffer.push_str(&String::from_utf8_lossy(&bytes));

                while let Some(newline_idx) = buffer.find('\n') {
                    let line = buffer[..newline_idx].trim().to_string();
                    buffer.drain(..=newline_idx);
                    if line.is_empty() {
                        continue;
                    }
                    if let Ok(val) = serde_json::from_str::<Value>(&line) {
                        if let Some(err_msg) = val.get("error").and_then(Value::as_str) {
                            return Err(AppError::Ai(format!("Ollama 오류: {err_msg}")));
                        }
                        if let Some(delta) = val
                            .pointer("/message/content")
                            .and_then(Value::as_str)
                            .filter(|s| !s.is_empty())
                        {
                            on_delta(delta.to_string());
                        }
                    }
                }
            }
        }
    }

    Ok(())
}
