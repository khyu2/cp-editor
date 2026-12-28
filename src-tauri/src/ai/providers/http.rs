use crate::ai::providers::{BuiltPrompt, DeltaCallback, StreamRunTarget};
use crate::ai::types::AiProviderId;
use crate::error::{AppError, AppResult};
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::time::Duration;
use tokio::sync::watch;

fn extract_sse_delta(provider: AiProviderId, data: &str) -> Result<Option<String>, String> {
    if data == "[DONE]" {
        return Ok(None);
    }

    let Ok(val) = serde_json::from_str::<Value>(data) else {
        return Ok(None);
    };

    if let Some(err_msg) = val
        .pointer("/error/message")
        .and_then(Value::as_str)
        .or_else(|| val.get("error").and_then(Value::as_str))
    {
        return Err(err_msg.to_string());
    }

    match provider {
        AiProviderId::GeminiApi => {
            if let Some(parts) = val
                .pointer("/candidates/0/content/parts")
                .and_then(Value::as_array)
            {
                let mut combined = String::new();
                for part in parts {
                    if let Some(text) = part.get("text").and_then(Value::as_str) {
                        combined.push_str(text);
                    }
                }
                if !combined.is_empty() {
                    return Ok(Some(combined));
                }
            }
            Ok(None)
        }
        AiProviderId::Openrouter | AiProviderId::OpenaiApi => {
            let text = val
                .pointer("/choices/0/delta/content")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string);
            Ok(text)
        }
        AiProviderId::AnthropicApi => {
            if val.get("type").and_then(Value::as_str) == Some("content_block_delta") {
                let text = val
                    .pointer("/delta/text")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string);
                return Ok(text);
            }
            Ok(None)
        }
        _ => Ok(None),
    }
}

pub async fn stream_http(
    target: &StreamRunTarget,
    prompt: &BuiltPrompt,
    mut cancel_rx: watch::Receiver<bool>,
    mut on_delta: DeltaCallback,
) -> AppResult<()> {
    let api_key = target
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            AppError::Ai(format!(
                "{} API 키가 설정되어 있지 않습니다.",
                target.provider_id.label()
            ))
        })?;

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|err| AppError::Ai(format!("HTTP 클라이언트 초기화 실패: {err}")))?;

    let req = match target.provider_id {
        AiProviderId::GeminiApi => {
            let url = format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{}:streamGenerateContent?alt=sse&key={}",
                target.model.trim(),
                api_key
            );
            let contents: Vec<Value> = prompt
                .turns
                .iter()
                .map(|t| {
                    let role = if t.role == "assistant" { "model" } else { "user" };
                    json!({
                        "role": role,
                        "parts": [{ "text": t.content }],
                    })
                })
                .collect();
            let body = json!({
                "systemInstruction": {
                    "parts": [{ "text": prompt.system }],
                },
                "contents": contents,
                "generationConfig": {
                    "maxOutputTokens": prompt.max_output_tokens,
                },
            });
            client.post(url).json(&body)
        }
        AiProviderId::Openrouter => {
            let mut messages = Vec::with_capacity(prompt.turns.len() + 1);
            messages.push(json!({ "role": "system", "content": prompt.system }));
            for turn in &prompt.turns {
                messages.push(json!({ "role": turn.role, "content": turn.content }));
            }
            let body = json!({
                "model": target.model.trim(),
                "stream": true,
                "max_tokens": prompt.max_output_tokens,
                "messages": messages,
            });
            client
                .post("https://openrouter.ai/api/v1/chat/completions")
                .bearer_auth(api_key)
                .header("HTTP-Referer", "https://github.com/cp-editor")
                .header("X-Title", "CP Editor AI Tutor")
                .json(&body)
        }
        AiProviderId::OpenaiApi => {
            let mut messages = Vec::with_capacity(prompt.turns.len() + 1);
            messages.push(json!({ "role": "system", "content": prompt.system }));
            for turn in &prompt.turns {
                messages.push(json!({ "role": turn.role, "content": turn.content }));
            }
            let body = json!({
                "model": target.model.trim(),
                "stream": true,
                "max_tokens": prompt.max_output_tokens,
                "messages": messages,
            });
            client
                .post("https://api.openai.com/v1/chat/completions")
                .bearer_auth(api_key)
                .json(&body)
        }
        AiProviderId::AnthropicApi => {
            let messages: Vec<Value> = prompt
                .turns
                .iter()
                .map(|t| {
                    let role = if t.role == "assistant" {
                        "assistant"
                    } else {
                        "user"
                    };
                    json!({ "role": role, "content": t.content })
                })
                .collect();
            let body = json!({
                "model": target.model.trim(),
                "max_tokens": prompt.max_output_tokens,
                "stream": true,
                "system": prompt.system,
                "messages": messages,
            });
            client
                .post("https://api.anthropic.com/v1/messages")
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .json(&body)
        }
        _ => return Err(AppError::Ai("지원하지 않는 HTTP 프로바이더입니다.".into())),
    };

    let resp = req
        .send()
        .await
        .map_err(|err| AppError::Ai(format!("{} 요청 실패: {err}", target.provider_id.label())))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(AppError::Ai(format!(
            "{} 오류 ({status}): {}",
            target.provider_id.label(),
            err_body.trim().chars().take(400).collect::<String>()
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
                let bytes = chunk_res.map_err(|err| {
                    AppError::Ai(format!("{} 스트림 읽기 오류: {err}", target.provider_id.label()))
                })?;
                buffer.push_str(&String::from_utf8_lossy(&bytes));

                while let Some(newline_idx) = buffer.find('\n') {
                    let raw_line = buffer[..newline_idx].trim_end_matches('\r').to_string();
                    buffer.drain(..=newline_idx);
                    if let Some(data) = raw_line.strip_prefix("data:") {
                        let trimmed = data.trim();
                        if trimmed.is_empty() {
                            continue;
                        }
                        match extract_sse_delta(target.provider_id, trimmed) {
                            Ok(Some(delta)) => on_delta(delta),
                            Ok(None) => {}
                            Err(err_msg) => {
                                return Err(AppError::Ai(format!(
                                    "{} 스트림 오류: {err_msg}",
                                    target.provider_id.label()
                                )));
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_openai_and_openrouter_sse_delta() {
        let data = r#"{"choices":[{"delta":{"content":"Hello"}}]}"#;
        assert_eq!(
            extract_sse_delta(AiProviderId::OpenaiApi, data).unwrap(),
            Some("Hello".into())
        );
        assert_eq!(
            extract_sse_delta(AiProviderId::Openrouter, "[DONE]").unwrap(),
            None
        );
    }

    #[test]
    fn extracts_gemini_sse_delta() {
        let data = r#"{"candidates":[{"content":{"parts":[{"text":"시간복잡도 O(N)"}]}}]}"#;
        assert_eq!(
            extract_sse_delta(AiProviderId::GeminiApi, data).unwrap(),
            Some("시간복잡도 O(N)".into())
        );
    }

    #[test]
    fn extracts_anthropic_sse_delta() {
        let data = r#"{"type":"content_block_delta","delta":{"type":"text_delta","text":"DP 상태"}}"#;
        assert_eq!(
            extract_sse_delta(AiProviderId::AnthropicApi, data).unwrap(),
            Some("DP 상태".into())
        );
    }
}
