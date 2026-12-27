use crate::error::{AppError, AppResult};
use crate::models::{CompanionProblemPayload, CompanionStatus, CompanionTest};
use axum::{body::Bytes, extract::State, http::StatusCode, routing::post, Router};
use serde::Deserialize;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::oneshot;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCompanionBatch {
    id: Option<String>,
    size: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCompanionTest {
    #[serde(default)]
    input: String,
    #[serde(default)]
    output: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCompanionPayload {
    #[serde(default)]
    name: String,
    #[serde(default)]
    group: String,
    #[serde(default)]
    url: String,
    #[serde(default = "default_time_limit")]
    time_limit: u64,
    #[serde(default = "default_memory_limit")]
    memory_limit: u64,
    #[serde(default)]
    tests: Vec<RawCompanionTest>,
    batch: Option<RawCompanionBatch>,
}

fn default_time_limit() -> u64 {
    2000
}

fn default_memory_limit() -> u64 {
    512
}

pub fn parse_companion_payload(raw: &[u8]) -> AppResult<CompanionProblemPayload> {
    let parsed: RawCompanionPayload = serde_json::from_slice(raw)?;
    Ok(CompanionProblemPayload {
        name: if parsed.name.trim().is_empty() {
            "Untitled Problem".to_string()
        } else {
            parsed.name
        },
        group: parsed.group,
        url: parsed.url,
        time_limit_ms: parsed.time_limit.max(100),
        memory_limit_mb: parsed.memory_limit.max(16),
        batch_id: parsed.batch.as_ref().and_then(|b| b.id.clone()),
        batch_size: parsed.batch.as_ref().and_then(|b| b.size),
        tests: parsed
            .tests
            .into_iter()
            .map(|t| CompanionTest {
                input: t.input,
                output: t.output,
            })
            .collect(),
    })
}

pub type ProblemCallback = Arc<dyn Fn(CompanionProblemPayload) + Send + Sync>;

async fn handle_companion_post(
    State(on_problem): State<ProblemCallback>,
    body: Bytes,
) -> StatusCode {
    match parse_companion_payload(&body) {
        Ok(payload) => {
            on_problem(payload);
            StatusCode::OK
        }
        Err(_) => StatusCode::BAD_REQUEST,
    }
}

pub struct CompanionServer {
    port: u16,
    running: bool,
    last_error: Option<String>,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

impl CompanionServer {
    pub fn new(port: u16) -> Self {
        Self {
            port,
            running: false,
            last_error: None,
            shutdown_tx: None,
        }
    }

    pub fn status(&self) -> CompanionStatus {
        CompanionStatus {
            running: self.running,
            port: self.port,
            error: self.last_error.clone(),
        }
    }

    pub fn stop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        self.running = false;
    }

    pub async fn start(&mut self, port: u16, on_problem: ProblemCallback) -> CompanionStatus {
        self.stop();
        self.port = port;

        let addr = format!("127.0.0.1:{port}");
        let listener = match TcpListener::bind(&addr).await {
            Ok(l) => l,
            Err(err) => {
                self.running = false;
                self.last_error = Some(format!("Port {port} bind failed: {err}"));
                return self.status();
            }
        };

        let router = Router::new()
            .route("/", post(handle_companion_post))
            .with_state(on_problem);

        let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
        self.shutdown_tx = Some(shutdown_tx);
        self.running = true;
        self.last_error = None;

        tokio::spawn(async move {
            let _ = axum::serve(listener, router)
                .with_graceful_shutdown(async move {
                    let _ = shutdown_rx.await;
                })
                .await;
        });

        self.status()
    }
}

impl Drop for CompanionServer {
    fn drop(&mut self) {
        self.stop();
    }
}

pub fn validate_port(port: u16) -> AppResult<u16> {
    if port < 1024 {
        return Err(AppError::Companion(
            "Companion port must be >= 1024".to_string(),
        ));
    }
    Ok(port)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    #[test]
    fn parses_standard_companion_payload() {
        let json = br#"{
            "name": "A. Watermelon",
            "group": "Codeforces - Round 4",
            "url": "https://codeforces.com/problemset/problem/4/A",
            "timeLimit": 1000,
            "memoryLimit": 64,
            "tests": [{"input": "8\n", "output": "YES\n"}],
            "batch": {"id": "batch-1", "size": 4}
        }"#;

        let parsed = parse_companion_payload(json).unwrap();
        assert_eq!(parsed.name, "A. Watermelon");
        assert_eq!(parsed.time_limit_ms, 1000);
        assert_eq!(parsed.memory_limit_mb, 64);
        assert_eq!(parsed.batch_id.as_deref(), Some("batch-1"));
        assert_eq!(parsed.batch_size, Some(4));
        assert_eq!(parsed.tests.len(), 1);
    }

    #[tokio::test]
    async fn companion_http_server_receives_post() {
        let received: Arc<Mutex<Vec<CompanionProblemPayload>>> = Arc::new(Mutex::new(Vec::new()));
        let rec_clone = Arc::clone(&received);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);

        let mut server = CompanionServer::new(port);
        let status = server
            .start(
                port,
                Arc::new(move |payload| {
                    rec_clone.lock().unwrap().push(payload);
                }),
            )
            .await;
        assert!(status.running);

        let body = r#"{"name":"1000. A+B","group":"Baekjoon Online Judge","url":"https://www.acmicpc.net/problem/1000","timeLimit":2000,"memoryLimit":128,"tests":[{"input":"1 2\n","output":"3\n"}]}"#;
        let req = format!(
            "POST / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );

        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        stream.write_all(req.as_bytes()).await.unwrap();
        let mut resp = String::new();
        stream.read_to_string(&mut resp).await.unwrap();
        assert!(resp.starts_with("HTTP/1.1 200"));

        let items = received.lock().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].name, "1000. A+B");
        server.stop();
    }
}
