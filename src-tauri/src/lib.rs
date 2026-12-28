pub mod ai;
pub mod checker;
pub mod clipboard;
pub mod commands;
pub mod companion;
pub mod compiler;
pub mod db;
pub mod error;
pub mod lsp;
pub mod models;
pub mod runner;
pub mod state;
pub mod storage;
pub mod toolchain;

use crate::ai::types::{AiChunkEvent, AiDetectionSnapshot, AiDoneEvent, AiErrorEvent};
use crate::ai::{AiEventSink, AiService};
use crate::companion::CompanionServer;
use crate::compiler::CompilerService;
use crate::db::migrate::migrate_legacy_session_once;
use crate::db::ProblemDbService;
use crate::lsp::{LspEventSink, LspService};
use crate::models::{LspDiagnosticsEvent, LspStatusInfo};
use crate::runner::output_store::OutputStore;
use crate::runner::RunManager;
use crate::state::AppState;
use crate::storage::StorageService;
use std::sync::{Arc, RwLock};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Mutex as AsyncMutex;

struct TauriLspSink {
    app: AppHandle,
}

impl LspEventSink for TauriLspSink {
    fn emit_status(&self, status: LspStatusInfo) {
        let _ = self.app.emit("lsp:status", status);
    }

    fn emit_diagnostics(&self, event: LspDiagnosticsEvent) {
        let _ = self.app.emit("lsp:diagnostics", event);
    }
}

struct TauriAiSink {
    app: AppHandle,
}

impl AiEventSink for TauriAiSink {
    fn emit_status(&self, snapshot: AiDetectionSnapshot) {
        let _ = self.app.emit("ai:status", snapshot);
    }

    fn emit_chunk(&self, event: AiChunkEvent) {
        let _ = self.app.emit("ai:chunk", event);
    }

    fn emit_done(&self, event: AiDoneEvent) {
        let _ = self.app.emit("ai:done", event);
    }

    fn emit_error(&self, event: AiErrorEvent) {
        let _ = self.app.emit("ai:error", event);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| StorageService::default_app_data_dir());
            let cache_dir = app
                .path()
                .app_cache_dir()
                .unwrap_or_else(|_| CompilerService::default_cache_root());

            let storage = StorageService::new(data_dir.clone())?;
            let db = ProblemDbService::open(data_dir.join("cp-editor.db"))?;
            let _ = migrate_legacy_session_once(&db, &storage);
            let settings = storage.load_settings()?;
            let initial_port = settings.companion_port;
            let compiler = CompilerService::new(cache_dir.clone())?;
            let runner = RunManager::new(compiler.clone(), OutputStore::new());
            let lsp = LspService::new(data_dir, cache_dir, compiler.clone());
            lsp.set_event_sink(Arc::new(TauriLspSink {
                app: app.handle().clone(),
            }));

            let ai = AiService::new();
            ai.set_event_sink(Arc::new(TauriAiSink {
                app: app.handle().clone(),
            }));
            let initial_ai_settings = settings.ai.clone();

            let state = AppState {
                settings: RwLock::new(settings),
                storage,
                db,
                compiler,
                runner,
                lsp,
                ai: ai.clone(),
                companion: AsyncMutex::new(CompanionServer::new(initial_port)),
            };

            app.manage(state);

            tauri::async_runtime::spawn(async move {
                let _ = ai.detect_providers(&initial_ai_settings).await;
            });

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let state = handle.state::<AppState>();
                let mut companion = state.companion.lock().await;
                let emit_handle = handle.clone();
                let status = companion
                    .start(
                        initial_port,
                        Arc::new(move |payload| {
                            let _ = emit_handle.emit("companion:problem", payload);
                        }),
                    )
                    .await;
                let _ = handle.emit("companion:status", status);
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::save_settings,
            commands::detect_toolchains_cmd,
            commands::load_session,
            commands::save_session,
            commands::start_run,
            commands::cancel_run,
            commands::save_source_file,
            commands::load_source_file,
            commands::get_companion_status,
            commands::restart_companion,
            commands::copy_submission_code,
            commands::read_case_output_chunk,
            commands::save_case_output_file,
            commands::get_build_cache_stats,
            commands::clear_build_cache,
            commands::get_pch_status,
            commands::load_snippets,
            commands::save_snippet_file,
            commands::import_snippet_file,
            commands::lsp_get_status,
            commands::lsp_sync_document,
            commands::lsp_close_document,
            commands::lsp_complete,
            commands::lsp_hover,
            commands::lsp_signature_help,
            commands::lsp_format_document,
            commands::lsp_install_clangd,
            commands::lsp_uninstall_clangd,
            commands::ai_get_status,
            commands::ai_detect_providers,
            commands::ai_refresh_models,
            commands::ai_launch_cli_login,
            commands::ai_set_api_key,
            commands::ai_delete_api_key,
            commands::ai_fetch_problem_statement,
            commands::ai_send_message,
            commands::ai_cancel_request,
            commands::db_list_problems,
            commands::db_list_tags,
            commands::db_get_problem,
            commands::db_create_problem,
            commands::db_upsert_companion_problem,
            commands::db_save_problem,
            commands::db_delete_problem,
            commands::db_export_problems,
        ])
        .run(tauri::generate_context!())
        .expect("error while running CP Editor");
}
