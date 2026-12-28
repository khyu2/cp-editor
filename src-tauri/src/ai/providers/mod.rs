pub mod cli;
pub mod http;
pub mod ollama;

use crate::ai::types::AiProviderId;
use crate::error::AppResult;
use tokio::sync::watch;

#[derive(Debug, Clone)]
pub struct PromptTurn {
    pub role: String, // "user" | "assistant"
    pub content: String,
}

#[derive(Debug, Clone)]
pub struct BuiltPrompt {
    pub system: String,
    pub turns: Vec<PromptTurn>,
    pub max_output_tokens: u32,
}

impl BuiltPrompt {
    /// Formats system instructions and conversation turns into a single compact prompt
    /// for CLI backends that take one prompt via stdin.
    pub fn to_single_prompt(&self) -> String {
        let mut out = String::new();
        out.push_str("<sys>\n");
        out.push_str(&self.system);
        out.push_str("\n</sys>\n");

        if self.turns.len() > 1 {
            out.push_str("<hist>\n");
            for turn in &self.turns[..self.turns.len() - 1] {
                let tag = if turn.role == "assistant" { "A" } else { "U" };
                out.push_str(&format!("[{tag}] {}\n", turn.content));
            }
            out.push_str("</hist>\n");
        }

        if let Some(last) = self.turns.last() {
            out.push_str("<req>\n");
            out.push_str(&last.content);
            out.push_str("\n</req>\n");
        }
        out
    }
}

pub type DeltaCallback = Box<dyn FnMut(String) + Send>;

pub struct StreamRunTarget {
    pub provider_id: AiProviderId,
    pub model: String,
    pub binary_path: Option<String>,
    pub api_key: Option<String>,
    pub ollama_base_url: String,
}

pub async fn execute_stream(
    target: &StreamRunTarget,
    prompt: &BuiltPrompt,
    cancel_rx: watch::Receiver<bool>,
    on_delta: DeltaCallback,
) -> AppResult<()> {
    match target.provider_id {
        AiProviderId::AgyCli | AiProviderId::ClaudeCli | AiProviderId::CodexCli => {
            cli::stream_cli(target, prompt, cancel_rx, on_delta).await
        }
        AiProviderId::Ollama => ollama::stream_ollama(target, prompt, cancel_rx, on_delta).await,
        AiProviderId::GeminiApi
        | AiProviderId::Openrouter
        | AiProviderId::OpenaiApi
        | AiProviderId::AnthropicApi => http::stream_http(target, prompt, cancel_rx, on_delta).await,
    }
}
