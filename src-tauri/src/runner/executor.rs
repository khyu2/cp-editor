use crate::checker::{
    build_diff, evaluate_output, truncate_preview, DIFF_MAX_LINES, PREVIEW_LIMIT_BYTES,
};
use crate::compiler::CompiledArtifact;
use crate::models::{CaseRunResult, CheckerMode, PreviewText, TestCaseInput, Verdict};
use crate::runner::limiter::{read_stream_capped, CappedReadResult};
use crate::runner::platform::{configure_isolated_command, kill_process_tree};
use std::collections::HashSet;
use std::process::{ExitStatus, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncRead, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::{watch, Notify};
use tokio::task::JoinHandle;

pub struct CaseExecOptions {
    pub time_limit_ms: u64,
    pub ole_limit_bytes: usize,
    pub checker: CheckerMode,
}

enum OutcomeState {
    Exited(std::io::Result<ExitStatus>),
    TimedOut,
    Ole,
    Cancelled,
}

pub async fn run_single_case(
    artifact: &CompiledArtifact,
    case: &TestCaseInput,
    opts: &CaseExecOptions,
    active_pids: &Arc<Mutex<HashSet<u32>>>,
    mut cancel_rx: watch::Receiver<bool>,
) -> CaseRunResult {
    if *cancel_rx.borrow() {
        return killed_result(&case.id, 0);
    }

    let mut cmd = Command::new(&artifact.command);
    cmd.args(&artifact.args)
        .current_dir(&artifact.cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    configure_isolated_command(&mut cmd);

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => return spawn_error_result(&case.id, err),
    };

    let pid = child.id();
    register_pid(active_pids, pid);

    let stdin_task = spawn_stdin_writer(child.stdin.take(), case.input.as_bytes().to_vec());
    let ole_notify = Arc::new(Notify::new());

    let stdout_task = spawn_capped_reader(
        child.stdout.take(),
        opts.ole_limit_bytes,
        Arc::clone(&ole_notify),
    );
    let stderr_task =
        spawn_capped_reader(child.stderr.take(), opts.ole_limit_bytes, Arc::clone(&ole_notify));

    let started = Instant::now();
    let timeout = Duration::from_millis(opts.time_limit_ms.max(100));

    let state = tokio::select! {
        status = child.wait() => OutcomeState::Exited(status),
        _ = tokio::time::sleep(timeout) => OutcomeState::TimedOut,
        _ = ole_notify.notified() => OutcomeState::Ole,
        _ = wait_for_cancel(&mut cancel_rx) => OutcomeState::Cancelled,
    };

    let elapsed_ms = started.elapsed().as_millis() as u64;

    if !matches!(state, OutcomeState::Exited(_)) {
        if let Some(p) = pid {
            kill_process_tree(p);
        }
        let _ = child.kill().await;
        let _ = child.wait().await;
    }

    unregister_pid(active_pids, pid);
    stdin_task.abort();

    let (stdout_raw, stdout_ole) = collect_stream(stdout_task).await;
    let (stderr_raw, stderr_ole) = collect_stream(stderr_task).await;

    build_verdict_result(
        case,
        opts,
        state,
        elapsed_ms,
        &stdout_raw,
        &stderr_raw,
        stdout_ole || stderr_ole,
    )
}

fn spawn_stdin_writer(
    stdin: Option<tokio::process::ChildStdin>,
    data: Vec<u8>,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        if let Some(mut pipe) = stdin {
            let _ = pipe.write_all(&data).await;
            let _ = pipe.shutdown().await;
        }
    })
}

async fn wait_for_cancel(cancel_rx: &mut watch::Receiver<bool>) {
    while !*cancel_rx.borrow_and_update() {
        if cancel_rx.changed().await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

fn spawn_capped_reader<R: AsyncRead + Unpin + Send + 'static>(
    pipe: Option<R>,
    limit_bytes: usize,
    ole_notify: Arc<Notify>,
) -> JoinHandle<std::io::Result<CappedReadResult>> {
    tokio::spawn(async move {
        let Some(reader) = pipe else {
            return Ok(CappedReadResult {
                bytes: vec![],
                exceeded: false,
            });
        };
        let res = read_stream_capped(reader, limit_bytes).await;
        if let Ok(ref r) = res {
            if r.exceeded {
                ole_notify.notify_one();
            }
        }
        res
    })
}

async fn collect_stream(
    handle: JoinHandle<std::io::Result<CappedReadResult>>,
) -> (String, bool) {
    match handle.await {
        Ok(Ok(r)) => (String::from_utf8_lossy(&r.bytes).to_string(), r.exceeded),
        _ => (String::new(), false),
    }
}

fn build_verdict_result(
    case: &TestCaseInput,
    opts: &CaseExecOptions,
    state: OutcomeState,
    elapsed_ms: u64,
    stdout_raw: &str,
    stderr_raw: &str,
    stream_ole: bool,
) -> CaseRunResult {
    let stdout = truncate_preview(stdout_raw, PREVIEW_LIMIT_BYTES);
    let stderr = truncate_preview(stderr_raw, PREVIEW_LIMIT_BYTES);

    match state {
        OutcomeState::Cancelled => killed_result(&case.id, elapsed_ms),
        OutcomeState::TimedOut => CaseRunResult {
            case_id: case.id.clone(),
            verdict: Verdict::Tle,
            time_ms: elapsed_ms,
            memory_kb: None,
            exit_code: None,
            stdout,
            stderr,
            diff: vec![],
            message: Some(format!("Exceeded {} ms limit", opts.time_limit_ms)),
        },
        OutcomeState::Ole => ole_result(&case.id, elapsed_ms, opts.ole_limit_bytes, stdout, stderr),
        OutcomeState::Exited(status_res) => {
            if stream_ole {
                return ole_result(&case.id, elapsed_ms, opts.ole_limit_bytes, stdout, stderr);
            }
            let exit_code = status_res.as_ref().ok().and_then(|s| s.code());
            let success = status_res.as_ref().map(|s| s.success()).unwrap_or(false);
            if !success {
                return CaseRunResult {
                    case_id: case.id.clone(),
                    verdict: Verdict::Re,
                    time_ms: elapsed_ms,
                    memory_kb: None,
                    exit_code,
                    stdout,
                    stderr,
                    diff: vec![],
                    message: Some(match exit_code {
                        Some(code) => format!("Exited with status {code}"),
                        None => "Terminated by signal".to_string(),
                    }),
                };
            }

            let is_ac = evaluate_output(&case.expected, stdout_raw, &opts.checker);
            let diff = if is_ac {
                vec![]
            } else {
                build_diff(&case.expected, stdout_raw, DIFF_MAX_LINES)
            };

            CaseRunResult {
                case_id: case.id.clone(),
                verdict: if is_ac { Verdict::Ac } else { Verdict::Wa },
                time_ms: elapsed_ms,
                memory_kb: None,
                exit_code,
                stdout,
                stderr,
                diff,
                message: None,
            }
        }
    }
}

fn register_pid(active_pids: &Arc<Mutex<HashSet<u32>>>, pid: Option<u32>) {
    if let (Some(p), Ok(mut guard)) = (pid, active_pids.lock()) {
        guard.insert(p);
    }
}

fn unregister_pid(active_pids: &Arc<Mutex<HashSet<u32>>>, pid: Option<u32>) {
    if let (Some(p), Ok(mut guard)) = (pid, active_pids.lock()) {
        guard.remove(&p);
    }
}

fn empty_preview() -> PreviewText {
    PreviewText {
        text: String::new(),
        truncated: false,
        total_bytes: 0,
    }
}

fn spawn_error_result(case_id: &str, err: std::io::Error) -> CaseRunResult {
    CaseRunResult {
        case_id: case_id.to_string(),
        verdict: Verdict::Re,
        time_ms: 0,
        memory_kb: None,
        exit_code: None,
        stdout: empty_preview(),
        stderr: truncate_preview(&err.to_string(), PREVIEW_LIMIT_BYTES),
        diff: vec![],
        message: Some(format!("Failed to start process: {err}")),
    }
}

fn ole_result(
    case_id: &str,
    time_ms: u64,
    ole_limit_bytes: usize,
    stdout: PreviewText,
    stderr: PreviewText,
) -> CaseRunResult {
    CaseRunResult {
        case_id: case_id.to_string(),
        verdict: Verdict::Ole,
        time_ms,
        memory_kb: None,
        exit_code: None,
        stdout,
        stderr,
        diff: vec![],
        message: Some(format!("Output exceeded {} KB limit", ole_limit_bytes / 1024)),
    }
}

fn killed_result(case_id: &str, time_ms: u64) -> CaseRunResult {
    CaseRunResult {
        case_id: case_id.to_string(),
        verdict: Verdict::Killed,
        time_ms,
        memory_kb: None,
        exit_code: None,
        stdout: empty_preview(),
        stderr: empty_preview(),
        diff: vec![],
        message: Some("Cancelled by user".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compiler::compile_source;
    use crate::models::Language;
    use crate::toolchain::detect::detect_toolchains;

    #[tokio::test]
    async fn executes_python_ac_wa_tle_ole_re() {
        let detected = detect_toolchains();
        let py_profile = detected.recommended.get(&Language::Python).unwrap();

        let ac_code = "import sys\na, b = map(int, input().split())\nprint('dbg', file=sys.stderr)\nprint(a + b)\n";
        let (outcome, artifact) = compile_source(Language::Python, ac_code, py_profile, 256)
            .await
            .unwrap();
        assert!(outcome.success);
        let artifact = artifact.unwrap();

        let active_pids = Arc::new(Mutex::new(HashSet::new()));
        let (_tx, rx) = watch::channel(false);
        let opts = CaseExecOptions {
            time_limit_ms: 2000,
            ole_limit_bytes: 64 * 1024,
            checker: CheckerMode::TokenIgnoreWhitespace,
        };

        let ac_res = run_single_case(
            &artifact,
            &TestCaseInput {
                id: "1".into(),
                input: "3 4\n".into(),
                expected: "7\n".into(),
            },
            &opts,
            &active_pids,
            rx.clone(),
        )
        .await;
        assert_eq!(ac_res.verdict, Verdict::Ac);
        assert_eq!(ac_res.stderr.text.trim(), "dbg");

        let wa_res = run_single_case(
            &artifact,
            &TestCaseInput {
                id: "2".into(),
                input: "3 4\n".into(),
                expected: "8\n".into(),
            },
            &opts,
            &active_pids,
            rx.clone(),
        )
        .await;
        assert_eq!(wa_res.verdict, Verdict::Wa);
        assert!(!wa_res.diff.is_empty());

        let tle_code = "import time\ntime.sleep(5)\n";
        let (_, tle_art) = compile_source(Language::Python, tle_code, py_profile, 256)
            .await
            .unwrap();
        let tle_opts = CaseExecOptions {
            time_limit_ms: 200,
            ole_limit_bytes: 64 * 1024,
            checker: CheckerMode::TokenIgnoreWhitespace,
        };
        let tle_res = run_single_case(
            &tle_art.unwrap(),
            &TestCaseInput {
                id: "3".into(),
                input: "".into(),
                expected: "".into(),
            },
            &tle_opts,
            &active_pids,
            rx.clone(),
        )
        .await;
        assert_eq!(tle_res.verdict, Verdict::Tle);

        let ole_code = "print('x' * 50000)\n";
        let (_, ole_art) = compile_source(Language::Python, ole_code, py_profile, 256)
            .await
            .unwrap();
        let ole_opts = CaseExecOptions {
            time_limit_ms: 2000,
            ole_limit_bytes: 1024,
            checker: CheckerMode::TokenIgnoreWhitespace,
        };
        let ole_res = run_single_case(
            &ole_art.unwrap(),
            &TestCaseInput {
                id: "4".into(),
                input: "".into(),
                expected: "".into(),
            },
            &ole_opts,
            &active_pids,
            rx,
        )
        .await;
        assert_eq!(ole_res.verdict, Verdict::Ole);
    }

    #[tokio::test]
    async fn compiles_and_runs_cpp_and_java() {
        let detected = detect_toolchains();

        if !detected.cpp.is_empty() {
            let cpp_profile = detected.recommended.get(&Language::Cpp).unwrap();
            let code = "#include <iostream>\nint main(){ int a,b; std::cin>>a>>b; std::cout<<a+b<<'\\n'; }\n";
            let (outcome, artifact) = compile_source(Language::Cpp, code, cpp_profile, 256)
                .await
                .unwrap();
            assert!(outcome.success, "cpp compile stderr: {}", outcome.stderr);
            let active_pids = Arc::new(Mutex::new(HashSet::new()));
            let (_tx, rx) = watch::channel(false);
            let res = run_single_case(
                &artifact.unwrap(),
                &TestCaseInput {
                    id: "cpp1".into(),
                    input: "10 25\n".into(),
                    expected: "35\n".into(),
                },
                &CaseExecOptions {
                    time_limit_ms: 2000,
                    ole_limit_bytes: 64 * 1024,
                    checker: CheckerMode::TokenIgnoreWhitespace,
                },
                &active_pids,
                rx,
            )
            .await;
            assert_eq!(res.verdict, Verdict::Ac);
        }

        if !detected.javac.is_empty() && !detected.java.is_empty() {
            let java_profile = detected.recommended.get(&Language::Java).unwrap();
            let code = "package demo;\nimport java.util.*;\npublic class CustomName { public static void main(String[] a){ Scanner s=new Scanner(System.in); System.out.println(s.nextInt()+s.nextInt()); } }\n";
            let (outcome, artifact) = compile_source(Language::Java, code, java_profile, 256)
                .await
                .unwrap();
            assert!(outcome.success, "java compile stderr: {}", outcome.stderr);
            let active_pids = Arc::new(Mutex::new(HashSet::new()));
            let (_tx, rx) = watch::channel(false);
            let res = run_single_case(
                &artifact.unwrap(),
                &TestCaseInput {
                    id: "java1".into(),
                    input: "12 30\n".into(),
                    expected: "42\n".into(),
                },
                &CaseExecOptions {
                    time_limit_ms: 5000,
                    ole_limit_bytes: 64 * 1024,
                    checker: CheckerMode::TokenIgnoreWhitespace,
                },
                &active_pids,
                rx,
            )
            .await;
            assert_eq!(res.verdict, Verdict::Ac);
        }
    }
}
