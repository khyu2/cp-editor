pub mod export;
pub mod migrate;
pub mod schema;
pub mod types;

use crate::ai::types::{AiActionKind, AiChatMessage, ProblemStatementCache, TabAiSession};
use crate::db::types::{
    infer_platform, language_from_str_lossy, verdict_from_str, verdict_to_str, CreateProblemInput,
    ExportProblemsResult, ProblemListFilter, ProblemPlatform, ProblemRecord,
    ProblemSolutionRecord, ProblemStatus, ProblemSummary, TagCount, UpsertCompanionResult,
};
use crate::error::{AppError, AppResult};
use crate::models::{CheckerMode, CompanionProblemPayload, Language, TestCaseInput};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

const MAX_STORED_AI_MESSAGES: usize = 40;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn normalize_tags(tags: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for raw in tags {
        let cleaned = raw.trim().trim_start_matches('#').trim().to_string();
        if cleaned.is_empty() {
            continue;
        }
        if !out
            .iter()
            .any(|existing: &String| existing.eq_ignore_ascii_case(&cleaned))
        {
            out.push(cleaned);
        }
    }
    out
}

fn sanitize_fts_query(raw: &str) -> Option<String> {
    let tokens: Vec<String> = raw
        .split_whitespace()
        .map(|tok| {
            let escaped = tok.replace('"', "\"\"");
            format!("\"{escaped}\"*")
        })
        .collect();
    if tokens.is_empty() {
        None
    } else {
        Some(tokens.join(" "))
    }
}

fn sync_fts_row(tx: &Transaction<'_>, problem_id: &str) -> AppResult<()> {
    tx.execute(
        "DELETE FROM problems_fts WHERE problem_id = ?1",
        params![problem_id],
    )
    .map_err(|e| AppError::Db(format!("FTS 삭제 실패: {e}")))?;

    let row: Option<(String, String, Option<String>)> = tx
        .query_row(
            "SELECT title, note_markdown, statement_text FROM problems WHERE id = ?1",
            params![problem_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(|e| AppError::Db(format!("FTS 대상 조회 실패: {e}")))?;

    let Some((title, note_markdown, statement_text)) = row else {
        return Ok(());
    };

    let mut tag_stmt = tx
        .prepare("SELECT tag FROM problem_tags WHERE problem_id = ?1 ORDER BY tag")
        .map_err(|e| AppError::Db(e.to_string()))?;
    let tags: Vec<String> = tag_stmt
        .query_map(params![problem_id], |r| r.get(0))
        .map_err(|e| AppError::Db(e.to_string()))?
        .filter_map(Result::ok)
        .collect();
    drop(tag_stmt);

    let mut sol_stmt = tx
        .prepare("SELECT code FROM problem_solutions WHERE problem_id = ?1")
        .map_err(|e| AppError::Db(e.to_string()))?;
    let codes: Vec<String> = sol_stmt
        .query_map(params![problem_id], |r| r.get(0))
        .map_err(|e| AppError::Db(e.to_string()))?
        .filter_map(Result::ok)
        .collect();
    drop(sol_stmt);

    tx.execute(
        "INSERT INTO problems_fts (problem_id, title, tags_text, note_markdown, statement_text, solutions_text)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            problem_id,
            title,
            tags.join(" "),
            note_markdown,
            statement_text.unwrap_or_default(),
            codes.join("\n"),
        ],
    )
    .map_err(|e| AppError::Db(format!("FTS 색인 실패: {e}")))?;

    Ok(())
}

fn load_problem_record(conn: &Connection, problem_id: &str) -> AppResult<Option<ProblemRecord>> {
    let base = conn
        .query_row(
            "SELECT id, title, platform, group_name, url, status, difficulty,
                    time_limit_ms, memory_limit_mb, checker_json, active_language,
                    statement_text, statement_source, statement_status,
                    note_markdown, ai_hint_level, ai_solution_unlocked, created_at, updated_at
             FROM problems WHERE id = ?1",
            params![problem_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, Option<String>>(6)?,
                    r.get::<_, i64>(7)?,
                    r.get::<_, i64>(8)?,
                    r.get::<_, String>(9)?,
                    r.get::<_, String>(10)?,
                    r.get::<_, Option<String>>(11)?,
                    r.get::<_, Option<String>>(12)?,
                    r.get::<_, Option<String>>(13)?,
                    r.get::<_, String>(14)?,
                    r.get::<_, i64>(15)?,
                    r.get::<_, i64>(16)?,
                    r.get::<_, i64>(17)?,
                    r.get::<_, i64>(18)?,
                ))
            },
        )
        .optional()
        .map_err(|e| AppError::Db(format!("문제 조회 실패: {e}")))?;

    let Some((
        id,
        title,
        platform_str,
        group_name,
        url,
        status_str,
        difficulty,
        time_limit_ms,
        memory_limit_mb,
        checker_json,
        active_lang_str,
        statement_text,
        statement_source,
        statement_status,
        note_markdown,
        ai_hint_level,
        ai_solution_unlocked,
        created_at,
        updated_at,
    )) = base
    else {
        return Ok(None);
    };

    let checker: CheckerMode =
        serde_json::from_str(&checker_json).unwrap_or(CheckerMode::TokenIgnoreWhitespace);

    let problem_statement = match (statement_text, statement_status) {
        (Some(text), Some(status)) if !text.is_empty() || status == "manual_required" => {
            Some(ProblemStatementCache {
                text,
                source: statement_source.unwrap_or_else(|| "manual".into()),
                status,
                source_url: url.clone(),
                updated_at: updated_at.max(0) as u64,
            })
        }
        (Some(text), None) if !text.is_empty() => Some(ProblemStatementCache {
            text,
            source: statement_source.unwrap_or_else(|| "manual".into()),
            status: "ready".into(),
            source_url: url.clone(),
            updated_at: updated_at.max(0) as u64,
        }),
        _ => None,
    };

    // Solutions
    let mut solutions = HashMap::new();
    let mut sol_stmt = conn
        .prepare(
            "SELECT language, code, last_verdict, updated_at
             FROM problem_solutions WHERE problem_id = ?1",
        )
        .map_err(|e| AppError::Db(e.to_string()))?;
    let sol_rows = sol_stmt
        .query_map(params![&id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, i64>(3)?,
            ))
        })
        .map_err(|e| AppError::Db(e.to_string()))?;
    for row in sol_rows.flatten() {
        let lang = language_from_str_lossy(&row.0);
        solutions.insert(
            lang,
            ProblemSolutionRecord {
                language: lang,
                code: row.1,
                last_verdict: row.2.as_deref().and_then(verdict_from_str),
                updated_at: row.3.max(0) as u64,
            },
        );
    }

    // Test cases
    let mut tc_stmt = conn
        .prepare(
            "SELECT id, input, expected
             FROM problem_test_cases WHERE problem_id = ?1 ORDER BY position ASC",
        )
        .map_err(|e| AppError::Db(e.to_string()))?;
    let test_cases: Vec<TestCaseInput> = tc_stmt
        .query_map(params![&id], |r| {
            Ok(TestCaseInput {
                id: r.get(0)?,
                input: r.get(1)?,
                expected: r.get(2)?,
            })
        })
        .map_err(|e| AppError::Db(e.to_string()))?
        .filter_map(Result::ok)
        .collect();

    // Tags
    let mut tag_stmt = conn
        .prepare("SELECT tag FROM problem_tags WHERE problem_id = ?1 ORDER BY tag ASC")
        .map_err(|e| AppError::Db(e.to_string()))?;
    let tags: Vec<String> = tag_stmt
        .query_map(params![&id], |r| r.get(0))
        .map_err(|e| AppError::Db(e.to_string()))?
        .filter_map(Result::ok)
        .collect();

    // AI messages
    let mut ai_stmt = conn
        .prepare(
            "SELECT id, role, action, content, hint_level, provider_label, created_at
             FROM problem_ai_messages WHERE problem_id = ?1 ORDER BY created_at ASC",
        )
        .map_err(|e| AppError::Db(e.to_string()))?;
    let messages: Vec<AiChatMessage> = ai_stmt
        .query_map(params![&id], |r| {
            let action_str: String = r.get(2)?;
            let action: AiActionKind =
                serde_json::from_str(&format!("\"{action_str}\"")).unwrap_or(AiActionKind::FreeChat);
            Ok(AiChatMessage {
                id: r.get(0)?,
                role: r.get(1)?,
                action,
                content: r.get(3)?,
                hint_level: r.get::<_, Option<i64>>(4)?.map(|v| v.clamp(0, 255) as u8),
                provider_label: r.get(5)?,
                created_at: r.get::<_, i64>(6)?.max(0) as u64,
            })
        })
        .map_err(|e| AppError::Db(e.to_string()))?
        .filter_map(Result::ok)
        .collect();

    Ok(Some(ProblemRecord {
        id,
        title,
        platform: ProblemPlatform::from_str_lossy(&platform_str),
        group_name,
        url,
        status: ProblemStatus::from_str_lossy(&status_str),
        difficulty,
        time_limit_ms: time_limit_ms.max(100) as u64,
        memory_limit_mb: memory_limit_mb.max(16) as u64,
        checker,
        active_language: language_from_str_lossy(&active_lang_str),
        problem_statement,
        note_markdown,
        tags,
        solutions,
        test_cases,
        ai_session: TabAiSession {
            messages,
            hint_level: ai_hint_level.clamp(0, 3) as u8,
            solution_unlocked: ai_solution_unlocked != 0,
        },
        created_at: created_at.max(0) as u64,
        updated_at: updated_at.max(0) as u64,
    }))
}

#[derive(Clone)]
pub struct ProblemDbService {
    conn: Arc<Mutex<Connection>>,
    db_path: PathBuf,
}

impl ProblemDbService {
    pub fn open(db_path: PathBuf) -> AppResult<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(&db_path)
            .map_err(|e| AppError::Db(format!("SQLite 열기 실패 ({}): {e}", db_path.display())))?;
        schema::init_database(&conn)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            db_path,
        })
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    fn lock_conn(&self) -> AppResult<std::sync::MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| AppError::Db("SQLite 연결 락이 손상되었습니다.".into()))
    }

    pub fn get_meta(&self, key: &str) -> AppResult<Option<String>> {
        let conn = self.lock_conn()?;
        conn.query_row(
            "SELECT value FROM app_meta WHERE key = ?1",
            params![key],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| AppError::Db(e.to_string()))
    }

    pub fn set_meta(&self, key: &str, value: &str) -> AppResult<()> {
        let conn = self.lock_conn()?;
        conn.execute(
            "INSERT INTO app_meta (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| AppError::Db(e.to_string()))?;
        Ok(())
    }

    pub fn find_problem_by_url(&self, url: &str) -> AppResult<Option<ProblemRecord>> {
        let trimmed = url.trim();
        if trimmed.is_empty() {
            return Ok(None);
        }
        let conn = self.lock_conn()?;
        let id: Option<String> = conn
            .query_row(
                "SELECT id FROM problems WHERE url = ?1",
                params![trimmed],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| AppError::Db(e.to_string()))?;
        match id {
            Some(pid) => load_problem_record(&conn, &pid),
            None => Ok(None),
        }
    }

    pub fn get_problem(&self, problem_id: &str) -> AppResult<Option<ProblemRecord>> {
        let conn = self.lock_conn()?;
        load_problem_record(&conn, problem_id)
    }

    pub fn create_problem(&self, input: CreateProblemInput) -> AppResult<ProblemRecord> {
        let now = now_ms();
        let id = Uuid::new_v4().to_string();
        let clean_url = input
            .url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let clean_group = input
            .group_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let platform = infer_platform(clean_url.as_deref(), clean_group.as_deref());
        let title = if input.title.trim().is_empty() {
            "Untitled Problem".to_string()
        } else {
            input.title.trim().to_string()
        };

        let mut solutions = HashMap::new();
        if let Some(by_lang) = input.code_by_language {
            for (lang, code) in by_lang {
                solutions.insert(
                    lang,
                    ProblemSolutionRecord {
                        language: lang,
                        code,
                        last_verdict: None,
                        updated_at: now,
                    },
                );
            }
        }
        solutions.insert(
            input.language,
            ProblemSolutionRecord {
                language: input.language,
                code: input.code,
                last_verdict: None,
                updated_at: now,
            },
        );

        let record = ProblemRecord {
            id: id.clone(),
            title,
            platform,
            group_name: clean_group,
            url: clean_url,
            status: input.status.unwrap_or(ProblemStatus::Todo),
            difficulty: input
                .difficulty
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string),
            time_limit_ms: input.time_limit_ms.max(100),
            memory_limit_mb: input.memory_limit_mb.max(16),
            checker: input.checker,
            active_language: input.language,
            problem_statement: input.problem_statement,
            note_markdown: input.note_markdown.unwrap_or_default(),
            tags: normalize_tags(&input.tags),
            solutions,
            test_cases: input.test_cases,
            ai_session: input.ai_session.unwrap_or_default(),
            created_at: now,
            updated_at: now,
        };

        self.save_problem(&record)?;
        self.get_problem(&id)?
            .ok_or_else(|| AppError::Db("생성된 문제를 다시 읽지 못했습니다.".into()))
    }

    pub fn upsert_companion_problem(
        &self,
        payload: &CompanionProblemPayload,
        default_language: Language,
        default_code: &str,
    ) -> AppResult<UpsertCompanionResult> {
        let normalized_url = payload.url.trim();
        if !normalized_url.is_empty() {
            if let Some(existing) = self.find_problem_by_url(normalized_url)? {
                return Ok(UpsertCompanionResult {
                    record: existing,
                    created: false,
                });
            }
        }

        let test_cases: Vec<TestCaseInput> = if payload.tests.is_empty() {
            vec![TestCaseInput {
                id: format!("tc-{}", &Uuid::new_v4().to_string()[..8]),
                input: String::new(),
                expected: String::new(),
            }]
        } else {
            payload
                .tests
                .iter()
                .map(|t| TestCaseInput {
                    id: format!("tc-{}", &Uuid::new_v4().to_string()[..8]),
                    input: t.input.clone(),
                    expected: t.output.clone(),
                })
                .collect()
        };

        let record = self.create_problem(CreateProblemInput {
            title: payload.name.clone(),
            url: if normalized_url.is_empty() {
                None
            } else {
                Some(normalized_url.to_string())
            },
            group_name: if payload.group.trim().is_empty() {
                None
            } else {
                Some(payload.group.trim().to_string())
            },
            difficulty: None,
            status: Some(ProblemStatus::Todo),
            tags: vec![],
            language: default_language,
            code: default_code.to_string(),
            code_by_language: None,
            note_markdown: Some(String::new()),
            time_limit_ms: payload.time_limit_ms,
            memory_limit_mb: payload.memory_limit_mb,
            checker: CheckerMode::TokenIgnoreWhitespace,
            test_cases,
            problem_statement: None,
            ai_session: None,
        })?;

        Ok(UpsertCompanionResult {
            record,
            created: true,
        })
    }

    pub fn save_problem(&self, record: &ProblemRecord) -> AppResult<()> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction()
            .map_err(|e| AppError::Db(format!("트랜잭션 시작 실패: {e}")))?;

        let now = now_ms();
        let created_at = if record.created_at > 0 {
            record.created_at
        } else {
            now
        };
        let checker_json = serde_json::to_string(&record.checker)?;
        let clean_url = record
            .url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let clean_group = record
            .group_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let clean_diff = record
            .difficulty
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let stmt_text = record.problem_statement.as_ref().map(|s| s.text.as_str());
        let stmt_source = record.problem_statement.as_ref().map(|s| s.source.as_str());
        let stmt_status = record.problem_statement.as_ref().map(|s| s.status.as_str());

        tx.execute(
            "INSERT INTO problems (
                id, title, platform, group_name, url, status, difficulty,
                time_limit_ms, memory_limit_mb, checker_json, active_language,
                statement_text, statement_source, statement_status,
                note_markdown, ai_hint_level, ai_solution_unlocked, created_at, updated_at
             ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                ?8, ?9, ?10, ?11,
                ?12, ?13, ?14,
                ?15, ?16, ?17, ?18, ?19
             )
             ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                platform = excluded.platform,
                group_name = excluded.group_name,
                url = excluded.url,
                status = excluded.status,
                difficulty = excluded.difficulty,
                time_limit_ms = excluded.time_limit_ms,
                memory_limit_mb = excluded.memory_limit_mb,
                checker_json = excluded.checker_json,
                active_language = excluded.active_language,
                statement_text = excluded.statement_text,
                statement_source = excluded.statement_source,
                statement_status = excluded.statement_status,
                note_markdown = excluded.note_markdown,
                ai_hint_level = excluded.ai_hint_level,
                ai_solution_unlocked = excluded.ai_solution_unlocked,
                updated_at = excluded.updated_at",
            params![
                record.id,
                record.title.trim(),
                record.platform.as_str(),
                clean_group,
                clean_url,
                record.status.as_str(),
                clean_diff,
                record.time_limit_ms as i64,
                record.memory_limit_mb as i64,
                checker_json,
                record.active_language.as_str(),
                stmt_text,
                stmt_source,
                stmt_status,
                record.note_markdown,
                record.ai_session.hint_level as i64,
                if record.ai_session.solution_unlocked { 1i64 } else { 0i64 },
                created_at as i64,
                now as i64,
            ],
        )
        .map_err(|e| AppError::Db(format!("문제 저장 실패: {e}")))?;

        // Sync solutions (upsert present languages, delete removed ones)
        tx.execute(
            "DELETE FROM problem_solutions WHERE problem_id = ?1",
            params![&record.id],
        )
        .map_err(|e| AppError::Db(e.to_string()))?;
        for (lang, sol) in &record.solutions {
            let verdict_str = sol.last_verdict.map(verdict_to_str);
            let sol_updated = if sol.updated_at > 0 { sol.updated_at } else { now };
            tx.execute(
                "INSERT INTO problem_solutions (problem_id, language, code, last_verdict, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![&record.id, lang.as_str(), &sol.code, verdict_str, sol_updated as i64],
            )
            .map_err(|e| AppError::Db(e.to_string()))?;
        }

        // Sync test cases
        tx.execute(
            "DELETE FROM problem_test_cases WHERE problem_id = ?1",
            params![&record.id],
        )
        .map_err(|e| AppError::Db(e.to_string()))?;
        for (pos, tc) in record.test_cases.iter().enumerate() {
            let tc_id = if tc.id.trim().is_empty() {
                format!("tc-{}", &Uuid::new_v4().to_string()[..8])
            } else {
                tc.id.clone()
            };
            // Scope test case PK cleanly if duplicated across copied problems.
            tx.execute(
                "INSERT OR REPLACE INTO problem_test_cases (id, problem_id, position, input, expected)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    format!("{}:{tc_id}", record.id),
                    &record.id,
                    pos as i64,
                    &tc.input,
                    &tc.expected
                ],
            )
            .map_err(|e| AppError::Db(e.to_string()))?;
        }

        // Sync tags
        tx.execute(
            "DELETE FROM problem_tags WHERE problem_id = ?1",
            params![&record.id],
        )
        .map_err(|e| AppError::Db(e.to_string()))?;
        for tag in normalize_tags(&record.tags) {
            tx.execute(
                "INSERT OR IGNORE INTO problem_tags (problem_id, tag) VALUES (?1, ?2)",
                params![&record.id, tag],
            )
            .map_err(|e| AppError::Db(e.to_string()))?;
        }

        // Sync AI messages (bounded to latest MAX_STORED_AI_MESSAGES)
        tx.execute(
            "DELETE FROM problem_ai_messages WHERE problem_id = ?1",
            params![&record.id],
        )
        .map_err(|e| AppError::Db(e.to_string()))?;
        let msgs = &record.ai_session.messages;
        let slice = if msgs.len() > MAX_STORED_AI_MESSAGES {
            &msgs[msgs.len() - MAX_STORED_AI_MESSAGES..]
        } else {
            &msgs[..]
        };
        for (idx, msg) in slice.iter().enumerate() {
            let action_str = serde_json::to_string(&msg.action)
                .unwrap_or_else(|_| "\"free_chat\"".into())
                .trim_matches('"')
                .to_string();
            let created = if msg.created_at > 0 {
                msg.created_at
            } else {
                now + idx as u64
            };
            tx.execute(
                "INSERT OR REPLACE INTO problem_ai_messages
                 (id, problem_id, role, action, content, hint_level, provider_label, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    format!("{}:{}", record.id, msg.id),
                    &record.id,
                    &msg.role,
                    action_str,
                    &msg.content,
                    msg.hint_level.map(|v| v as i64),
                    msg.provider_label.as_deref(),
                    created as i64,
                ],
            )
            .map_err(|e| AppError::Db(e.to_string()))?;
        }

        sync_fts_row(&tx, &record.id)?;

        tx.commit()
            .map_err(|e| AppError::Db(format!("트랜잭션 커밋 실패: {e}")))?;
        Ok(())
    }

    pub fn delete_problem(&self, problem_id: &str) -> AppResult<()> {
        let mut conn = self.lock_conn()?;
        let tx = conn
            .transaction()
            .map_err(|e| AppError::Db(e.to_string()))?;
        tx.execute(
            "DELETE FROM problems_fts WHERE problem_id = ?1",
            params![problem_id],
        )
        .map_err(|e| AppError::Db(e.to_string()))?;
        tx.execute("DELETE FROM problems WHERE id = ?1", params![problem_id])
            .map_err(|e| AppError::Db(e.to_string()))?;
        tx.commit().map_err(|e| AppError::Db(e.to_string()))?;
        Ok(())
    }

    pub fn list_problems(&self, filter: &ProblemListFilter) -> AppResult<Vec<ProblemSummary>> {
        let conn = self.lock_conn()?;

        let mut where_clauses: Vec<String> = Vec::new();
        let mut sql_params: Vec<rusqlite::types::Value> = Vec::new();

        if let Some(status) = filter.status {
            sql_params.push(rusqlite::types::Value::Text(status.as_str().into()));
            where_clauses.push(format!("p.status = ?{}", sql_params.len()));
        }
        if let Some(platform) = filter.platform {
            sql_params.push(rusqlite::types::Value::Text(platform.as_str().into()));
            where_clauses.push(format!("p.platform = ?{}", sql_params.len()));
        }
        if let Some(tag) = filter.tag.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            sql_params.push(rusqlite::types::Value::Text(tag.to_string()));
            where_clauses.push(format!(
                "EXISTS (SELECT 1 FROM problem_tags pt WHERE pt.problem_id = p.id AND LOWER(pt.tag) = LOWER(?{}))",
                sql_params.len()
            ));
        }
        if let Some(lang) = filter.language {
            sql_params.push(rusqlite::types::Value::Text(lang.as_str().into()));
            where_clauses.push(format!(
                "EXISTS (SELECT 1 FROM problem_solutions ps WHERE ps.problem_id = p.id AND ps.language = ?{} AND LENGTH(TRIM(ps.code)) > 0)",
                sql_params.len()
            ));
        }
        if let Some(raw_query) = filter
            .query
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let like_pat = format!("%{}%", raw_query.to_lowercase());
            if let Some(fts_q) = sanitize_fts_query(raw_query) {
                sql_params.push(rusqlite::types::Value::Text(fts_q));
                let fts_idx = sql_params.len();
                sql_params.push(rusqlite::types::Value::Text(like_pat));
                let like_idx = sql_params.len();
                where_clauses.push(format!(
                    "(p.id IN (SELECT problem_id FROM problems_fts WHERE problems_fts MATCH ?{fts_idx}) \
                     OR LOWER(p.title) LIKE ?{like_idx} \
                     OR LOWER(p.note_markdown) LIKE ?{like_idx} \
                     OR EXISTS (SELECT 1 FROM problem_tags pt2 WHERE pt2.problem_id = p.id AND LOWER(pt2.tag) LIKE ?{like_idx}))"
                ));
            }
        }

        let where_sql = if where_clauses.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", where_clauses.join(" AND "))
        };

        let query_sql = format!(
            "SELECT p.id, p.title, p.platform, p.group_name, p.url, p.status, p.difficulty,
                    p.active_language, LENGTH(TRIM(p.note_markdown)) > 0, p.created_at, p.updated_at
             FROM problems p
             {where_sql}
             ORDER BY p.updated_at DESC
             LIMIT 500"
        );

        let mut stmt = conn
            .prepare(&query_sql)
            .map_err(|e| AppError::Db(format!("목록 쿼리 준비 실패: {e}")))?;

        let raw_rows: Vec<(
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            String,
            Option<String>,
            String,
            bool,
            i64,
            i64,
        )> = stmt
            .query_map(rusqlite::params_from_iter(sql_params.iter()), |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get::<_, i64>(8)? != 0,
                    r.get(9)?,
                    r.get(10)?,
                ))
            })
            .map_err(|e| AppError::Db(format!("목록 조회 실패: {e}")))?
            .filter_map(Result::ok)
            .collect();

        let mut summaries = Vec::with_capacity(raw_rows.len());
        let mut tag_stmt = conn
            .prepare("SELECT tag FROM problem_tags WHERE problem_id = ?1 ORDER BY tag ASC")
            .map_err(|e| AppError::Db(e.to_string()))?;
        let mut sol_stmt = conn
            .prepare(
                "SELECT language, last_verdict FROM problem_solutions
                 WHERE problem_id = ?1 AND LENGTH(TRIM(code)) > 0",
            )
            .map_err(|e| AppError::Db(e.to_string()))?;

        for row in raw_rows {
            let pid = &row.0;
            let tags: Vec<String> = tag_stmt
                .query_map(params![pid], |r| r.get(0))
                .map_err(|e| AppError::Db(e.to_string()))?
                .filter_map(Result::ok)
                .collect();

            let mut languages = Vec::new();
            let mut solution_verdicts = HashMap::new();
            let sol_rows = sol_stmt
                .query_map(params![pid], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
                })
                .map_err(|e| AppError::Db(e.to_string()))?;
            for (lang_s, verdict_s) in sol_rows.flatten() {
                let lang = language_from_str_lossy(&lang_s);
                languages.push(lang);
                if let Some(v) = verdict_s.as_deref().and_then(verdict_from_str) {
                    solution_verdicts.insert(lang, v);
                }
            }

            summaries.push(ProblemSummary {
                id: row.0,
                title: row.1,
                platform: ProblemPlatform::from_str_lossy(&row.2),
                group_name: row.3,
                url: row.4,
                status: ProblemStatus::from_str_lossy(&row.5),
                difficulty: row.6,
                active_language: language_from_str_lossy(&row.7),
                tags,
                languages,
                solution_verdicts,
                has_note: row.8,
                created_at: row.9.max(0) as u64,
                updated_at: row.10.max(0) as u64,
            });
        }

        Ok(summaries)
    }

    pub fn list_tags(&self) -> AppResult<Vec<TagCount>> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT tag, COUNT(*) AS cnt FROM problem_tags
                 GROUP BY tag ORDER BY cnt DESC, tag ASC",
            )
            .map_err(|e| AppError::Db(e.to_string()))?;
        let rows = stmt
            .query_map([], |r| {
                Ok(TagCount {
                    tag: r.get(0)?,
                    count: r.get::<_, i64>(1)?.max(0) as usize,
                })
            })
            .map_err(|e| AppError::Db(e.to_string()))?
            .filter_map(Result::ok)
            .collect();
        Ok(rows)
    }

    pub fn export_problems(
        &self,
        problem_ids: &[String],
        target_dir: &Path,
    ) -> AppResult<ExportProblemsResult> {
        let mut records = Vec::new();
        for pid in problem_ids {
            if let Some(rec) = self.get_problem(pid)? {
                records.push(rec);
            }
        }
        export::export_records_to_dir(&records, target_dir)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CompanionTest, Verdict};
    use tempfile::tempdir;

    #[test]
    fn sqlite_multi_language_solutions_fts_search_and_export() {
        let dir = tempdir().unwrap();
        let db = ProblemDbService::open(dir.path().join("cp-editor.db")).unwrap();

        let payload = CompanionProblemPayload {
            name: "1920. 수 찾기".into(),
            group: "Baekjoon Online Judge".into(),
            url: "https://www.acmicpc.net/problem/1920".into(),
            time_limit_ms: 1000,
            memory_limit_mb: 128,
            batch_id: None,
            batch_size: None,
            tests: vec![CompanionTest {
                input: "5\n4 1 5 2 3\n5\n1 3 7 9 5\n".into(),
                output: "1\n1\n0\n0\n1\n".into(),
            }],
        };

        let first = db
            .upsert_companion_problem(&payload, Language::Cpp, "int main() { return 0; }")
            .unwrap();
        assert!(first.created);
        assert_eq!(first.record.platform, ProblemPlatform::Boj);

        // Second receive with same URL returns existing record without duplicating.
        let second = db
            .upsert_companion_problem(&payload, Language::Python, "print(1)")
            .unwrap();
        assert!(!second.created);
        assert_eq!(second.record.id, first.record.id);

        // Save multi-language solution + markdown note + tags
        let mut updated = first.record.clone();
        updated.status = ProblemStatus::Solved;
        updated.difficulty = Some("Silver IV".into());
        updated.tags = vec!["이분탐색".into(), "정렬".into()];
        updated.note_markdown = "## 접근 아이디어\n정렬 후 binary_search 적용".into();
        updated.solutions.insert(
            Language::Python,
            ProblemSolutionRecord {
                language: Language::Python,
                code: "print('hello python')".into(),
                last_verdict: Some(Verdict::Ac),
                updated_at: 100,
            },
        );
        db.save_problem(&updated).unwrap();

        // FTS5 + Korean substring search across note & tags
        let found = db
            .list_problems(&ProblemListFilter {
                query: Some("binary_search".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].languages.len(), 2);
        assert!(found[0].has_note);

        let by_tag = db
            .list_problems(&ProblemListFilter {
                tag: Some("이분탐색".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(by_tag.len(), 1);

        // Export folder structure check
        let export_dir = dir.path().join("exported");
        let res = db
            .export_problems(&[updated.id.clone()], &export_dir)
            .unwrap();
        assert_eq!(res.exported_count, 1);
        let folder = PathBuf::from(&res.paths[0]);
        assert!(folder.join("note.md").is_file());
        assert!(folder.join("main.cpp").is_file());
        assert!(folder.join("main.py").is_file());
        assert!(!folder.join("Main.java").exists());
        let note_text = std::fs::read_to_string(folder.join("note.md")).unwrap();
        assert!(note_text.contains("platform: boj"));
        assert!(note_text.contains("binary_search"));
    }
}
