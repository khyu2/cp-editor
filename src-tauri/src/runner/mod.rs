pub mod executor;
pub mod limiter;
pub mod output_store;
pub mod platform;

use crate::compiler::{CompileOptions, CompiledArtifact, CompilerService};
use crate::models::{
    CompileOutcome, LanguageProfile, RunCaseFinishEvent, RunCaseStartEvent, RunCompileEvent,
    RunCompletedEvent, RunRequest,
};
use crate::runner::executor::{run_single_case, CaseExecOptions};
use crate::runner::output_store::OutputStore;
use crate::runner::platform::kill_process_tree;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use tokio::sync::{watch, Semaphore};

#[derive(Debug, Clone)]
pub enum RunEvent {
    Compile(RunCompileEvent),
    CaseStarted(RunCaseStartEvent),
    CaseFinished(RunCaseFinishEvent),
    Completed(RunCompletedEvent),
}

impl RunEvent {
    pub fn emit_to(&self, app: &AppHandle) {
        match self {
            RunEvent::Compile(payload) => {
                let _ = app.emit("run:compile", payload);
            }
            RunEvent::CaseStarted(payload) => {
                let _ = app.emit("run:case-started", payload);
            }
            RunEvent::CaseFinished(payload) => {
                let _ = app.emit("run:case-finished", payload);
            }
            RunEvent::Completed(payload) => {
                let _ = app.emit("run:completed", payload);
            }
        }
    }
}

pub type RunEventCallback = Arc<dyn Fn(RunEvent) + Send + Sync>;

struct ActiveRunHandle {
    run_id: String,
    cancel_tx: watch::Sender<bool>,
    active_pids: Arc<Mutex<HashSet<u32>>>,
}

#[derive(Clone)]
pub struct RunManager {
    active_runs: Arc<Mutex<HashMap<String, ActiveRunHandle>>>,
    compiler: CompilerService,
    output_store: OutputStore,
}

impl RunManager {
    pub fn new(compiler: CompilerService, output_store: OutputStore) -> Self {
        Self {
            active_runs: Arc::new(Mutex::new(HashMap::new())),
            compiler,
            output_store,
        }
    }

    pub fn output_store(&self) -> &OutputStore {
        &self.output_store
    }

    pub fn cancel_tab(&self, tab_id: &str) {
        let handle = self
            .active_runs
            .lock()
            .ok()
            .and_then(|mut map| map.remove(tab_id));
        if let Some(h) = handle {
            let _ = h.cancel_tx.send(true);
            if let Ok(pids) = h.active_pids.lock() {
                for &pid in pids.iter() {
                    kill_process_tree(pid);
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn start_run(
        &self,
        request: RunRequest,
        profile: LanguageProfile,
        compile_options: CompileOptions,
        default_ole_bytes: usize,
        default_concurrency: usize,
        on_event: RunEventCallback,
    ) {
        self.cancel_tab(&request.tab_id);

        let (cancel_tx, cancel_rx) = watch::channel(false);
        let active_pids = Arc::new(Mutex::new(HashSet::new()));

        if let Ok(mut map) = self.active_runs.lock() {
            map.insert(
                request.tab_id.clone(),
                ActiveRunHandle {
                    run_id: request.run_id.clone(),
                    cancel_tx,
                    active_pids: Arc::clone(&active_pids),
                },
            );
        }

        let runs_ref = Arc::clone(&self.active_runs);
        let compiler = self.compiler.clone();
        let output_store = self.output_store.clone();
        tauri::async_runtime::spawn(execute_run(
            runs_ref,
            compiler,
            output_store,
            active_pids,
            cancel_rx,
            request,
            profile,
            compile_options,
            default_ole_bytes,
            default_concurrency,
            on_event,
        ));
    }
}

#[allow(clippy::too_many_arguments)]
async fn execute_run(
    runs_ref: Arc<Mutex<HashMap<String, ActiveRunHandle>>>,
    compiler: CompilerService,
    output_store: OutputStore,
    active_pids: Arc<Mutex<HashSet<u32>>>,
    cancel_rx: watch::Receiver<bool>,
    request: RunRequest,
    profile: LanguageProfile,
    compile_options: CompileOptions,
    default_ole_bytes: usize,
    default_concurrency: usize,
    on_event: RunEventCallback,
) {
    let tab_id = request.tab_id.clone();
    let run_id = request.run_id.clone();

    let cancelled = if let Some(artifact) =
        compile_for_run(&compiler, &request, &profile, compile_options, &on_event).await
    {
        if *cancel_rx.borrow() {
            true
        } else {
            execute_cases(
                request,
                artifact,
                default_ole_bytes,
                default_concurrency,
                &active_pids,
                &output_store,
                &cancel_rx,
                &on_event,
            )
            .await;
            *cancel_rx.borrow()
        }
    } else {
        false
    };

    cleanup_handle(&runs_ref, &tab_id, &run_id);
    on_event(RunEvent::Completed(RunCompletedEvent {
        run_id,
        tab_id,
        cancelled,
    }));
}

async fn compile_for_run(
    compiler: &CompilerService,
    request: &RunRequest,
    profile: &LanguageProfile,
    compile_options: CompileOptions,
    on_event: &RunEventCallback,
) -> Option<Arc<CompiledArtifact>> {
    let compile_res = compiler
        .compile(request.language, &request.code, profile, compile_options)
        .await;

    let (outcome, artifact) = match compile_res {
        Ok((outcome, artifact)) => (outcome, artifact.map(Arc::new)),
        Err(err) => (
            CompileOutcome {
                success: false,
                elapsed_ms: 0,
                stderr: err.to_string(),
                diagnostics: vec![],
                cache_hit: false,
                pch_used: false,
            },
            None,
        ),
    };

    on_event(RunEvent::Compile(RunCompileEvent {
        run_id: request.run_id.clone(),
        tab_id: request.tab_id.clone(),
        outcome,
    }));

    artifact
}

#[allow(clippy::too_many_arguments)]
async fn execute_cases(
    request: RunRequest,
    artifact: Arc<CompiledArtifact>,
    default_ole_bytes: usize,
    default_concurrency: usize,
    active_pids: &Arc<Mutex<HashSet<u32>>>,
    output_store: &OutputStore,
    cancel_rx: &watch::Receiver<bool>,
    on_event: &RunEventCallback,
) {
    let concurrency = request
        .max_concurrency
        .unwrap_or(default_concurrency)
        .max(1);
    let ole_limit_bytes = request.ole_limit_bytes.unwrap_or(default_ole_bytes);
    let semaphore = Arc::new(Semaphore::new(concurrency));
    let opts = Arc::new(CaseExecOptions {
        time_limit_ms: request.time_limit_ms,
        memory_limit_mb: request.memory_limit_mb,
        ole_limit_bytes,
        checker: request.checker,
    });

    let mut handles = Vec::with_capacity(request.cases.len());
    for case in request.cases {
        let sem = Arc::clone(&semaphore);
        let art = Arc::clone(&artifact);
        let opts = Arc::clone(&opts);
        let pids = Arc::clone(active_pids);
        let store = output_store.clone();
        let rx = cancel_rx.clone();
        let emit = Arc::clone(on_event);
        let run_id = request.run_id.clone();
        let tab_id = request.tab_id.clone();

        handles.push(tokio::spawn(async move {
            let _permit = match sem.acquire_owned().await {
                Ok(p) => p,
                Err(_) => return,
            };

            if *rx.borrow() {
                return;
            }

            emit(RunEvent::CaseStarted(RunCaseStartEvent {
                run_id: run_id.clone(),
                tab_id: tab_id.clone(),
                case_id: case.id.clone(),
            }));

            let result = run_single_case(&art, &case, &opts, &pids, &store, rx).await;

            emit(RunEvent::CaseFinished(RunCaseFinishEvent {
                run_id,
                tab_id,
                result,
            }));
        }));
    }

    for h in handles {
        let _ = h.await;
    }
}

fn cleanup_handle(
    runs: &Arc<Mutex<HashMap<String, ActiveRunHandle>>>,
    tab_id: &str,
    run_id: &str,
) {
    if let Ok(mut map) = runs.lock() {
        let should_remove = map.get(tab_id).is_some_and(|h| h.run_id == run_id);
        if should_remove {
            map.remove(tab_id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CheckerMode, Language, TestCaseInput, Verdict};
    use crate::toolchain::detect::detect_toolchains;
    use std::sync::mpsc;
    use std::time::Duration;
    use tempfile::tempdir;

    fn collect_until_completed(rx: &mpsc::Receiver<RunEvent>, timeout: Duration) -> Vec<RunEvent> {
        let mut events = Vec::new();
        loop {
            let event = rx
                .recv_timeout(timeout)
                .expect("timed out waiting for run events");
            let done = matches!(event, RunEvent::Completed(_));
            events.push(event);
            if done {
                return events;
            }
        }
    }

    #[test]
    fn start_run_works_outside_tokio_runtime() {
        let dir = tempdir().unwrap();
        let compiler = CompilerService::new(dir.path().to_path_buf()).unwrap();
        let detected = detect_toolchains();
        let py_profile = detected
            .recommended
            .get(&Language::Python)
            .cloned()
            .expect("python profile");

        let manager = RunManager::new(compiler, OutputStore::new());
        let (tx, rx) = mpsc::channel();

        manager.start_run(
            RunRequest {
                run_id: "run-sync-1".into(),
                tab_id: "tab-1".into(),
                language: Language::Python,
                code: "a, b = map(int, input().split())\nprint(a + b)\n".into(),
                cases: vec![
                    TestCaseInput {
                        id: "c1".into(),
                        input: "2 3\n".into(),
                        expected: "5\n".into(),
                    },
                    TestCaseInput {
                        id: "c2".into(),
                        input: "10 20\n".into(),
                        expected: "30\n".into(),
                    },
                ],
                time_limit_ms: 2000,
                memory_limit_mb: 256,
                checker: CheckerMode::TokenIgnoreWhitespace,
                ole_limit_bytes: Some(64 * 1024),
                max_concurrency: Some(2),
            },
            py_profile,
            CompileOptions::default(),
            64 * 1024,
            2,
            Arc::new(move |event| {
                let _ = tx.send(event);
            }),
        );

        let events = collect_until_completed(&rx, Duration::from_secs(10));

        assert!(events.iter().any(|e| matches!(
            e,
            RunEvent::Compile(c) if c.outcome.success
        )));

        let finished_verdicts: Vec<Verdict> = events
            .iter()
            .filter_map(|e| match e {
                RunEvent::CaseFinished(f) => Some(f.result.verdict),
                _ => None,
            })
            .collect();
        assert_eq!(finished_verdicts, vec![Verdict::Ac, Verdict::Ac]);

        assert!(matches!(
            events.last(),
            Some(RunEvent::Completed(done)) if !done.cancelled && done.run_id == "run-sync-1"
        ));
    }

    #[test]
    fn cancel_tab_stops_active_run_outside_tokio_runtime() {
        let dir = tempdir().unwrap();
        let compiler = CompilerService::new(dir.path().to_path_buf()).unwrap();
        let detected = detect_toolchains();
        let py_profile = detected
            .recommended
            .get(&Language::Python)
            .cloned()
            .expect("python profile");

        let manager = RunManager::new(compiler, OutputStore::new());
        let (tx, rx) = mpsc::channel();

        manager.start_run(
            RunRequest {
                run_id: "run-cancel-1".into(),
                tab_id: "tab-cancel".into(),
                language: Language::Python,
                code: "import time\ntime.sleep(5)\n".into(),
                cases: vec![TestCaseInput {
                    id: "c1".into(),
                    input: "".into(),
                    expected: "".into(),
                }],
                time_limit_ms: 5000,
                memory_limit_mb: 256,
                checker: CheckerMode::TokenIgnoreWhitespace,
                ole_limit_bytes: Some(64 * 1024),
                max_concurrency: Some(1),
            },
            py_profile,
            CompileOptions::default(),
            64 * 1024,
            1,
            Arc::new(move |event| {
                let _ = tx.send(event);
            }),
        );

        loop {
            let ev = rx
                .recv_timeout(Duration::from_secs(5))
                .expect("timed out waiting for case start");
            if matches!(ev, RunEvent::CaseStarted(_)) {
                break;
            }
        }

        manager.cancel_tab("tab-cancel");
        let remaining = collect_until_completed(&rx, Duration::from_secs(5));
        assert!(matches!(
            remaining.last(),
            Some(RunEvent::Completed(done)) if done.cancelled && done.run_id == "run-cancel-1"
        ));
    }
}
