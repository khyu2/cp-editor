use crate::error::{AppError, AppResult};
use rusqlite::Connection;

const LATEST_SCHEMA_VERSION: i32 = 1;

pub fn init_database(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         PRAGMA synchronous = NORMAL;",
    )
    .map_err(|e| AppError::Db(format!("PRAGMA 초기화 실패: {e}")))?;

    let current_version: i32 = conn
        .query_row("PRAGMA user_version;", [], |row| row.get(0))
        .map_err(|e| AppError::Db(format!("user_version 조회 실패: {e}")))?;

    if current_version < 1 {
        apply_v1(conn)?;
        conn.execute_batch(&format!("PRAGMA user_version = {LATEST_SCHEMA_VERSION};"))
            .map_err(|e| AppError::Db(format!("user_version 갱신 실패: {e}")))?;
    }

    Ok(())
}

fn apply_v1(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS app_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS problems (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            platform TEXT NOT NULL DEFAULT 'custom',
            group_name TEXT,
            url TEXT UNIQUE,
            status TEXT NOT NULL DEFAULT 'todo',
            difficulty TEXT,
            time_limit_ms INTEGER NOT NULL DEFAULT 2000,
            memory_limit_mb INTEGER NOT NULL DEFAULT 512,
            checker_json TEXT NOT NULL,
            active_language TEXT NOT NULL DEFAULT 'cpp',
            statement_text TEXT,
            statement_source TEXT,
            statement_status TEXT,
            note_markdown TEXT NOT NULL DEFAULT '',
            ai_hint_level INTEGER NOT NULL DEFAULT 0,
            ai_solution_unlocked INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS problem_solutions (
            problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
            language TEXT NOT NULL CHECK(language IN ('cpp', 'python', 'java')),
            code TEXT NOT NULL,
            last_verdict TEXT,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (problem_id, language)
        );

        CREATE TABLE IF NOT EXISTS problem_test_cases (
            id TEXT PRIMARY KEY,
            problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
            position INTEGER NOT NULL,
            input TEXT NOT NULL,
            expected TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS problem_tags (
            problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
            tag TEXT NOT NULL,
            PRIMARY KEY (problem_id, tag)
        );

        CREATE TABLE IF NOT EXISTS problem_ai_messages (
            id TEXT PRIMARY KEY,
            problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
            role TEXT NOT NULL,
            action TEXT NOT NULL,
            content TEXT NOT NULL,
            hint_level INTEGER,
            provider_label TEXT,
            created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_problems_updated ON problems(updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_problems_status ON problems(status);
        CREATE INDEX IF NOT EXISTS idx_problems_platform ON problems(platform);
        CREATE INDEX IF NOT EXISTS idx_problem_tags_tag ON problem_tags(tag);
        CREATE INDEX IF NOT EXISTS idx_problem_tc_order ON problem_test_cases(problem_id, position);
        CREATE INDEX IF NOT EXISTS idx_problem_ai_order ON problem_ai_messages(problem_id, created_at);

        CREATE VIRTUAL TABLE IF NOT EXISTS problems_fts USING fts5(
            problem_id UNINDEXED,
            title,
            tags_text,
            note_markdown,
            statement_text,
            solutions_text,
            tokenize = 'unicode61'
        );",
    )
    .map_err(|e| AppError::Db(format!("SQLite v1 스키마 생성 실패: {e}")))?;

    Ok(())
}
