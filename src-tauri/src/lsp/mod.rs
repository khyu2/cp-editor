pub mod client;
pub mod fallback;
pub mod manager;

use crate::compiler::CompilerService;
use crate::error::{AppError, AppResult};
use crate::lsp::client::ClangdClient;
use crate::lsp::fallback::run_cpp_syntax_check;
use crate::lsp::manager::{
    download_and_install_clangd, managed_clangd_binary, resolve_clangd, uninstall_managed_clangd,
    ClangdSource, CLANGD_VERSION,
};
use crate::models::{
    AppSettings, Language, LanguageProfile, LspCompletionItem, LspDiagnosticsEvent, LspHoverResult,
    LspSignatureHelpResult, LspStatusInfo, LspTextEdit,
};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use tokio::sync::Mutex as AsyncMutex;

pub trait LspEventSink: Send + Sync {
    fn emit_status(&self, status: LspStatusInfo);
    fn emit_diagnostics(&self, event: LspDiagnosticsEvent);
}

struct ActiveClientState {
    client: Arc<ClangdClient>,
    config_fingerprint: String,
    source: ClangdSource,
    binary_path: PathBuf,
}

#[derive(Clone)]
pub struct LspService {
    inner: Arc<LspServiceInner>,
}

struct LspServiceInner {
    data_dir: PathBuf,
    workspace_dir: PathBuf,
    compiler: CompilerService,
    sink: RwLock<Option<Arc<dyn LspEventSink>>>,
    status: RwLock<LspStatusInfo>,
    active: AsyncMutex<Option<ActiveClientState>>,
    open_docs: RwLock<HashMap<String, String>>,
    fallback_generations: Mutex<HashMap<String, u64>>,
    downloading: AtomicBool,
    auto_download_attempted: AtomicBool,
}

impl LspService {
    pub fn new(data_dir: PathBuf, cache_dir: PathBuf, compiler: CompilerService) -> Self {
        let managed_installed = managed_clangd_binary(&data_dir).is_file();
        let initial_status = LspStatusInfo {
            state: "idle".to_string(),
            source: None,
            binary_path: None,
            managed_installed,
            progress_percent: None,
            detail: "Waiting for C++ tab".to_string(),
        };
        Self {
            inner: Arc::new(LspServiceInner {
                data_dir,
                workspace_dir: cache_dir.join("lsp-workspace"),
                compiler,
                sink: RwLock::new(None),
                status: RwLock::new(initial_status),
                active: AsyncMutex::new(None),
                open_docs: RwLock::new(HashMap::new()),
                fallback_generations: Mutex::new(HashMap::new()),
                downloading: AtomicBool::new(false),
                auto_download_attempted: AtomicBool::new(false),
            }),
        }
    }

    pub fn set_event_sink(&self, sink: Arc<dyn LspEventSink>) {
        if let Ok(mut guard) = self.inner.sink.write() {
            *guard = Some(sink);
        }
    }

    pub fn get_status(&self, settings: &AppSettings) -> LspStatusInfo {
        let managed_installed = managed_clangd_binary(&self.inner.data_dir).is_file();
        if !settings.cpp_lsp_enabled {
            return LspStatusInfo {
                state: "disabled".to_string(),
                source: None,
                binary_path: None,
                managed_installed,
                progress_percent: None,
                detail: "C++ IntelliSense disabled in Settings".to_string(),
            };
        }
        let mut current = self
            .inner
            .status
            .read()
            .map(|g| g.clone())
            .unwrap_or_else(|_| LspStatusInfo {
                state: "idle".into(),
                source: None,
                binary_path: None,
                managed_installed,
                progress_percent: None,
                detail: String::new(),
            });
        current.managed_installed = managed_installed;
        current
    }

    pub async fn sync_document(&self, tab_id: String, code: String, settings: AppSettings) {
        if let Ok(mut docs) = self.inner.open_docs.write() {
            docs.insert(tab_id.clone(), code.clone());
        }

        if !settings.cpp_lsp_enabled {
            self.shutdown_active().await;
            self.update_status(LspStatusInfo {
                state: "disabled".into(),
                source: None,
                binary_path: None,
                managed_installed: managed_clangd_binary(&self.inner.data_dir).is_file(),
                progress_percent: None,
                detail: "C++ IntelliSense disabled".into(),
            });
            self.emit_diagnostics(LspDiagnosticsEvent {
                tab_id,
                version: 0,
                source: "fallback".into(),
                diagnostics: vec![],
            });
            return;
        }

        if let Some(client) = self.ensure_client(&settings, true).await {
            if client.sync_document(&tab_id, &code).await.is_ok() {
                return;
            }
            // Client died mid-sync; drop it and fall back for this cycle.
            self.shutdown_active().await;
        }

        // Clangd not ready yet (downloading or unavailable): schedule debounced g++ syntax check.
        self.schedule_fallback_check(tab_id, code, settings);
    }

    pub async fn close_document(&self, tab_id: &str) {
        if let Ok(mut docs) = self.inner.open_docs.write() {
            docs.remove(tab_id);
        }
        if let Ok(mut gens) = self.inner.fallback_generations.lock() {
            gens.remove(tab_id);
        }
        let client_opt = {
            let guard = self.inner.active.lock().await;
            guard.as_ref().map(|a| Arc::clone(&a.client))
        };
        if let Some(client) = client_opt {
            client.close_document(tab_id).await;
        }
    }

    pub async fn complete(
        &self,
        tab_id: &str,
        code: &str,
        line: u32,
        character: u32,
        trigger_character: Option<&str>,
        settings: &AppSettings,
    ) -> AppResult<Vec<LspCompletionItem>> {
        if !settings.cpp_lsp_enabled {
            return Ok(vec![]);
        }
        let Some(client) = self.ensure_client(settings, false).await else {
            return Ok(vec![]);
        };
        client
            .complete(tab_id, code, line, character, trigger_character)
            .await
            .or(Ok(vec![]))
    }

    pub async fn hover(
        &self,
        tab_id: &str,
        line: u32,
        character: u32,
        settings: &AppSettings,
    ) -> AppResult<Option<LspHoverResult>> {
        if !settings.cpp_lsp_enabled {
            return Ok(None);
        }
        let Some(client) = self.ensure_client(settings, false).await else {
            return Ok(None);
        };
        client.hover(tab_id, line, character).await.or(Ok(None))
    }

    pub async fn signature_help(
        &self,
        tab_id: &str,
        code: &str,
        line: u32,
        character: u32,
        trigger_character: Option<&str>,
        settings: &AppSettings,
    ) -> AppResult<Option<LspSignatureHelpResult>> {
        if !settings.cpp_lsp_enabled {
            return Ok(None);
        }
        let Some(client) = self.ensure_client(settings, false).await else {
            return Ok(None);
        };
        client
            .signature_help(tab_id, code, line, character, trigger_character)
            .await
            .or(Ok(None))
    }

    pub async fn format_document(
        &self,
        tab_id: &str,
        code: &str,
        file_path: Option<&str>,
        settings: &AppSettings,
    ) -> AppResult<Vec<LspTextEdit>> {
        if !settings.cpp_lsp_enabled {
            return Err(AppError::Toolchain(
                "C++ IntelliSense (clangd) is disabled in Settings.".into(),
            ));
        }
        let Some(client) = self.ensure_client(settings, false).await else {
            return Err(AppError::Toolchain(
                "clangd is not ready yet. Wait for managed clangd download or install it in Settings.".into(),
            ));
        };
        client.format_document(tab_id, code, file_path).await
    }

    pub async fn on_settings_changed(&self, settings: AppSettings) {
        if !settings.cpp_lsp_enabled {
            self.shutdown_active().await;
            self.update_status(LspStatusInfo {
                state: "disabled".into(),
                source: None,
                binary_path: None,
                managed_installed: managed_clangd_binary(&self.inner.data_dir).is_file(),
                progress_percent: None,
                detail: "C++ IntelliSense disabled".into(),
            });
            return;
        }

        let needs_restart = {
            let guard = self.inner.active.lock().await;
            match guard.as_ref() {
                None => true,
                Some(active) => {
                    !active.client.is_alive()
                        || active.config_fingerprint != config_fingerprint(&settings)
                }
            }
        };

        if needs_restart {
            self.shutdown_active().await;
            let docs: Vec<(String, String)> = self
                .inner
                .open_docs
                .read()
                .map(|m| m.iter().map(|(k, v)| (k.clone(), v.clone())).collect())
                .unwrap_or_default();

            if !docs.is_empty() {
                if let Some(client) = self.ensure_client(&settings, true).await {
                    for (tab_id, code) in docs {
                        let _ = client.sync_document(&tab_id, &code).await;
                    }
                }
            }
        }
    }

    pub async fn install_managed_clangd(&self, settings: AppSettings) -> AppResult<LspStatusInfo> {
        if self
            .inner
            .downloading
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Ok(self.get_status(&settings));
        }

        // Stop any existing managed clangd before replacing files on Windows.
        self.shutdown_active().await;
        self.inner
            .auto_download_attempted
            .store(true, Ordering::SeqCst);

        self.update_status(LspStatusInfo {
            state: "downloading".into(),
            source: Some("managed".into()),
            binary_path: None,
            managed_installed: managed_clangd_binary(&self.inner.data_dir).is_file(),
            progress_percent: Some(0),
            detail: format!("Downloading clangd {CLANGD_VERSION}..."),
        });

        let svc = self.clone();
        let res = download_and_install_clangd(&self.inner.data_dir, move |pct| {
            svc.update_status(LspStatusInfo {
                state: "downloading".into(),
                source: Some("managed".into()),
                binary_path: None,
                managed_installed: false,
                progress_percent: Some(pct),
                detail: if pct >= 94 {
                    format!("Extracting clangd {CLANGD_VERSION}...")
                } else {
                    format!("Downloading clangd {CLANGD_VERSION} ({pct}%)")
                },
            });
        })
        .await;

        self.inner.downloading.store(false, Ordering::SeqCst);

        match res {
            Ok(_) => {
                // Start clangd immediately and re-sync all open C++ tabs.
                let docs: Vec<(String, String)> = self
                    .inner
                    .open_docs
                    .read()
                    .map(|m| m.iter().map(|(k, v)| (k.clone(), v.clone())).collect())
                    .unwrap_or_default();

                if settings.cpp_lsp_enabled {
                    if let Some(client) = self.start_client_if_present(&settings).await {
                        for (tab_id, code) in docs {
                            let _ = client.sync_document(&tab_id, &code).await;
                        }
                    }
                }
                Ok(self.get_status(&settings))
            }
            Err(err) => {
                self.update_status(LspStatusInfo {
                    state: "fallback".into(),
                    source: None,
                    binary_path: None,
                    managed_installed: managed_clangd_binary(&self.inner.data_dir).is_file(),
                    progress_percent: None,
                    detail: format!("g++ fallback ({err})"),
                });
                Err(err)
            }
        }
    }

    pub async fn uninstall_managed_clangd(&self, settings: AppSettings) -> AppResult<LspStatusInfo> {
        self.shutdown_active().await;
        uninstall_managed_clangd(&self.inner.data_dir)?;
        // Prevent immediate auto-re-download right after user explicitly removes it.
        self.inner
            .auto_download_attempted
            .store(true, Ordering::SeqCst);

        if settings.cpp_lsp_enabled {
            if let Some((bin, src)) =
                resolve_clangd(settings.clangd_path.as_deref(), &self.inner.data_dir)
            {
                self.update_status(LspStatusInfo {
                    state: "idle".into(),
                    source: Some(src.as_str().into()),
                    binary_path: Some(bin.to_string_lossy().to_string()),
                    managed_installed: false,
                    progress_percent: None,
                    detail: format!("Ready ({})", src.as_str()),
                });
            } else {
                self.update_status(LspStatusInfo {
                    state: "fallback".into(),
                    source: None,
                    binary_path: None,
                    managed_installed: false,
                    progress_percent: None,
                    detail: "Managed clangd removed (using g++ fallback)".into(),
                });
            }
        }
        Ok(self.get_status(&settings))
    }

    async fn ensure_client(
        &self,
        settings: &AppSettings,
        allow_auto_download: bool,
    ) -> Option<Arc<ClangdClient>> {
        if let Some(client) = self.start_client_if_present(settings).await {
            return Some(client);
        }

        if allow_auto_download
            && !self.inner.downloading.load(Ordering::SeqCst)
            && !self
                .inner
                .auto_download_attempted
                .swap(true, Ordering::SeqCst)
        {
            let svc = self.clone();
            let settings_clone = settings.clone();
            tokio::spawn(async move {
                let _ = svc.install_managed_clangd(settings_clone).await;
            });
        } else if !self.inner.downloading.load(Ordering::SeqCst) {
            self.update_status(LspStatusInfo {
                state: "fallback".into(),
                source: None,
                binary_path: None,
                managed_installed: false,
                progress_percent: None,
                detail: "clangd unavailable — using g++ syntax check".into(),
            });
        }
        None
    }

    async fn start_client_if_present(&self, settings: &AppSettings) -> Option<Arc<ClangdClient>> {
        let desired_fp = config_fingerprint(settings);

        {
            let guard = self.inner.active.lock().await;
            if let Some(active) = guard.as_ref() {
                if active.client.is_alive() && active.config_fingerprint == desired_fp {
                    return Some(Arc::clone(&active.client));
                }
            }
        }

        let (bin_path, source) =
            resolve_clangd(settings.clangd_path.as_deref(), &self.inner.data_dir)?;

        let mut guard = self.inner.active.lock().await;
        if let Some(active) = guard.as_ref() {
            if active.client.is_alive() && active.config_fingerprint == desired_fp {
                return Some(Arc::clone(&active.client));
            }
            active.client.shutdown().await;
            *guard = None;
        }

        let Some(cpp_profile) = settings.profiles.get(&Language::Cpp).cloned() else {
            return None;
        };

        self.update_status(LspStatusInfo {
            state: "starting".into(),
            source: Some(source.as_str().into()),
            binary_path: Some(bin_path.to_string_lossy().to_string()),
            managed_installed: managed_clangd_binary(&self.inner.data_dir).is_file(),
            progress_percent: None,
            detail: format!("Starting clangd ({})...", source.as_str()),
        });

        let diag_svc = self.clone();
        let exit_svc = self.clone();
        match ClangdClient::start(
            &bin_path,
            self.inner.workspace_dir.clone(),
            &cpp_profile,
            Arc::new(move |ev| diag_svc.emit_diagnostics(ev)),
            Arc::new(move || {
                if !exit_svc.inner.downloading.load(Ordering::SeqCst) {
                    let cur_state = exit_svc
                        .inner
                        .status
                        .read()
                        .map(|s| s.state.clone())
                        .unwrap_or_default();
                    if cur_state == "ready" {
                        exit_svc.update_status(LspStatusInfo {
                            state: "fallback".into(),
                            source: None,
                            binary_path: None,
                            managed_installed: managed_clangd_binary(&exit_svc.inner.data_dir)
                                .is_file(),
                            progress_percent: None,
                            detail: "clangd stopped — using g++ fallback".into(),
                        });
                    }
                }
            }),
        )
        .await
        {
            Ok(client) => {
                self.update_status(LspStatusInfo {
                    state: "ready".into(),
                    source: Some(source.as_str().into()),
                    binary_path: Some(bin_path.to_string_lossy().to_string()),
                    managed_installed: managed_clangd_binary(&self.inner.data_dir).is_file(),
                    progress_percent: None,
                    detail: format!("clangd ready ({})", source.as_str()),
                });
                let ret = Arc::clone(&client);
                *guard = Some(ActiveClientState {
                    client,
                    config_fingerprint: desired_fp,
                    source,
                    binary_path: bin_path,
                });
                Some(ret)
            }
            Err(err) => {
                self.update_status(LspStatusInfo {
                    state: "fallback".into(),
                    source: Some(source.as_str().into()),
                    binary_path: Some(bin_path.to_string_lossy().to_string()),
                    managed_installed: managed_clangd_binary(&self.inner.data_dir).is_file(),
                    progress_percent: None,
                    detail: format!("clangd failed ({err}) — using g++ fallback"),
                });
                None
            }
        }
    }

    async fn shutdown_active(&self) {
        let mut guard = self.inner.active.lock().await;
        if let Some(active) = guard.take() {
            let _ = (&active.source, &active.binary_path);
            active.client.shutdown().await;
        }
    }

    fn schedule_fallback_check(&self, tab_id: String, code: String, settings: AppSettings) {
        let Some(profile) = settings.profiles.get(&Language::Cpp).cloned() else {
            return;
        };

        let generation = {
            let Ok(mut gens) = self.inner.fallback_generations.lock() else {
                return;
            };
            let entry = gens.entry(tab_id.clone()).or_insert(0);
            *entry += 1;
            *entry
        };

        let svc = self.clone();
        let use_pch = settings.cpp_pch_enabled;
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
            if !svc.is_latest_generation(&tab_id, generation) {
                return;
            }

            // Skip fallback if clangd became ready in the meantime.
            if let Ok(guard) = svc.inner.active.try_lock() {
                if guard.as_ref().map(|a| a.client.is_alive()).unwrap_or(false) {
                    return;
                }
            }

            let pch_flags = svc
                .inner
                .compiler
                .cached_pch_flags(&code, &profile, use_pch)
                .await;
            let diagnostics = run_cpp_syntax_check(&code, &profile, &pch_flags).await;

            if !svc.is_latest_generation(&tab_id, generation) {
                return;
            }
            svc.emit_diagnostics(LspDiagnosticsEvent {
                tab_id,
                version: generation as i32,
                source: "fallback".into(),
                diagnostics,
            });
        });
    }

    fn is_latest_generation(&self, tab_id: &str, generation: u64) -> bool {
        self.inner
            .fallback_generations
            .lock()
            .ok()
            .and_then(|m| m.get(tab_id).copied())
            .map(|latest| latest == generation)
            .unwrap_or(false)
    }

    fn update_status(&self, status: LspStatusInfo) {
        if let Ok(mut guard) = self.inner.status.write() {
            *guard = status.clone();
        }
        if let Ok(guard) = self.inner.sink.read() {
            if let Some(sink) = guard.as_ref() {
                sink.emit_status(status);
            }
        }
    }

    fn emit_diagnostics(&self, event: LspDiagnosticsEvent) {
        if let Ok(guard) = self.inner.sink.read() {
            if let Some(sink) = guard.as_ref() {
                sink.emit_diagnostics(event);
            }
        }
    }
}

fn config_fingerprint(settings: &AppSettings) -> String {
    let cpp = settings.profiles.get(&Language::Cpp);
    let compiler = cpp.map(|p| p.compiler_path.as_str()).unwrap_or("");
    let flags = cpp
        .map(|p| p.compile_flags.join("\0"))
        .unwrap_or_default();
    let custom = settings.clangd_path.as_deref().unwrap_or("");
    format!("{compiler}||{flags}||{custom}")
}

#[allow(dead_code)]
fn _assert_profile(_: &LanguageProfile) {}

#[cfg(test)]
mod live_tests {
    use super::*;
    use crate::toolchain::default_settings;
    use tempfile::tempdir;

    #[tokio::test]
    #[ignore = "downloads official clangd release and tests live LSP end-to-end"]
    async fn live_managed_clangd_completion_hover_sig_format_smoke() {
        let tmp = tempdir().unwrap();
        let data_dir = tmp.path().join("data");
        let cache_dir = tmp.path().join("cache");
        let compiler = CompilerService::new(cache_dir.clone()).unwrap();
        let lsp = LspService::new(data_dir.clone(), cache_dir, compiler);

        let diags_received = Arc::new(Mutex::new(Vec::<LspDiagnosticsEvent>::new()));
        struct CaptureSink(Arc<Mutex<Vec<LspDiagnosticsEvent>>>);
        impl LspEventSink for CaptureSink {
            fn emit_status(&self, status: LspStatusInfo) {
                println!("[status] {} - {}", status.state, status.detail);
            }
            fn emit_diagnostics(&self, event: LspDiagnosticsEvent) {
                println!("[diags] tab={} count={}", event.tab_id, event.diagnostics.len());
                for d in &event.diagnostics {
                    println!("  L{}:{:?} {:?}: {}", d.line, d.column, d.severity, d.message);
                }
                self.0.lock().unwrap().push(event);
            }
        }
        lsp.set_event_sink(Arc::new(CaptureSink(Arc::clone(&diags_received))));

        let settings = default_settings();
        let status = lsp.install_managed_clangd(settings.clone()).await.unwrap();
        println!("Installed status: {:?}", status);
        assert!(status.managed_installed);

        let valid_code = "#include <bits/stdc++.h>\nusing namespace std;\nint main(){\nvector<int> v;\nv.push_back(42);\nreturn 0;\n}\n";
        lsp.sync_document("t1".into(), valid_code.into(), settings.clone())
            .await;

        // Wait for clangd to finish building the <bits/stdc++.h> preamble and publish diagnostics.
        for _ in 0..40 {
            if !diags_received.lock().unwrap().is_empty() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        let first_diags = diags_received.lock().unwrap().last().cloned();
        assert!(first_diags.is_some(), "expected publishDiagnostics from clangd");
        let errors: Vec<_> = first_diags
            .unwrap()
            .diagnostics
            .into_iter()
            .filter(|d| d.severity == crate::models::DiagnosticSeverity::Error)
            .collect();
        assert!(
            errors.is_empty(),
            "expected 0 errors on valid <bits/stdc++.h> code, got: {:?}",
            errors
        );

        let sample = "#include <bits/stdc++.h>\nusing namespace std;\nint main(){\nvector<int> v;\nv.\nreturn 0;\n}\n";
        let items = lsp
            .complete("t1", sample, 4, 2, Some("."), &settings)
            .await
            .unwrap();
        println!("Completion items after 'v.': {}", items.len());
        assert!(
            items.iter().any(|i| i.label.contains("push_back")),
            "expected push_back in clangd completion, got: {:?}",
            items.iter().take(10).map(|i| &i.label).collect::<Vec<_>>()
        );

        lsp.sync_document("t1".into(), valid_code.into(), settings.clone())
            .await;
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;

        let hover = lsp.hover("t1", 4, 4, &settings).await.unwrap();
        println!("Hover on push_back: {:?}", hover);
        assert!(hover.is_some(), "expected hover info on push_back");

        let sig_code = "#include <bits/stdc++.h>\nusing namespace std;\nint main(){\nvector<int> v;\nv.push_back(\nreturn 0;\n}\n";
        let sig = lsp
            .signature_help("t1", sig_code, 4, 12, Some("("), &settings)
            .await
            .unwrap();
        println!("Signature help: {:?}", sig);
        assert!(sig.is_some(), "expected signature help on v.push_back(");

        let edits = lsp
            .format_document("t1", valid_code, None, &settings)
            .await
            .unwrap();
        println!("Format edits: {}", edits.len());
        assert!(!edits.is_empty(), "expected formatting edits for unindented code");

        lsp.shutdown_active().await;
    }
}
