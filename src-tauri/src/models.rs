use crate::ai::types::{AiSettings, ProblemStatementCache, TabAiSession};
use crate::db::types::{ProblemPlatform, ProblemStatus};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    Cpp,
    Python,
    Java,
}

impl Language {
    pub fn file_extension(&self) -> &'static str {
        match self {
            Language::Cpp => "cpp",
            Language::Python => "py",
            Language::Java => "java",
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Language::Cpp => "cpp",
            Language::Python => "python",
            Language::Java => "java",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    Dark,
    Light,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiagnosticSeverity {
    Error,
    Warning,
    Info,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub line: u32,
    pub column: Option<u32>,
    #[serde(default)]
    pub end_line: Option<u32>,
    #[serde(default)]
    pub end_column: Option<u32>,
    pub severity: DiagnosticSeverity,
    pub message: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum CheckerMode {
    #[default]
    TokenIgnoreWhitespace,
    FloatingPoint { epsilon: f64 },
    Exact,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Verdict {
    Pending,
    Running,
    Ac,
    Wa,
    Tle,
    Mle,
    Re,
    Ole,
    Ce,
    Killed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewText {
    pub text: String,
    pub truncated: bool,
    pub total_bytes: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiffOp {
    Equal,
    Delete,
    Insert,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub op: DiffOp,
    pub old_line: Option<usize>,
    pub new_line: Option<usize>,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompileOutcome {
    pub success: bool,
    pub elapsed_ms: u64,
    pub stderr: String,
    pub diagnostics: Vec<Diagnostic>,
    #[serde(default)]
    pub cache_hit: bool,
    #[serde(default)]
    pub pch_used: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaseRunResult {
    pub case_id: String,
    pub verdict: Verdict,
    pub time_ms: u64,
    pub memory_kb: Option<u64>,
    pub exit_code: Option<i32>,
    pub stdout: PreviewText,
    pub stderr: PreviewText,
    pub diff: Vec<DiffLine>,
    pub message: Option<String>,
    #[serde(default)]
    pub output_ref_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestCaseInput {
    pub id: String,
    pub input: String,
    pub expected: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageProfile {
    pub label: String,
    pub compiler_path: String,
    pub runtime_path: Option<String>,
    pub compile_flags: Vec<String>,
    pub run_flags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    pub run_id: String,
    pub tab_id: String,
    pub language: Language,
    pub code: String,
    pub cases: Vec<TestCaseInput>,
    pub time_limit_ms: u64,
    pub memory_limit_mb: u64,
    pub checker: CheckerMode,
    pub ole_limit_bytes: Option<usize>,
    pub max_concurrency: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunCompileEvent {
    pub run_id: String,
    pub tab_id: String,
    pub outcome: CompileOutcome,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunCaseStartEvent {
    pub run_id: String,
    pub tab_id: String,
    pub case_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunCaseFinishEvent {
    pub run_id: String,
    pub tab_id: String,
    pub result: CaseRunResult,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunCompletedEvent {
    pub run_id: String,
    pub tab_id: String,
    pub cancelled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProblemMeta {
    pub name: String,
    pub group: Option<String>,
    pub url: Option<String>,
    pub time_limit_ms: u64,
    pub memory_limit_mb: u64,
    pub batch_id: Option<String>,
    pub batch_size: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabSession {
    pub id: String,
    pub title: String,
    pub language: Language,
    pub code: String,
    pub file_path: Option<String>,
    pub dirty: bool,
    pub problem: Option<ProblemMeta>,
    pub checker: CheckerMode,
    pub test_cases: Vec<TestCaseInput>,
    #[serde(default)]
    pub problem_statement: Option<ProblemStatementCache>,
    #[serde(default)]
    pub ai_session: TabAiSession,
    #[serde(default)]
    pub problem_id: Option<String>,
    #[serde(default)]
    pub platform: Option<ProblemPlatform>,
    #[serde(default)]
    pub problem_status: Option<ProblemStatus>,
    #[serde(default)]
    pub problem_difficulty: Option<String>,
    #[serde(default)]
    pub problem_tags: Vec<String>,
    #[serde(default)]
    pub code_by_language: HashMap<Language, String>,
    #[serde(default)]
    pub solution_verdicts: HashMap<Language, Verdict>,
    #[serde(default)]
    pub note_markdown: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotExitSession {
    pub active_tab_id: Option<String>,
    pub tabs: Vec<TabSession>,
}

fn default_true() -> bool {
    true
}

fn default_font_family() -> String {
    "Cascadia Mono".to_string()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub theme: ThemeMode,
    pub companion_port: u16,
    pub default_time_limit_ms: u64,
    pub default_memory_limit_mb: u64,
    pub ole_limit_kb: usize,
    pub max_concurrency: usize,
    pub font_size: u16,
    #[serde(default = "default_font_family")]
    pub font_family: String,
    #[serde(default)]
    pub vim_mode: bool,
    #[serde(default = "default_true")]
    pub binary_cache_enabled: bool,
    #[serde(default = "default_true")]
    pub cpp_pch_enabled: bool,
    #[serde(default = "default_true")]
    pub cpp_lsp_enabled: bool,
    #[serde(default)]
    pub clangd_path: Option<String>,
    #[serde(default)]
    pub format_on_save: bool,
    #[serde(default = "default_true")]
    pub strip_local_on_copy: bool,
    #[serde(default = "default_true")]
    pub java_force_main_on_copy: bool,
    pub profiles: HashMap<Language, LanguageProfile>,
    pub templates: HashMap<Language, String>,
    #[serde(default)]
    pub ai: AiSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedToolchains {
    pub cpp: Vec<String>,
    pub python: Vec<String>,
    pub javac: Vec<String>,
    pub java: Vec<String>,
    pub recommended: HashMap<Language, LanguageProfile>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionTest {
    pub input: String,
    pub output: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionProblemPayload {
    pub name: String,
    pub group: String,
    pub url: String,
    pub time_limit_ms: u64,
    pub memory_limit_mb: u64,
    pub batch_id: Option<String>,
    pub batch_size: Option<usize>,
    pub tests: Vec<CompanionTest>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarData {
    pub version: u32,
    pub language: Language,
    pub problem: Option<ProblemMeta>,
    pub checker: CheckerMode,
    pub test_cases: Vec<TestCaseInput>,
    #[serde(default)]
    pub problem_statement: Option<ProblemStatementCache>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedSourceFile {
    pub file_path: String,
    pub title: String,
    pub language: Language,
    pub code: String,
    pub sidecar: Option<SidecarData>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionStatus {
    pub running: bool,
    pub port: u16,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OutputStreamKind {
    Stdout,
    Stderr,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputChunk {
    pub text: String,
    pub offset_bytes: usize,
    pub next_offset_bytes: usize,
    pub total_bytes: usize,
    pub has_more: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PchStatusInfo {
    pub state: String, // "ready" | "available" | "unsupported" | "disabled"
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildCacheStats {
    pub entry_count: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmissionCopyResult {
    pub code: String,
    pub stripped_blocks: usize,
    pub renamed_java_class: Option<String>,
    pub java_constructor_warning: bool,
    pub char_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeSnippet {
    pub name: String,
    pub prefixes: Vec<String>,
    pub body: String,
    pub description: Option<String>,
    pub scope: Vec<Language>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnippetBundle {
    pub snippets: Vec<CodeSnippet>,
    pub raw_files: HashMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspStatusInfo {
    /// "idle" | "downloading" | "starting" | "ready" | "fallback" | "disabled"
    pub state: String,
    /// "custom" | "managed" | "system" | null
    pub source: Option<String>,
    pub binary_path: Option<String>,
    pub managed_installed: bool,
    pub progress_percent: Option<u8>,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspDiagnosticsEvent {
    pub tab_id: String,
    pub version: i32,
    pub source: String, // "clangd" | "fallback"
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspCompletionItem {
    pub label: String,
    pub kind: String,
    pub detail: Option<String>,
    pub documentation: Option<String>,
    pub insert_text: String,
    pub is_snippet: bool,
    pub filter_text: Option<String>,
    pub sort_text: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspHoverResult {
    pub contents: String,
    pub start_line: Option<u32>,
    pub start_col: Option<u32>,
    pub end_line: Option<u32>,
    pub end_col: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspSignatureParam {
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspSignatureInfo {
    pub label: String,
    pub documentation: Option<String>,
    pub parameters: Vec<LspSignatureParam>,
    pub active_parameter: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspSignatureHelpResult {
    pub signatures: Vec<LspSignatureInfo>,
    pub active_signature: u32,
    pub active_parameter: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspTextEdit {
    pub start_line: u32,
    pub start_col: u32,
    pub end_line: u32,
    pub end_col: u32,
    pub new_text: String,
}
