use crate::ai::types::{ProblemStatementCache, TabAiSession};
use crate::models::{CheckerMode, Language, TestCaseInput, Verdict};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProblemStatus {
    #[default]
    Todo,
    Solving,
    Solved,
    Review,
}

impl ProblemStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            ProblemStatus::Todo => "todo",
            ProblemStatus::Solving => "solving",
            ProblemStatus::Solved => "solved",
            ProblemStatus::Review => "review",
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "solving" => ProblemStatus::Solving,
            "solved" => ProblemStatus::Solved,
            "review" => ProblemStatus::Review,
            _ => ProblemStatus::Todo,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProblemPlatform {
    Boj,
    Codeforces,
    Atcoder,
    Programmers,
    Leetcode,
    #[default]
    Custom,
}

impl ProblemPlatform {
    pub fn as_str(self) -> &'static str {
        match self {
            ProblemPlatform::Boj => "boj",
            ProblemPlatform::Codeforces => "codeforces",
            ProblemPlatform::Atcoder => "atcoder",
            ProblemPlatform::Programmers => "programmers",
            ProblemPlatform::Leetcode => "leetcode",
            ProblemPlatform::Custom => "custom",
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "boj" => ProblemPlatform::Boj,
            "codeforces" => ProblemPlatform::Codeforces,
            "atcoder" => ProblemPlatform::Atcoder,
            "programmers" => ProblemPlatform::Programmers,
            "leetcode" => ProblemPlatform::Leetcode,
            _ => ProblemPlatform::Custom,
        }
    }
}

pub fn infer_platform(url: Option<&str>, group: Option<&str>) -> ProblemPlatform {
    let combined = format!(
        "{} {}",
        url.unwrap_or("").to_ascii_lowercase(),
        group.unwrap_or("").to_ascii_lowercase()
    );
    if combined.contains("acmicpc.net") || combined.contains("baekjoon") || combined.contains("boj") {
        ProblemPlatform::Boj
    } else if combined.contains("codeforces.com") || combined.contains("codeforces") {
        ProblemPlatform::Codeforces
    } else if combined.contains("atcoder.jp") || combined.contains("atcoder") {
        ProblemPlatform::Atcoder
    } else if combined.contains("programmers.co.kr") || combined.contains("programmers") {
        ProblemPlatform::Programmers
    } else if combined.contains("leetcode.com") || combined.contains("leetcode") {
        ProblemPlatform::Leetcode
    } else {
        ProblemPlatform::Custom
    }
}

pub fn language_from_str_lossy(s: &str) -> Language {
    match s.trim().to_ascii_lowercase().as_str() {
        "python" | "py" => Language::Python,
        "java" => Language::Java,
        _ => Language::Cpp,
    }
}

pub fn verdict_to_str(v: Verdict) -> &'static str {
    match v {
        Verdict::Pending => "PENDING",
        Verdict::Running => "RUNNING",
        Verdict::Ac => "AC",
        Verdict::Wa => "WA",
        Verdict::Tle => "TLE",
        Verdict::Mle => "MLE",
        Verdict::Re => "RE",
        Verdict::Ole => "OLE",
        Verdict::Ce => "CE",
        Verdict::Killed => "KILLED",
    }
}

pub fn verdict_from_str(s: &str) -> Option<Verdict> {
    match s.trim().to_ascii_uppercase().as_str() {
        "PENDING" => Some(Verdict::Pending),
        "RUNNING" => Some(Verdict::Running),
        "AC" => Some(Verdict::Ac),
        "WA" => Some(Verdict::Wa),
        "TLE" => Some(Verdict::Tle),
        "MLE" => Some(Verdict::Mle),
        "RE" => Some(Verdict::Re),
        "OLE" => Some(Verdict::Ole),
        "CE" => Some(Verdict::Ce),
        "KILLED" => Some(Verdict::Killed),
        _ => None,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProblemSolutionRecord {
    pub language: Language,
    pub code: String,
    #[serde(default)]
    pub last_verdict: Option<Verdict>,
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProblemSummary {
    pub id: String,
    pub title: String,
    pub platform: ProblemPlatform,
    pub group_name: Option<String>,
    pub url: Option<String>,
    pub status: ProblemStatus,
    pub difficulty: Option<String>,
    pub active_language: Language,
    pub tags: Vec<String>,
    pub languages: Vec<Language>,
    pub solution_verdicts: HashMap<Language, Verdict>,
    pub has_note: bool,
    pub created_at: u64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProblemRecord {
    pub id: String,
    pub title: String,
    pub platform: ProblemPlatform,
    pub group_name: Option<String>,
    pub url: Option<String>,
    pub status: ProblemStatus,
    pub difficulty: Option<String>,
    pub time_limit_ms: u64,
    pub memory_limit_mb: u64,
    pub checker: CheckerMode,
    pub active_language: Language,
    #[serde(default)]
    pub problem_statement: Option<ProblemStatementCache>,
    #[serde(default)]
    pub note_markdown: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub solutions: HashMap<Language, ProblemSolutionRecord>,
    #[serde(default)]
    pub test_cases: Vec<TestCaseInput>,
    #[serde(default)]
    pub ai_session: TabAiSession,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProblemListFilter {
    #[serde(default)]
    pub query: Option<String>,
    #[serde(default)]
    pub status: Option<ProblemStatus>,
    #[serde(default)]
    pub platform: Option<ProblemPlatform>,
    #[serde(default)]
    pub tag: Option<String>,
    #[serde(default)]
    pub language: Option<Language>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagCount {
    pub tag: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateProblemInput {
    pub title: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub group_name: Option<String>,
    #[serde(default)]
    pub difficulty: Option<String>,
    #[serde(default)]
    pub status: Option<ProblemStatus>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub language: Language,
    pub code: String,
    #[serde(default)]
    pub code_by_language: Option<HashMap<Language, String>>,
    #[serde(default)]
    pub note_markdown: Option<String>,
    pub time_limit_ms: u64,
    pub memory_limit_mb: u64,
    pub checker: CheckerMode,
    #[serde(default)]
    pub test_cases: Vec<TestCaseInput>,
    #[serde(default)]
    pub problem_statement: Option<ProblemStatementCache>,
    #[serde(default)]
    pub ai_session: Option<TabAiSession>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertCompanionResult {
    pub record: ProblemRecord,
    pub created: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProblemsResult {
    pub exported_count: usize,
    pub target_dir: String,
    pub paths: Vec<String>,
}
