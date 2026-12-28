pub mod snippets;

use crate::error::{AppError, AppResult};
use crate::models::{
    AppSettings, HotExitSession, Language, LoadedSourceFile, SidecarData, SnippetBundle,
};
use crate::storage::snippets::{
    load_bundle_from_dir, parse_vscode_snippets, snippet_file_path, snippet_key_to_scope,
};
use crate::toolchain::default_settings;
use std::path::{Path, PathBuf};
use uuid::Uuid;

#[derive(Clone)]
pub struct StorageService {
    data_dir: PathBuf,
}

impl StorageService {
    pub fn new(data_dir: PathBuf) -> AppResult<Self> {
        std::fs::create_dir_all(&data_dir)?;
        Ok(Self { data_dir })
    }

    pub fn default_app_data_dir() -> PathBuf {
        dirs::data_local_dir()
            .unwrap_or_else(std::env::temp_dir)
            .join("cp-editor")
    }

    fn settings_path(&self) -> PathBuf {
        self.data_dir.join("settings.json")
    }

    fn session_path(&self) -> PathBuf {
        self.data_dir.join("session.json")
    }

    fn snippets_dir(&self) -> PathBuf {
        self.data_dir.join("snippets")
    }

    pub fn load_snippets(&self) -> AppResult<SnippetBundle> {
        load_bundle_from_dir(&self.snippets_dir())
    }

    pub fn save_snippet_file(&self, key: &str, raw_jsonc: &str) -> AppResult<SnippetBundle> {
        let target = snippet_file_path(&self.snippets_dir(), key)?;
        // Validate syntax before persisting.
        let _ = parse_vscode_snippets(raw_jsonc, snippet_key_to_scope(key))?;
        atomic_write(&target, raw_jsonc.as_bytes())?;
        self.load_snippets()
    }

    pub fn import_snippet_file(&self, source_path: &Path, key: &str) -> AppResult<SnippetBundle> {
        let raw = std::fs::read_to_string(source_path)?;
        self.save_snippet_file(key, &raw)
    }

    pub fn load_settings(&self) -> AppResult<AppSettings> {
        let path = self.settings_path();
        if !path.exists() {
            return Ok(default_settings());
        }
        let raw = std::fs::read_to_string(&path)?;
        let mut loaded: AppSettings = serde_json::from_str(&raw).unwrap_or_else(|_| default_settings());

        // Ensure all three languages always have a valid profile and template.
        let defaults = default_settings();
        for (lang, prof) in defaults.profiles {
            loaded.profiles.entry(lang).or_insert(prof);
        }
        for (lang, tpl) in defaults.templates {
            loaded.templates.entry(lang).or_insert(tpl);
        }
        Ok(loaded)
    }

    pub fn save_settings(&self, settings: &AppSettings) -> AppResult<()> {
        let bytes = serde_json::to_vec_pretty(settings)?;
        atomic_write(&self.settings_path(), &bytes)
    }

    pub fn load_session(&self) -> AppResult<HotExitSession> {
        let path = self.session_path();
        if !path.exists() {
            return Ok(HotExitSession::default());
        }
        let raw = std::fs::read_to_string(&path)?;
        let session = serde_json::from_str(&raw).unwrap_or_default();
        Ok(session)
    }

    pub fn save_session(&self, session: &HotExitSession) -> AppResult<()> {
        let bytes = serde_json::to_vec_pretty(session)?;
        atomic_write(&self.session_path(), &bytes)
    }

    pub fn save_source_file(
        &self,
        file_path: &Path,
        code: &str,
        sidecar: Option<&SidecarData>,
    ) -> AppResult<()> {
        if let Some(parent) = file_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        atomic_write(file_path, code.as_bytes())?;

        if let Some(meta) = sidecar {
            let sidecar_path = sidecar_path_for(file_path);
            let bytes = serde_json::to_vec_pretty(meta)?;
            atomic_write(&sidecar_path, &bytes)?;
        }
        Ok(())
    }

    pub fn load_source_file(&self, file_path: &Path) -> AppResult<LoadedSourceFile> {
        if !file_path.exists() {
            return Err(AppError::Storage(format!(
                "File does not exist: {}",
                file_path.display()
            )));
        }

        let code = std::fs::read_to_string(file_path)?;
        let sidecar_path = sidecar_path_for(file_path);
        let sidecar: Option<SidecarData> = if sidecar_path.exists() {
            std::fs::read_to_string(&sidecar_path)
                .ok()
                .and_then(|raw| serde_json::from_str(&raw).ok())
        } else {
            None
        };

        let language = sidecar
            .as_ref()
            .map(|s| s.language)
            .unwrap_or_else(|| infer_language_from_path(file_path));

        let title = file_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled")
            .to_string();

        Ok(LoadedSourceFile {
            file_path: file_path.to_string_lossy().to_string(),
            title,
            language,
            code,
            sidecar,
        })
    }
}

pub fn sidecar_path_for(source_path: &Path) -> PathBuf {
    let mut os = source_path.as_os_str().to_os_string();
    os.push(".cp.json");
    PathBuf::from(os)
}

pub fn infer_language_from_path(path: &Path) -> Language {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("py") => Language::Python,
        Some("java") => Language::Java,
        _ => Language::Cpp,
    }
}

fn atomic_write(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::Storage("Invalid target path without parent".into()))?;
    std::fs::create_dir_all(parent)?;
    let tmp_name = format!(
        ".{}.tmp-{}",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file"),
        Uuid::new_v4()
    );
    let tmp_path = parent.join(tmp_name);
    std::fs::write(&tmp_path, bytes)?;
    if let Err(err) = std::fs::rename(&tmp_path, path) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(AppError::Io(err));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::types::{ProblemStatementCache, TabAiSession};
    use crate::models::{CheckerMode, TabSession, TestCaseInput};
    use tempfile::tempdir;

    #[test]
    fn hot_exit_session_roundtrip() {
        let dir = tempdir().unwrap();
        let storage = StorageService::new(dir.path().to_path_buf()).unwrap();

        let session = HotExitSession {
            active_tab_id: Some("t1".into()),
            tabs: vec![TabSession {
                id: "t1".into(),
                title: "A+B".into(),
                language: Language::Cpp,
                code: "int main() {}".into(),
                file_path: None,
                dirty: true,
                problem: None,
                checker: CheckerMode::TokenIgnoreWhitespace,
                test_cases: vec![TestCaseInput {
                    id: "c1".into(),
                    input: "1 2".into(),
                    expected: "3".into(),
                }],
                problem_statement: Some(ProblemStatementCache {
                    text: "A+B를 출력하시오.".into(),
                    source: "manual".into(),
                    status: "ready".into(),
                    source_url: None,
                    updated_at: 1234,
                }),
                ai_session: TabAiSession {
                    messages: vec![],
                    hint_level: 1,
                    solution_unlocked: false,
                },
                problem_id: None,
                platform: None,
                problem_status: None,
                problem_difficulty: None,
                problem_tags: vec![],
                code_by_language: std::collections::HashMap::new(),
                solution_verdicts: std::collections::HashMap::new(),
                note_markdown: None,
            }],
        };

        storage.save_session(&session).unwrap();
        let loaded = storage.load_session().unwrap();
        assert_eq!(loaded, session);
    }

    #[test]
    fn source_file_and_sidecar_roundtrip() {
        let dir = tempdir().unwrap();
        let storage = StorageService::new(dir.path().to_path_buf()).unwrap();
        let file = dir.path().join("solve.py");

        let sidecar = SidecarData {
            version: 1,
            language: Language::Python,
            problem: None,
            checker: CheckerMode::FloatingPoint { epsilon: 1e-6 },
            test_cases: vec![TestCaseInput {
                id: "tc1".into(),
                input: "5\n".into(),
                expected: "2.5\n".into(),
            }],
            problem_statement: Some(ProblemStatementCache {
                text: "문제 본문 캐시".into(),
                source: "fetched".into(),
                status: "ready".into(),
                source_url: Some("https://www.acmicpc.net/problem/1000".into()),
                updated_at: 42,
            }),
        };

        storage
            .save_source_file(&file, "print(2.5)\n", Some(&sidecar))
            .unwrap();
        let loaded = storage.load_source_file(&file).unwrap();
        assert_eq!(loaded.language, Language::Python);
        assert_eq!(loaded.code, "print(2.5)\n");
        assert_eq!(loaded.sidecar.unwrap(), sidecar);
    }

    #[test]
    fn legacy_sidecar_and_session_deserialize_with_defaults() {
        let legacy_sidecar = r#"{
            "version": 1,
            "language": "cpp",
            "problem": null,
            "checker": { "type": "tokenIgnoreWhitespace" },
            "testCases": []
        }"#;
        let parsed: SidecarData = serde_json::from_str(legacy_sidecar).unwrap();
        assert!(parsed.problem_statement.is_none());

        let legacy_session = r#"{
            "activeTabId": "t1",
            "tabs": [{
                "id": "t1",
                "title": "scratch.cpp",
                "language": "cpp",
                "code": "",
                "filePath": null,
                "dirty": false,
                "problem": null,
                "checker": { "type": "tokenIgnoreWhitespace" },
                "testCases": []
            }]
        }"#;
        let session: HotExitSession = serde_json::from_str(legacy_session).unwrap();
        assert_eq!(session.tabs.len(), 1);
        assert!(session.tabs[0].problem_statement.is_none());
        assert_eq!(session.tabs[0].ai_session.hint_level, 0);
    }
}
