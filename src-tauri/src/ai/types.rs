use crate::models::{Diagnostic, Language, ProblemMeta, Verdict};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiProviderId {
    #[serde(alias = "gemini_cli")]
    AgyCli,
    ClaudeCli,
    CodexCli,
    Ollama,
    GeminiApi,
    Openrouter,
    OpenaiApi,
    AnthropicApi,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AiProviderKind {
    Cli,
    Local,
    Api,
}

impl AiProviderId {
    /// Priority order used when `selection_mode == Auto`.
    pub fn all_priority() -> &'static [AiProviderId] {
        &[
            AiProviderId::AgyCli,
            AiProviderId::ClaudeCli,
            AiProviderId::CodexCli,
            AiProviderId::Ollama,
            AiProviderId::GeminiApi,
            AiProviderId::Openrouter,
            AiProviderId::OpenaiApi,
            AiProviderId::AnthropicApi,
        ]
    }

    pub fn kind(self) -> AiProviderKind {
        match self {
            AiProviderId::AgyCli | AiProviderId::ClaudeCli | AiProviderId::CodexCli => {
                AiProviderKind::Cli
            }
            AiProviderId::Ollama => AiProviderKind::Local,
            AiProviderId::GeminiApi
            | AiProviderId::Openrouter
            | AiProviderId::OpenaiApi
            | AiProviderId::AnthropicApi => AiProviderKind::Api,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            AiProviderId::AgyCli => "Antigravity CLI (agy)",
            AiProviderId::ClaudeCli => "Claude CLI",
            AiProviderId::CodexCli => "Codex CLI",
            AiProviderId::Ollama => "Ollama (Local)",
            AiProviderId::GeminiApi => "Gemini API",
            AiProviderId::Openrouter => "OpenRouter",
            AiProviderId::OpenaiApi => "OpenAI API",
            AiProviderId::AnthropicApi => "Anthropic API",
        }
    }

    pub fn storage_key(self) -> &'static str {
        match self {
            AiProviderId::AgyCli => "agy_cli",
            AiProviderId::ClaudeCli => "claude_cli",
            AiProviderId::CodexCli => "codex_cli",
            AiProviderId::Ollama => "ollama",
            AiProviderId::GeminiApi => "gemini_api",
            AiProviderId::Openrouter => "openrouter",
            AiProviderId::OpenaiApi => "openai_api",
            AiProviderId::AnthropicApi => "anthropic_api",
        }
    }

    pub fn env_var_name(self) -> Option<&'static str> {
        match self {
            AiProviderId::GeminiApi => Some("GEMINI_API_KEY"),
            AiProviderId::Openrouter => Some("OPENROUTER_API_KEY"),
            AiProviderId::OpenaiApi => Some("OPENAI_API_KEY"),
            AiProviderId::AnthropicApi => Some("ANTHROPIC_API_KEY"),
            _ => None,
        }
    }

    pub fn cli_binary_name(self) -> Option<&'static str> {
        match self {
            AiProviderId::AgyCli => Some("agy"),
            AiProviderId::ClaudeCli => Some("claude"),
            AiProviderId::CodexCli => Some("codex"),
            _ => None,
        }
    }

    pub fn default_model(self) -> &'static str {
        match self {
            AiProviderId::AgyCli | AiProviderId::ClaudeCli | AiProviderId::CodexCli => "default",
            AiProviderId::Ollama => "qwen2.5-coder",
            AiProviderId::GeminiApi => "gemini-2.5-flash",
            AiProviderId::Openrouter => "google/gemini-2.5-flash",
            AiProviderId::OpenaiApi => "gpt-4.1-mini",
            AiProviderId::AnthropicApi => "claude-sonnet-4-20250514",
        }
    }

    pub fn suggested_models(self) -> Vec<String> {
        match self {
            AiProviderId::AgyCli => vec![
                "default".into(),
                "gemini-4-neon-medium".into(),
                "gemini-4-neon-high".into(),
                "gemini-4-carbon-medium".into(),
                "claude-sonnet-5-5-medium".into(),
            ],
            AiProviderId::ClaudeCli => vec!["default".into(), "sonnet".into(), "haiku".into()],
            AiProviderId::CodexCli => vec!["default".into()],
            AiProviderId::Ollama => vec![],
            AiProviderId::GeminiApi => vec![
                "gemini-2.5-flash".into(),
                "gemini-2.5-pro".into(),
                "gemini-2.0-flash".into(),
            ],
            AiProviderId::Openrouter => vec![
                "google/gemini-2.5-flash".into(),
                "deepseek/deepseek-chat-v3-0324:free".into(),
                "qwen/qwen-2.5-coder-32b-instruct:free".into(),
                "anthropic/claude-3.5-sonnet".into(),
            ],
            AiProviderId::OpenaiApi => vec![
                "gpt-4.1-mini".into(),
                "gpt-4.1".into(),
                "o4-mini".into(),
            ],
            AiProviderId::AnthropicApi => vec![
                "claude-sonnet-4-20250514".into(),
                "claude-3-5-haiku-latest".into(),
            ],
        }
    }

    pub fn login_command_hint(self) -> Option<&'static str> {
        match self {
            AiProviderId::AgyCli => Some("agy login"),
            AiProviderId::ClaudeCli => Some("claude auth login"),
            AiProviderId::CodexCli => Some("codex login"),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AiSelectionMode {
    #[default]
    Auto,
    Manual,
}

fn default_ollama_base_url() -> String {
    "http://127.0.0.1:11434".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiModelOption {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettings {
    #[serde(default)]
    pub selection_mode: AiSelectionMode,
    #[serde(default)]
    pub selected_provider_id: Option<AiProviderId>,
    #[serde(default)]
    pub selected_model: Option<String>,
    #[serde(default)]
    pub preferred_models: HashMap<AiProviderId, String>,
    #[serde(default)]
    pub auto_explain_on_error: bool,
    #[serde(default = "default_ollama_base_url")]
    pub ollama_base_url: String,
    #[serde(default)]
    pub custom_cli_paths: HashMap<AiProviderId, String>,
}

impl Default for AiSettings {
    fn default() -> Self {
        Self {
            selection_mode: AiSelectionMode::Auto,
            selected_provider_id: None,
            selected_model: None,
            preferred_models: HashMap::new(),
            auto_explain_on_error: false,
            ollama_base_url: default_ollama_base_url(),
            custom_cli_paths: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiProviderStatusKind {
    Ready,
    NeedsLogin,
    NeedsKey,
    NoModels,
    NotInstalled,
    Unavailable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AiKeySource {
    Keychain,
    Env,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderInfo {
    pub id: AiProviderId,
    pub kind: AiProviderKind,
    pub label: String,
    pub status: AiProviderStatusKind,
    pub detail: String,
    pub binary_path: Option<String>,
    pub available_models: Vec<String>,
    #[serde(default)]
    pub model_options: Vec<AiModelOption>,
    pub default_model: String,
    pub key_source: Option<AiKeySource>,
    pub has_stored_key: bool,
    pub login_command: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiDetectionSnapshot {
    pub providers: Vec<AiProviderInfo>,
    pub active_provider_id: Option<AiProviderId>,
    pub active_provider_label: Option<String>,
    pub active_model: Option<String>,
    pub selection_mode: AiSelectionMode,
    pub keyring_available: bool,
    pub checked_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProblemStatementCache {
    pub text: String,
    /// "fetched" | "manual"
    pub source: String,
    /// "ready" | "manual_required" | "empty"
    pub status: String,
    #[serde(default)]
    pub source_url: Option<String>,
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProblemStatementFetchResult {
    /// "ready" | "manual_required" | "error"
    pub status: String,
    pub text: Option<String>,
    pub message: String,
    pub source_url: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiActionKind {
    ExplainSyntaxError,
    ProblemHint,
    DebugFailure,
    ReviewCode,
    RevealSolution,
    SummarizeNote,
    FreeChat,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatMessage {
    pub id: String,
    /// "user" | "assistant"
    pub role: String,
    pub action: AiActionKind,
    pub content: String,
    #[serde(default)]
    pub hint_level: Option<u8>,
    #[serde(default)]
    pub provider_label: Option<String>,
    #[serde(default)]
    pub created_at: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabAiSession {
    #[serde(default)]
    pub messages: Vec<AiChatMessage>,
    #[serde(default)]
    pub hint_level: u8,
    #[serde(default)]
    pub solution_unlocked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSelectedRange {
    pub start_line: u32,
    pub end_line: u32,
    pub code: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCaseContext {
    pub index: usize,
    pub case_id: String,
    pub input: String,
    pub expected: String,
    #[serde(default)]
    pub verdict: Option<Verdict>,
    #[serde(default)]
    pub time_ms: Option<u64>,
    #[serde(default)]
    pub memory_kb: Option<u64>,
    #[serde(default)]
    pub stdout: Option<String>,
    #[serde(default)]
    pub stderr: Option<String>,
    #[serde(default)]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatRequest {
    pub request_id: String,
    pub tab_id: String,
    pub action: AiActionKind,
    pub user_message: String,
    pub language: Language,
    pub code: String,
    #[serde(default)]
    pub selection: Option<AiSelectedRange>,
    #[serde(default)]
    pub problem: Option<ProblemMeta>,
    #[serde(default)]
    pub problem_statement: Option<String>,
    #[serde(default)]
    pub diagnostics: Vec<Diagnostic>,
    #[serde(default)]
    pub compile_stderr: Option<String>,
    #[serde(default)]
    pub cases: Vec<AiCaseContext>,
    #[serde(default)]
    pub focus_case_id: Option<String>,
    #[serde(default)]
    pub hint_level: u8,
    #[serde(default)]
    pub solution_unlocked: bool,
    #[serde(default)]
    pub history: Vec<AiChatMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChunkEvent {
    pub request_id: String,
    pub tab_id: String,
    pub delta: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiDoneEvent {
    pub request_id: String,
    pub tab_id: String,
    pub provider_id: AiProviderId,
    pub provider_label: String,
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiErrorEvent {
    pub request_id: String,
    pub tab_id: String,
    pub message: String,
}
