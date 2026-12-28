use crate::ai::secrets;
use crate::ai::types::{
    AiDetectionSnapshot, AiModelOption, AiProviderId, AiProviderInfo, AiProviderStatusKind,
    AiSelectionMode, AiSettings,
};
use crate::error::{AppError, AppResult};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::process::Command;

#[derive(Debug, Deserialize)]
struct OllamaTagsResponse {
    #[serde(default)]
    models: Vec<OllamaModelEntry>,
}

#[derive(Debug, Deserialize)]
struct OllamaModelEntry {
    name: String,
}

fn unix_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn extra_cli_candidate_paths(binary_name: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();

    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let npm = PathBuf::from(&appdata).join("npm");
            paths.push(npm.join(format!("{binary_name}.cmd")));
            paths.push(npm.join(format!("{binary_name}.exe")));
            paths.push(npm.join(binary_name));
        }
        if let Ok(local_appdata) = std::env::var("LOCALAPPDATA") {
            let base = PathBuf::from(&local_appdata);
            for dir in [
                base.join("agy").join("bin"),
                base.join("Volta").join("bin"),
                base.join("pnpm"),
                base.join("mise").join("shims"),
            ] {
                paths.push(dir.join(format!("{binary_name}.exe")));
                paths.push(dir.join(format!("{binary_name}.cmd")));
            }
        }
        if let Some(home) = dirs::home_dir() {
            paths.push(home.join(".local").join("bin").join(format!("{binary_name}.exe")));
            paths.push(home.join(".local").join("bin").join(format!("{binary_name}.cmd")));
            paths.push(home.join(".claude").join("local").join(format!("{binary_name}.exe")));
            paths.push(home.join("scoop").join("shims").join(format!("{binary_name}.cmd")));
            paths.push(home.join("scoop").join("shims").join(format!("{binary_name}.exe")));
        }
    }

    #[cfg(not(windows))]
    {
        if let Some(home) = dirs::home_dir() {
            paths.push(home.join(".local").join("bin").join(binary_name));
            paths.push(home.join(".agy").join("bin").join(binary_name));
            paths.push(home.join(".npm-global").join("bin").join(binary_name));
            paths.push(home.join(".volta").join("bin").join(binary_name));
            paths.push(home.join(".local").join("share").join("mise").join("shims").join(binary_name));
            paths.push(home.join(".claude").join("local").join(binary_name));
            paths.push(home.join(".nvm").join("current").join("bin").join(binary_name));
        }
        paths.push(PathBuf::from("/opt/homebrew/bin").join(binary_name));
        paths.push(PathBuf::from("/usr/local/bin").join(binary_name));
    }

    paths
}

pub fn resolve_cli_binary(provider: AiProviderId, settings: &AiSettings) -> Option<String> {
    if let Some(custom) = settings.custom_cli_paths.get(&provider) {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            let path = Path::new(trimmed);
            if path.is_file() {
                return Some(trimmed.to_string());
            }
            if let Ok(resolved) = which::which(trimmed) {
                return Some(resolved.to_string_lossy().to_string());
            }
        }
    }

    let name = provider.cli_binary_name()?;
    if let Ok(found) = which::which(name) {
        return Some(found.to_string_lossy().to_string());
    }

    for candidate in extra_cli_candidate_paths(name) {
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }

    None
}

fn non_empty_env(name: &str) -> bool {
    std::env::var(name)
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false)
}

fn non_empty_file(path: &Path) -> bool {
    std::fs::metadata(path)
        .map(|m| m.is_file() && m.len() > 2)
        .unwrap_or(false)
}

async fn run_quick_cli_check(binary: &str, args: &[&str]) -> Option<(bool, String)> {
    let mut cmd = Command::new(binary);
    cmd.args(args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = tokio::time::timeout(Duration::from_millis(2500), cmd.output())
        .await
        .ok()?
        .ok()?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let combined = if stdout.is_empty() {
        stderr
    } else if stderr.is_empty() {
        stdout
    } else {
        format!("{stdout}\n{stderr}")
    };
    Some((output.status.success(), combined))
}

async fn check_cli_authenticated(provider: AiProviderId, binary: &str) -> (bool, String) {
    let home = dirs::home_dir();

    match provider {
        AiProviderId::AgyCli => {
            if let Some((ok, text)) = run_quick_cli_check(binary, &["login", "--status"]).await {
                if ok {
                    let first_line = text
                        .lines()
                        .find(|l| !l.trim().is_empty())
                        .map(str::trim)
                        .unwrap_or("Antigravity 계정 로그인됨");
                    return (true, first_line.to_string());
                }
                return (false, "로그인 필요 (agy login)".into());
            }
            (false, "로그인 상태 확인 필요 (agy login)".into())
        }
        AiProviderId::ClaudeCli => {
            if non_empty_env("ANTHROPIC_API_KEY") || non_empty_env("CLAUDE_CODE_OAUTH_TOKEN") {
                return (true, "환경변수 인증 감지됨".into());
            }
            if let Some((ok, raw_text)) = run_quick_cli_check(binary, &["auth", "status"]).await {
                let text = raw_text.to_lowercase();
                if ok
                    && (text.contains("\"loggedin\":true")
                        || text.contains("\"loggedin\": true")
                        || text.contains("logged in")
                        || (!text.contains("not logged in") && !text.contains("false")))
                {
                    return (true, "Claude 계정 로그인됨".into());
                }
                if text.contains("not logged in") || text.contains("\"loggedin\":false") || text.contains("\"loggedin\": false") {
                    return (false, "로그인 필요 (claude auth login)".into());
                }
            }
            if let Some(home) = home {
                let cred_file = home.join(".claude").join(".credentials.json");
                if non_empty_file(&cred_file) {
                    return (true, "로컬 Claude 자격증명 감지됨".into());
                }
                let claude_json = home.join(".claude.json");
                if let Ok(raw) = std::fs::read_to_string(&claude_json) {
                    if raw.contains("oauthAccount") {
                        return (true, "Claude OAuth 계정 감지됨".into());
                    }
                }
            }
            (false, "로그인 필요 (claude auth login)".into())
        }
        AiProviderId::CodexCli => {
            if non_empty_env("OPENAI_API_KEY") {
                return (true, "OPENAI_API_KEY 환경변수 감지됨".into());
            }
            if let Some((ok, raw_text)) = run_quick_cli_check(binary, &["login", "status"]).await {
                let text = raw_text.to_lowercase();
                if ok && !text.contains("not logged in") {
                    return (true, "ChatGPT/Codex 계정 로그인됨".into());
                }
                if text.contains("not logged in") {
                    return (false, "로그인 필요 (codex login)".into());
                }
            }
            if let Some(home) = home {
                let auth_file = home.join(".codex").join("auth.json");
                if non_empty_file(&auth_file) {
                    return (true, "로컬 Codex 자격증명 감지됨".into());
                }
            }
            (false, "로그인 필요 (codex login)".into())
        }
        _ => (false, String::new()),
    }
}

fn default_model_options(provider: AiProviderId, models: &[String]) -> Vec<AiModelOption> {
    models
        .iter()
        .map(|id| {
            let label = if id == "default" {
                format!("기본 모델 ({} 기본값)", provider.label())
            } else {
                id.clone()
            };
            AiModelOption {
                id: id.clone(),
                label,
            }
        })
        .collect()
}

pub fn parse_agy_models_output(raw: &str) -> Vec<AiModelOption> {
    let mut options = vec![AiModelOption {
        id: "default".into(),
        label: "기본 모델 (agy 기본값)".into(),
    }];
    let mut seen = std::collections::HashSet::new();
    seen.insert("default".to_string());

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("Fetching ")
            || trimmed.starts_with("Available ")
        {
            continue;
        }
        if let Some((slug, label)) = trimmed.split_once('\t') {
            let id = slug.trim();
            let display = label.trim();
            if !id.is_empty() && !id.contains(' ') && seen.insert(id.to_string()) {
                options.push(AiModelOption {
                    id: id.to_string(),
                    label: if display.is_empty() {
                        id.to_string()
                    } else {
                        display.to_string()
                    },
                });
            }
        }
    }

    options
}

pub async fn fetch_agy_models(binary: &str) -> Option<Vec<AiModelOption>> {
    let mut cmd = Command::new(binary);
    cmd.arg("models")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = tokio::time::timeout(Duration::from_secs(10), cmd.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let parsed = parse_agy_models_output(&stdout);
    if parsed.len() > 1 {
        Some(parsed)
    } else {
        None
    }
}

async fn detect_cli_provider(provider: AiProviderId, settings: &AiSettings) -> AiProviderInfo {
    let binary = resolve_cli_binary(provider, settings);
    let suggested = provider.suggested_models();
    let model_options = default_model_options(provider, &suggested);
    let default_model = provider.default_model().to_string();

    match binary {
        Some(bin_path) => {
            let (authed, detail) = check_cli_authenticated(provider, &bin_path).await;
            AiProviderInfo {
                id: provider,
                kind: provider.kind(),
                label: provider.label().to_string(),
                status: if authed {
                    AiProviderStatusKind::Ready
                } else {
                    AiProviderStatusKind::NeedsLogin
                },
                detail,
                binary_path: Some(bin_path),
                available_models: suggested,
                model_options,
                default_model,
                key_source: None,
                has_stored_key: false,
                login_command: provider.login_command_hint().map(ToString::to_string),
            }
        }
        None => AiProviderInfo {
            id: provider,
            kind: provider.kind(),
            label: provider.label().to_string(),
            status: AiProviderStatusKind::NotInstalled,
            detail: format!(
                "{} CLI가 PATH에서 발견되지 않았습니다",
                provider.cli_binary_name().unwrap_or("")
            ),
            binary_path: None,
            available_models: suggested,
            model_options,
            default_model,
            key_source: None,
            has_stored_key: false,
            login_command: provider.login_command_hint().map(ToString::to_string),
        },
    }
}

fn pick_preferred_ollama_model(models: &[String]) -> Option<String> {
    const PREFERENCES: &[&str] = &[
        "qwen2.5-coder",
        "qwen3",
        "deepseek-r1",
        "deepseek-coder",
        "codellama",
        "gemma3",
        "llama3",
    ];
    for pref in PREFERENCES {
        if let Some(found) = models
            .iter()
            .find(|m| m.to_ascii_lowercase().contains(pref))
        {
            return Some(found.clone());
        }
    }
    models.first().cloned()
}

async fn detect_ollama_provider(settings: &AiSettings) -> AiProviderInfo {
    let base = settings.ollama_base_url.trim_end_matches('/');
    let url = format!("{base}/api/tags");

    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(900))
        .build();

    let resp = match client {
        Ok(c) => c.get(&url).send().await,
        Err(err) => {
            return AiProviderInfo {
                id: AiProviderId::Ollama,
                kind: AiProviderId::Ollama.kind(),
                label: AiProviderId::Ollama.label().to_string(),
                status: AiProviderStatusKind::Unavailable,
                detail: format!("HTTP 클라이언트 오류: {err}"),
                binary_path: None,
                available_models: vec![],
                model_options: vec![],
                default_model: AiProviderId::Ollama.default_model().to_string(),
                key_source: None,
                has_stored_key: false,
                login_command: None,
            };
        }
    };

    match resp {
        Ok(r) if r.status().is_success() => {
            let parsed = r.json::<OllamaTagsResponse>().await.ok();
            let models: Vec<String> = parsed
                .map(|p| p.models.into_iter().map(|m| m.name).collect())
                .unwrap_or_default();
            if let Some(default_model) = pick_preferred_ollama_model(&models) {
                let model_options = default_model_options(AiProviderId::Ollama, &models);
                AiProviderInfo {
                    id: AiProviderId::Ollama,
                    kind: AiProviderId::Ollama.kind(),
                    label: AiProviderId::Ollama.label().to_string(),
                    status: AiProviderStatusKind::Ready,
                    detail: format!("로컬 Ollama 실행 중 (모델 {}개)", models.len()),
                    binary_path: None,
                    available_models: models,
                    model_options,
                    default_model,
                    key_source: None,
                    has_stored_key: false,
                    login_command: None,
                }
            } else {
                AiProviderInfo {
                    id: AiProviderId::Ollama,
                    kind: AiProviderId::Ollama.kind(),
                    label: AiProviderId::Ollama.label().to_string(),
                    status: AiProviderStatusKind::NoModels,
                    detail: "Ollama 실행 중이나 설치된 모델 없음 (ollama pull qwen2.5-coder)".into(),
                    binary_path: None,
                    available_models: vec![],
                    model_options: vec![],
                    default_model: AiProviderId::Ollama.default_model().to_string(),
                    key_source: None,
                    has_stored_key: false,
                    login_command: None,
                }
            }
        }
        _ => AiProviderInfo {
            id: AiProviderId::Ollama,
            kind: AiProviderId::Ollama.kind(),
            label: AiProviderId::Ollama.label().to_string(),
            status: AiProviderStatusKind::Unavailable,
            detail: format!("Ollama 미실행 ({base})"),
            binary_path: None,
            available_models: vec![],
            model_options: vec![],
            default_model: AiProviderId::Ollama.default_model().to_string(),
            key_source: None,
            has_stored_key: false,
            login_command: None,
        },
    }
}

fn detect_api_provider(provider: AiProviderId) -> AiProviderInfo {
    let has_stored_key = secrets::get_stored_api_key(provider).is_some();
    let resolved = secrets::resolve_api_key(provider);
    let (status, key_source, detail) = match resolved {
        Some((_, source)) => {
            let detail = match source {
                crate::ai::types::AiKeySource::Keychain => "OS 키체인에 API 키 저장됨".to_string(),
                crate::ai::types::AiKeySource::Env => format!(
                    "환경변수 {} 감지됨",
                    provider.env_var_name().unwrap_or("")
                ),
            };
            (AiProviderStatusKind::Ready, Some(source), detail)
        }
        None => (
            AiProviderStatusKind::NeedsKey,
            None,
            format!(
                "API 키 미설정 ({})",
                provider.env_var_name().unwrap_or("키 입력 필요")
            ),
        ),
    };

    let available_models = provider.suggested_models();
    let model_options = default_model_options(provider, &available_models);

    AiProviderInfo {
        id: provider,
        kind: provider.kind(),
        label: provider.label().to_string(),
        status,
        detail,
        binary_path: None,
        available_models,
        model_options,
        default_model: provider.default_model().to_string(),
        key_source,
        has_stored_key,
        login_command: None,
    }
}

fn resolve_model_for_provider(info: &AiProviderInfo, settings: &AiSettings) -> String {
    if let Some(preferred) = settings
        .preferred_models
        .get(&info.id)
        .map(String::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return preferred.to_string();
    }

    if settings.selection_mode == AiSelectionMode::Manual
        || settings.selected_provider_id == Some(info.id)
    {
        if let Some(sel) = settings
            .selected_model
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return sel.to_string();
        }
    }

    info.default_model.clone()
}

pub fn resolve_active_provider<'a>(
    providers: &'a [AiProviderInfo],
    settings: &AiSettings,
) -> Option<(&'a AiProviderInfo, String)> {
    if settings.selection_mode == AiSelectionMode::Manual {
        if let Some(target_id) = settings.selected_provider_id {
            if let Some(info) = providers
                .iter()
                .find(|p| p.id == target_id && p.status == AiProviderStatusKind::Ready)
            {
                let model = resolve_model_for_provider(info, settings);
                return Some((info, model));
            }
        }
    }

    for &priority_id in AiProviderId::all_priority() {
        if let Some(info) = providers
            .iter()
            .find(|p| p.id == priority_id && p.status == AiProviderStatusKind::Ready)
        {
            let model = resolve_model_for_provider(info, settings);
            return Some((info, model));
        }
    }

    None
}

pub async fn detect_all_providers(settings: &AiSettings) -> AiDetectionSnapshot {
    let (agy, claude, codex, ollama) = tokio::join!(
        detect_cli_provider(AiProviderId::AgyCli, settings),
        detect_cli_provider(AiProviderId::ClaudeCli, settings),
        detect_cli_provider(AiProviderId::CodexCli, settings),
        detect_ollama_provider(settings),
    );

    let (keyring_available, api_providers) = tokio::task::spawn_blocking(|| {
        let keyring_ok = secrets::is_keyring_available();
        let apis = vec![
            detect_api_provider(AiProviderId::GeminiApi),
            detect_api_provider(AiProviderId::Openrouter),
            detect_api_provider(AiProviderId::OpenaiApi),
            detect_api_provider(AiProviderId::AnthropicApi),
        ];
        (keyring_ok, apis)
    })
    .await
    .unwrap_or_else(|_| (false, vec![]));

    let mut providers = vec![agy, claude, codex, ollama];
    providers.extend(api_providers);

    let active = resolve_active_provider(&providers, settings);
    let (active_provider_id, active_provider_label, active_model) = match active {
        Some((info, model)) => (Some(info.id), Some(info.label.clone()), Some(model)),
        None => (None, None, None),
    };

    AiDetectionSnapshot {
        providers,
        active_provider_id,
        active_provider_label,
        active_model,
        selection_mode: settings.selection_mode,
        keyring_available,
        checked_at: unix_now_ms(),
    }
}

/// Launches the official CLI login flow in an interactive terminal window.
pub fn launch_cli_login(provider: AiProviderId, settings: &AiSettings) -> AppResult<()> {
    let bin = resolve_cli_binary(provider, settings).ok_or_else(|| {
        AppError::Ai(format!(
            "{} 실행 파일을 찾을 수 없습니다. 먼저 CLI를 설치해 주세요.",
            provider.label()
        ))
    })?;

    let login_args: &[&str] = match provider {
        AiProviderId::AgyCli => &["login"],
        AiProviderId::ClaudeCli => &["auth", "login"],
        AiProviderId::CodexCli => &["login"],
        _ => {
            return Err(AppError::Ai(format!(
                "{}는 CLI 로그인을 지원하지 않습니다.",
                provider.label()
            )))
        }
    };

    #[cfg(windows)]
    {
        let mut command_line = format!("\"{bin}\"");
        for arg in login_args {
            command_line.push(' ');
            command_line.push_str(arg);
        }
        std::process::Command::new("cmd")
            .args(["/C", "start", "", "cmd", "/K", &command_line])
            .spawn()
            .map_err(|err| AppError::Ai(format!("로그인 터미널을 열지 못했습니다: {err}")))?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let escaped_bin = bin.replace('\'', "'\\''");
        let mut script_cmd = format!("'{escaped_bin}'");
        for arg in login_args {
            script_cmd.push(' ');
            script_cmd.push_str(arg);
        }
        let apple_script = format!(
            "tell application \"Terminal\"\nactivate\ndo script \"{}\"\nend tell",
            script_cmd.replace('\\', "\\\\").replace('"', "\\\"")
        );
        std::process::Command::new("osascript")
            .args(["-e", &apple_script])
            .spawn()
            .map_err(|err| AppError::Ai(format!("Terminal.app을 열지 못했습니다: {err}")))?;
        Ok(())
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let mut full = vec![bin];
        full.extend(login_args.iter().map(|s| s.to_string()));
        let joined = full.join(" ");

        let terminals: &[(&str, Vec<String>)] = &[
            ("x-terminal-emulator", vec!["-e".into(), joined.clone()]),
            (
                "gnome-terminal",
                vec!["--".into(), "sh".into(), "-c".into(), format!("{joined}; exec $SHELL")],
            ),
            (
                "konsole",
                vec!["-e".into(), "sh".into(), "-c".into(), format!("{joined}; exec $SHELL")],
            ),
            (
                "xterm",
                vec!["-hold".into(), "-e".into(), "sh".into(), "-c".into(), joined],
            ),
        ];

        for (term, args) in terminals {
            if which::which(term).is_ok() {
                std::process::Command::new(term)
                    .args(args)
                    .spawn()
                    .map_err(|err| AppError::Ai(format!("{term} 실행 실패: {err}")))?;
                return Ok(());
            }
        }
        Err(AppError::Ai(
            "사용 가능한 Linux 터미널 에뮬레이터를 찾지 못했습니다. 터미널에서 직접 로그인 명령을 실행해 주세요."
                .into(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mock_provider(id: AiProviderId, status: AiProviderStatusKind) -> AiProviderInfo {
        AiProviderInfo {
            id,
            kind: id.kind(),
            label: id.label().to_string(),
            status,
            detail: String::new(),
            binary_path: None,
            available_models: vec![id.default_model().to_string()],
            model_options: vec![],
            default_model: id.default_model().to_string(),
            key_source: None,
            has_stored_key: false,
            login_command: None,
        }
    }

    #[test]
    fn auto_mode_prefers_subscription_cli_then_ollama_then_api() {
        let providers = vec![
            mock_provider(AiProviderId::ClaudeCli, AiProviderStatusKind::NeedsLogin),
            mock_provider(AiProviderId::CodexCli, AiProviderStatusKind::Ready),
            mock_provider(AiProviderId::Ollama, AiProviderStatusKind::Ready),
            mock_provider(AiProviderId::GeminiApi, AiProviderStatusKind::Ready),
        ];
        let settings = AiSettings::default();
        let (picked, _) = resolve_active_provider(&providers, &settings).unwrap();
        assert_eq!(picked.id, AiProviderId::CodexCli);
    }

    #[test]
    fn manual_mode_uses_selected_ready_provider_and_model() {
        let providers = vec![
            mock_provider(AiProviderId::ClaudeCli, AiProviderStatusKind::Ready),
            mock_provider(AiProviderId::GeminiApi, AiProviderStatusKind::Ready),
        ];
        let settings = AiSettings {
            selection_mode: AiSelectionMode::Manual,
            selected_provider_id: Some(AiProviderId::GeminiApi),
            selected_model: Some("gemini-2.5-pro".into()),
            ..AiSettings::default()
        };
        let (picked, model) = resolve_active_provider(&providers, &settings).unwrap();
        assert_eq!(picked.id, AiProviderId::GeminiApi);
        assert_eq!(model, "gemini-2.5-pro");
    }

    #[test]
    fn picks_coding_ollama_model_first() {
        let models = vec![
            "llama3.2:latest".to_string(),
            "qwen2.5-coder:7b".to_string(),
        ];
        assert_eq!(
            pick_preferred_ollama_model(&models).as_deref(),
            Some("qwen2.5-coder:7b")
        );
    }

    #[test]
    fn parses_agy_models_table_and_uses_preferred_model_in_auto_mode() {
        let raw = "Fetching available models...\n\
                   gemini-4-neon-high\tGemini Neon (High)\n\
                   claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)\n";
        let options = parse_agy_models_output(raw);
        assert_eq!(options.len(), 3);
        assert_eq!(options[0].id, "default");
        assert_eq!(options[1].id, "gemini-4-neon-high");
        assert_eq!(options[1].label, "Gemini Neon (High)");

        let providers = vec![mock_provider(
            AiProviderId::AgyCli,
            AiProviderStatusKind::Ready,
        )];
        let mut settings = AiSettings::default();
        settings
            .preferred_models
            .insert(AiProviderId::AgyCli, "gemini-4-neon-high".into());
        let (picked, model) = resolve_active_provider(&providers, &settings).unwrap();
        assert_eq!(picked.id, AiProviderId::AgyCli);
        assert_eq!(model, "gemini-4-neon-high");
    }
}
