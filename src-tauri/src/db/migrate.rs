use crate::db::types::{CreateProblemInput, ProblemStatus};
use crate::db::ProblemDbService;
use crate::error::AppResult;
use crate::storage::StorageService;

const MIGRATION_KEY: &str = "session_migrated_v1";

/// One-time migration: moves any existing `session.json` tabs that already have
/// `problem` metadata (and no `problem_id` yet) into SQLite and links their `problem_id`.
pub fn migrate_legacy_session_once(db: &ProblemDbService, storage: &StorageService) -> AppResult<usize> {
    if db.get_meta(MIGRATION_KEY)?.as_deref() == Some("done") {
        return Ok(0);
    }

    let mut session = storage.load_session()?;
    let mut migrated = 0usize;

    for tab in &mut session.tabs {
        if tab.problem_id.is_some() {
            continue;
        }
        let Some(meta) = &tab.problem else {
            continue;
        };

        let existing = meta
            .url
            .as_deref()
            .map(str::trim)
            .filter(|u| !u.is_empty())
            .and_then(|u| db.find_problem_by_url(u).ok().flatten());

        let record = if let Some(found) = existing {
            found
        } else {
            db.create_problem(CreateProblemInput {
                title: meta.name.clone(),
                url: meta.url.clone(),
                group_name: meta.group.clone(),
                difficulty: None,
                status: Some(ProblemStatus::Solving),
                tags: vec![],
                language: tab.language,
                code: tab.code.clone(),
                code_by_language: None,
                note_markdown: tab.note_markdown.clone(),
                time_limit_ms: meta.time_limit_ms,
                memory_limit_mb: meta.memory_limit_mb,
                checker: tab.checker.clone(),
                test_cases: tab.test_cases.clone(),
                problem_statement: tab.problem_statement.clone(),
                ai_session: Some(tab.ai_session.clone()),
            })?
        };

        tab.problem_id = Some(record.id.clone());
        tab.platform = Some(record.platform);
        tab.problem_status = Some(record.status);
        migrated += 1;
    }

    if migrated > 0 {
        let _ = storage.save_session(&session);
    }
    db.set_meta(MIGRATION_KEY, "done")?;
    Ok(migrated)
}
