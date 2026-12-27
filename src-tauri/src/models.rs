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
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotExitSession {
    pub active_tab_id: Option<String>,
    pub tabs: Vec<TabSession>,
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
    pub profiles: HashMap<Language, LanguageProfile>,
    pub templates: HashMap<Language, String>,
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
