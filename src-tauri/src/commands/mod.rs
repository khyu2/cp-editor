use crate::ai::types::{
    AiChatRequest, AiDetectionSnapshot, AiProviderId, ProblemStatementFetchResult,
};
use crate::clipboard::{prepare_submission_code, SubmitCopyOptions};
use crate::companion::validate_port;
use crate::compiler::CompileOptions;
use crate::db::types::{
    CreateProblemInput, ExportProblemsResult, ProblemListFilter, ProblemRecord, ProblemSummary,
    TagCount, UpsertCompanionResult,
};
use crate::error::{AppError, AppResult};
use crate::models::{
    AppSettings, BuildCacheStats, CompanionProblemPayload, CompanionStatus, DetectedToolchains,
    HotExitSession, Language, LoadedSourceFile, LspCompletionItem, LspHoverResult,
    LspSignatureHelpResult, LspStatusInfo, LspTextEdit, OutputChunk, OutputStreamKind,
    PchStatusInfo, RunRequest, SidecarData, SnippetBundle, SubmissionCopyResult,
};
use crate::state::AppState;
use crate::toolchain::detect::detect_toolchains;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_clipboard_manager::ClipboardExt;

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppResult<AppSettings> {
    state
        .settings
        .read()
        .map(|g| g.clone())
        .map_err(|_| AppError::Storage("Settings lock poisoned".into()))
}

#[tauri::command]
pub async fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> AppResult<CompanionStatus> {
    validate_port(settings.companion_port)?;

    let prev_port = state
        .settings
        .read()
        .map(|g| g.companion_port)
        .unwrap_or(10043);

    state.storage.save_settings(&settings)?;
    {
        let mut guard = state
            .settings
            .write()
            .map_err(|_| AppError::Storage("Settings lock poisoned".into()))?;
        *guard = settings.clone();
    }

    let lsp_clone = state.lsp.clone();
    let settings_for_lsp = settings.clone();
    tokio::spawn(async move {
        lsp_clone.on_settings_changed(settings_for_lsp).await;
    });

    let ai_clone = state.ai.clone();
    let ai_settings = settings.ai.clone();
    tokio::spawn(async move {
        let _ = ai_clone.detect_providers(&ai_settings).await;
    });

    let mut companion = state.companion.lock().await;
    if prev_port != settings.companion_port || !companion.status().running {
        let app_clone = app.clone();
        let status = companion
            .start(
                settings.companion_port,
                Arc::new(move |payload| {
                    let _ = app_clone.emit("companion:problem", payload);
                }),
            )
            .await;
        let _ = app.emit("companion:status", status.clone());
        Ok(status)
    } else {
        Ok(companion.status())
    }
}

#[tauri::command]
pub fn detect_toolchains_cmd() -> DetectedToolchains {
    detect_toolchains()
}

#[tauri::command]
pub fn load_session(state: State<'_, AppState>) -> AppResult<HotExitSession> {
    state.storage.load_session()
}

#[tauri::command]
pub fn save_session(state: State<'_, AppState>, session: HotExitSession) -> AppResult<()> {
    state.storage.save_session(&session)
}

#[tauri::command]
pub async fn start_run(
    app: AppHandle,
    state: State<'_, AppState>,
    request: RunRequest,
) -> AppResult<()> {
    let settings = state
        .settings
        .read()
        .map_err(|_| AppError::Storage("Settings lock poisoned".into()))?
        .clone();

    let profile = settings
        .profiles
        .get(&request.language)
        .cloned()
        .ok_or_else(|| {
            AppError::Toolchain(format!("No profile configured for {:?}", request.language))
        })?;

    let default_ole_bytes = settings.ole_limit_kb.saturating_mul(1024).max(64 * 1024);
    let default_concurrency = settings.max_concurrency.max(1);
    let compile_options = CompileOptions {
        memory_limit_mb: request.memory_limit_mb,
        use_cache: settings.binary_cache_enabled,
        use_pch: settings.cpp_pch_enabled,
    };

    state.runner.start_run(
        request,
        profile,
        compile_options,
        default_ole_bytes,
        default_concurrency,
        Arc::new(move |event| event.emit_to(&app)),
    );
    Ok(())
}

#[tauri::command]
pub async fn cancel_run(state: State<'_, AppState>, tab_id: String) -> AppResult<()> {
    state.runner.cancel_tab(&tab_id);
    Ok(())
}

#[tauri::command]
pub fn save_source_file(
    state: State<'_, AppState>,
    file_path: String,
    code: String,
    sidecar: Option<SidecarData>,
) -> AppResult<()> {
    let path = PathBuf::from(file_path);
    state.storage.save_source_file(&path, &code, sidecar.as_ref())
}

#[tauri::command]
pub fn load_source_file(
    state: State<'_, AppState>,
    file_path: String,
) -> AppResult<LoadedSourceFile> {
    let path = PathBuf::from(file_path);
    state.storage.load_source_file(&path)
}

#[tauri::command]
pub async fn get_companion_status(state: State<'_, AppState>) -> AppResult<CompanionStatus> {
    let guard = state.companion.lock().await;
    Ok(guard.status())
}

#[tauri::command]
pub async fn restart_companion(
    app: AppHandle,
    state: State<'_, AppState>,
    port: u16,
) -> AppResult<CompanionStatus> {
    validate_port(port)?;
    let mut companion = state.companion.lock().await;
    let app_clone = app.clone();
    let status = companion
        .start(
            port,
            Arc::new(move |payload| {
                let _ = app_clone.emit("companion:problem", payload);
            }),
        )
        .await;
    let _ = app.emit("companion:status", status.clone());
    Ok(status)
}

#[tauri::command]
pub fn copy_submission_code(
    app: AppHandle,
    state: State<'_, AppState>,
    language: Language,
    code: String,
) -> AppResult<SubmissionCopyResult> {
    let settings = state
        .settings
        .read()
        .map_err(|_| AppError::Storage("Settings lock poisoned".into()))?;
    let opts = SubmitCopyOptions {
        strip_local_blocks: settings.strip_local_on_copy,
        java_force_main: settings.java_force_main_on_copy,
    };
    let result = prepare_submission_code(language, &code, opts);
    app.clipboard()
        .write_text(result.code.clone())
        .map_err(|e| AppError::Storage(format!("Clipboard write failed: {e}")))?;
    Ok(result)
}

#[tauri::command]
pub fn read_case_output_chunk(
    state: State<'_, AppState>,
    output_ref_id: String,
    stream: OutputStreamKind,
    offset_bytes: usize,
    max_bytes: usize,
) -> AppResult<OutputChunk> {
    state
        .runner
        .output_store()
        .read_chunk(&output_ref_id, stream, offset_bytes, max_bytes)
}

#[tauri::command]
pub fn save_case_output_file(
    state: State<'_, AppState>,
    output_ref_id: String,
    stream: OutputStreamKind,
    file_path: String,
) -> AppResult<()> {
    let path = PathBuf::from(file_path);
    state
        .runner
        .output_store()
        .save_to_file(&output_ref_id, stream, &path)
}

#[tauri::command]
pub fn get_build_cache_stats(state: State<'_, AppState>) -> BuildCacheStats {
    state.compiler.cache_stats()
}

#[tauri::command]
pub fn clear_build_cache(state: State<'_, AppState>) -> AppResult<BuildCacheStats> {
    state.compiler.clear_all_caches()?;
    Ok(state.compiler.cache_stats())
}

#[tauri::command]
pub async fn get_pch_status(state: State<'_, AppState>) -> AppResult<PchStatusInfo> {
    let (profile, enabled) = {
        let settings = state
            .settings
            .read()
            .map_err(|_| AppError::Storage("Settings lock poisoned".into()))?;
        let cpp = settings
            .profiles
            .get(&Language::Cpp)
            .cloned()
            .ok_or_else(|| AppError::Toolchain("C++ profile not configured".into()))?;
        (cpp, settings.cpp_pch_enabled)
    };
    Ok(state.compiler.pch_status(&profile, enabled).await)
}

#[tauri::command]
pub fn load_snippets(state: State<'_, AppState>) -> AppResult<SnippetBundle> {
    state.storage.load_snippets()
}

#[tauri::command]
pub fn save_snippet_file(
    state: State<'_, AppState>,
    file_key: String,
    raw_jsonc: String,
) -> AppResult<SnippetBundle> {
    state.storage.save_snippet_file(&file_key, &raw_jsonc)
}

#[tauri::command]
pub fn import_snippet_file(
    state: State<'_, AppState>,
    source_path: String,
    target_key: String,
) -> AppResult<SnippetBundle> {
    let path = PathBuf::from(source_path);
    state.storage.import_snippet_file(&path, &target_key)
}

fn read_settings(state: &State<'_, AppState>) -> AppResult<AppSettings> {
    state
        .settings
        .read()
        .map(|g| g.clone())
        .map_err(|_| AppError::Storage("Settings lock poisoned".into()))
}

#[tauri::command]
pub fn lsp_get_status(state: State<'_, AppState>) -> AppResult<LspStatusInfo> {
    let settings = read_settings(&state)?;
    Ok(state.lsp.get_status(&settings))
}

#[tauri::command]
pub async fn lsp_sync_document(
    state: State<'_, AppState>,
    tab_id: String,
    code: String,
) -> AppResult<()> {
    let settings = read_settings(&state)?;
    state.lsp.sync_document(tab_id, code, settings).await;
    Ok(())
}

#[tauri::command]
pub async fn lsp_close_document(state: State<'_, AppState>, tab_id: String) -> AppResult<()> {
    state.lsp.close_document(&tab_id).await;
    Ok(())
}

#[tauri::command]
pub async fn lsp_complete(
    state: State<'_, AppState>,
    tab_id: String,
    code: String,
    line: u32,
    character: u32,
    trigger_character: Option<String>,
) -> AppResult<Vec<LspCompletionItem>> {
    let settings = read_settings(&state)?;
    state
        .lsp
        .complete(
            &tab_id,
            &code,
            line,
            character,
            trigger_character.as_deref(),
            &settings,
        )
        .await
}

#[tauri::command]
pub async fn lsp_hover(
    state: State<'_, AppState>,
    tab_id: String,
    line: u32,
    character: u32,
) -> AppResult<Option<LspHoverResult>> {
    let settings = read_settings(&state)?;
    state.lsp.hover(&tab_id, line, character, &settings).await
}

#[tauri::command]
pub async fn lsp_signature_help(
    state: State<'_, AppState>,
    tab_id: String,
    code: String,
    line: u32,
    character: u32,
    trigger_character: Option<String>,
) -> AppResult<Option<LspSignatureHelpResult>> {
    let settings = read_settings(&state)?;
    state
        .lsp
        .signature_help(
            &tab_id,
            &code,
            line,
            character,
            trigger_character.as_deref(),
            &settings,
        )
        .await
}

#[tauri::command]
pub async fn lsp_format_document(
    state: State<'_, AppState>,
    tab_id: String,
    code: String,
    file_path: Option<String>,
) -> AppResult<Vec<LspTextEdit>> {
    let settings = read_settings(&state)?;
    state
        .lsp
        .format_document(&tab_id, &code, file_path.as_deref(), &settings)
        .await
}

#[tauri::command]
pub async fn lsp_install_clangd(state: State<'_, AppState>) -> AppResult<LspStatusInfo> {
    let settings = read_settings(&state)?;
    state.lsp.install_managed_clangd(settings).await
}

#[tauri::command]
pub async fn lsp_uninstall_clangd(state: State<'_, AppState>) -> AppResult<LspStatusInfo> {
    let settings = read_settings(&state)?;
    state.lsp.uninstall_managed_clangd(settings).await
}

#[tauri::command]
pub async fn ai_get_status(state: State<'_, AppState>) -> AppResult<AiDetectionSnapshot> {
    let settings = read_settings(&state)?;
    Ok(state.ai.get_or_detect_providers(&settings.ai).await)
}

#[tauri::command]
pub async fn ai_detect_providers(state: State<'_, AppState>) -> AppResult<AiDetectionSnapshot> {
    let settings = read_settings(&state)?;
    Ok(state.ai.detect_providers(&settings.ai).await)
}

#[tauri::command]
pub async fn ai_refresh_models(
    state: State<'_, AppState>,
    provider_id: AiProviderId,
) -> AppResult<AiDetectionSnapshot> {
    let settings = read_settings(&state)?;
    Ok(state.ai.refresh_models(provider_id, &settings.ai).await)
}

#[tauri::command]
pub fn ai_launch_cli_login(state: State<'_, AppState>, provider_id: AiProviderId) -> AppResult<()> {
    let settings = read_settings(&state)?;
    state.ai.launch_cli_login(provider_id, &settings.ai)
}

#[tauri::command]
pub async fn ai_set_api_key(
    state: State<'_, AppState>,
    provider_id: AiProviderId,
    api_key: String,
) -> AppResult<AiDetectionSnapshot> {
    let settings = read_settings(&state)?;
    state
        .ai
        .set_api_key(provider_id, &api_key, &settings.ai)
        .await
}

#[tauri::command]
pub async fn ai_delete_api_key(
    state: State<'_, AppState>,
    provider_id: AiProviderId,
) -> AppResult<AiDetectionSnapshot> {
    let settings = read_settings(&state)?;
    state.ai.delete_api_key(provider_id, &settings.ai).await
}

#[tauri::command]
pub async fn ai_fetch_problem_statement(
    state: State<'_, AppState>,
    url: String,
) -> AppResult<ProblemStatementFetchResult> {
    Ok(state.ai.fetch_problem_statement(&url).await)
}

#[tauri::command]
pub async fn ai_send_message(
    state: State<'_, AppState>,
    request: AiChatRequest,
) -> AppResult<()> {
    let settings = read_settings(&state)?;
    state.ai.send_message(request, settings.ai).await
}

#[tauri::command]
pub async fn ai_cancel_request(state: State<'_, AppState>, tab_id: String) -> AppResult<()> {
    state.ai.cancel_request(&tab_id).await;
    Ok(())
}

#[tauri::command]
pub fn db_list_problems(
    state: State<'_, AppState>,
    filter: Option<ProblemListFilter>,
) -> AppResult<Vec<ProblemSummary>> {
    state.db.list_problems(&filter.unwrap_or_default())
}

#[tauri::command]
pub fn db_list_tags(state: State<'_, AppState>) -> AppResult<Vec<TagCount>> {
    state.db.list_tags()
}

#[tauri::command]
pub fn db_get_problem(
    state: State<'_, AppState>,
    problem_id: String,
) -> AppResult<Option<ProblemRecord>> {
    state.db.get_problem(&problem_id)
}

#[tauri::command]
pub fn db_create_problem(
    state: State<'_, AppState>,
    input: CreateProblemInput,
) -> AppResult<ProblemRecord> {
    state.db.create_problem(input)
}

#[tauri::command]
pub fn db_upsert_companion_problem(
    state: State<'_, AppState>,
    payload: CompanionProblemPayload,
    default_language: Language,
    default_code: String,
) -> AppResult<UpsertCompanionResult> {
    state
        .db
        .upsert_companion_problem(&payload, default_language, &default_code)
}

#[tauri::command]
pub fn db_save_problem(state: State<'_, AppState>, record: ProblemRecord) -> AppResult<()> {
    state.db.save_problem(&record)
}

#[tauri::command]
pub fn db_delete_problem(state: State<'_, AppState>, problem_id: String) -> AppResult<()> {
    state.db.delete_problem(&problem_id)
}

#[tauri::command]
pub fn db_export_problems(
    state: State<'_, AppState>,
    problem_ids: Vec<String>,
    target_dir: String,
) -> AppResult<ExportProblemsResult> {
    state
        .db
        .export_problems(&problem_ids, &PathBuf::from(target_dir))
}
