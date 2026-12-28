pub mod detect;
pub mod problem_fetch;
pub mod prompt;
pub mod providers;
pub mod secrets;
pub mod types;

use crate::ai::providers::StreamRunTarget;
use crate::ai::types::{
    AiChatRequest, AiChunkEvent, AiDetectionSnapshot, AiDoneEvent, AiErrorEvent, AiModelOption,
    AiProviderId, AiProviderKind, AiProviderStatusKind, AiSettings, ProblemStatementFetchResult,
};
use crate::error::{AppError, AppResult};
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tokio::sync::{watch, Mutex as AsyncMutex, RwLock as AsyncRwLock};

pub trait AiEventSink: Send + Sync {
    fn emit_status(&self, snapshot: AiDetectionSnapshot);
    fn emit_chunk(&self, event: AiChunkEvent);
    fn emit_done(&self, event: AiDoneEvent);
    fn emit_error(&self, event: AiErrorEvent);
}

#[derive(Clone)]
pub struct AiService {
    sink: Arc<RwLock<Option<Arc<dyn AiEventSink>>>>,
    cached_snapshot: Arc<AsyncRwLock<Option<AiDetectionSnapshot>>>,
    cached_agy_models: Arc<AsyncRwLock<Option<Vec<AiModelOption>>>>,
    active_cancels: Arc<AsyncMutex<HashMap<String, (String, watch::Sender<bool>)>>>,
}

impl Default for AiService {
    fn default() -> Self {
        Self::new()
    }
}

impl AiService {
    pub fn new() -> Self {
        Self {
            sink: Arc::new(RwLock::new(None)),
            cached_snapshot: Arc::new(AsyncRwLock::new(None)),
            cached_agy_models: Arc::new(AsyncRwLock::new(None)),
            active_cancels: Arc::new(AsyncMutex::new(HashMap::new())),
        }
    }

    pub fn set_event_sink(&self, sink: Arc<dyn AiEventSink>) {
        if let Ok(mut guard) = self.sink.write() {
            *guard = Some(sink);
        }
    }

    fn get_sink(&self) -> Option<Arc<dyn AiEventSink>> {
        self.sink.read().ok().and_then(|g| g.clone())
    }

    fn apply_cached_agy_models(
        snapshot: &mut AiDetectionSnapshot,
        agy_models: &[AiModelOption],
    ) {
        if let Some(agy) = snapshot
            .providers
            .iter_mut()
            .find(|p| p.id == AiProviderId::AgyCli)
        {
            agy.model_options = agy_models.to_vec();
            agy.available_models = agy_models.iter().map(|m| m.id.clone()).collect();
        }
    }

    pub async fn detect_providers(&self, settings: &AiSettings) -> AiDetectionSnapshot {
        let mut snapshot = detect::detect_all_providers(settings).await;

        let cached_models = self.cached_agy_models.read().await.clone();
        if let Some(models) = &cached_models {
            Self::apply_cached_agy_models(&mut snapshot, models);
        }

        {
            let mut guard = self.cached_snapshot.write().await;
            *guard = Some(snapshot.clone());
        }
        if let Some(sink) = self.get_sink() {
            sink.emit_status(snapshot.clone());
        }

        // Hydrate full `agy models` list asynchronously so startup stays instant.
        if cached_models.is_none() {
            let agy_ready_bin = snapshot
                .providers
                .iter()
                .find(|p| p.id == AiProviderId::AgyCli && p.status == AiProviderStatusKind::Ready)
                .and_then(|p| p.binary_path.clone());

            if let Some(bin) = agy_ready_bin {
                let this = self.clone();
                let settings_clone = settings.clone();
                tokio::spawn(async move {
                    if let Some(models) = detect::fetch_agy_models(&bin).await {
                        {
                            let mut guard = this.cached_agy_models.write().await;
                            *guard = Some(models.clone());
                        }
                        let updated = {
                            let mut snap_guard = this.cached_snapshot.write().await;
                            if let Some(snap) = snap_guard.as_mut() {
                                Self::apply_cached_agy_models(snap, &models);
                                let active =
                                    detect::resolve_active_provider(&snap.providers, &settings_clone);
                                if let Some((info, model)) = active {
                                    snap.active_provider_id = Some(info.id);
                                    snap.active_provider_label = Some(info.label.clone());
                                    snap.active_model = Some(model);
                                }
                                Some(snap.clone())
                            } else {
                                None
                            }
                        };
                        if let (Some(snap), Some(sink)) = (updated, this.get_sink()) {
                            sink.emit_status(snap);
                        }
                    }
                });
            }
        }

        snapshot
    }

    pub async fn refresh_models(
        &self,
        provider: AiProviderId,
        settings: &AiSettings,
    ) -> AiDetectionSnapshot {
        if provider == AiProviderId::AgyCli {
            if let Some(bin) = detect::resolve_cli_binary(AiProviderId::AgyCli, settings) {
                if let Some(models) = detect::fetch_agy_models(&bin).await {
                    let mut guard = self.cached_agy_models.write().await;
                    *guard = Some(models);
                }
            }
        }
        self.detect_providers(settings).await
    }

    pub async fn get_or_detect_providers(&self, settings: &AiSettings) -> AiDetectionSnapshot {
        if let Some(existing) = self.cached_snapshot.read().await.clone() {
            // Recompute active provider selection with latest settings without re-probing.
            let active = detect::resolve_active_provider(&existing.providers, settings);
            let (active_provider_id, active_provider_label, active_model) = match active {
                Some((info, model)) => (Some(info.id), Some(info.label.clone()), Some(model)),
                None => (None, None, None),
            };
            let updated = AiDetectionSnapshot {
                active_provider_id,
                active_provider_label,
                active_model,
                selection_mode: settings.selection_mode,
                ..existing
            };
            return updated;
        }
        self.detect_providers(settings).await
    }

    pub fn launch_cli_login(&self, provider: AiProviderId, settings: &AiSettings) -> AppResult<()> {
        detect::launch_cli_login(provider, settings)
    }

    pub async fn set_api_key(
        &self,
        provider: AiProviderId,
        api_key: &str,
        settings: &AiSettings,
    ) -> AppResult<AiDetectionSnapshot> {
        let key_owned = api_key.to_string();
        tokio::task::spawn_blocking(move || secrets::set_stored_api_key(provider, &key_owned))
            .await
            .map_err(|err| AppError::Ai(format!("키체인 저장 태스크 오류: {err}")))??;
        Ok(self.detect_providers(settings).await)
    }

    pub async fn delete_api_key(
        &self,
        provider: AiProviderId,
        settings: &AiSettings,
    ) -> AppResult<AiDetectionSnapshot> {
        tokio::task::spawn_blocking(move || secrets::delete_stored_api_key(provider))
            .await
            .map_err(|err| AppError::Ai(format!("키체인 삭제 태스크 오류: {err}")))??;
        Ok(self.detect_providers(settings).await)
    }

    pub async fn fetch_problem_statement(&self, url: &str) -> ProblemStatementFetchResult {
        problem_fetch::fetch_problem_statement(url).await
    }

    pub async fn cancel_request(&self, tab_id: &str) {
        let mut guard = self.active_cancels.lock().await;
        if let Some((_, tx)) = guard.remove(tab_id) {
            let _ = tx.send(true);
        }
    }

    pub async fn send_message(
        &self,
        request: AiChatRequest,
        settings: AiSettings,
    ) -> AppResult<()> {
        let snapshot = self.get_or_detect_providers(&settings).await;
        let Some((provider_info, model)) =
            detect::resolve_active_provider(&snapshot.providers, &settings)
        else {
            return Err(AppError::Ai(
                "사용 가능한 AI 프로바이더가 없습니다. 설정 → AI 탭에서 CLI 로그인, Ollama 실행, 또는 API 키를 연결해 주세요."
                    .into(),
            ));
        };

        let provider_id = provider_info.id;
        let provider_label = provider_info.label.clone();
        let binary_path = provider_info.binary_path.clone();

        let api_key = if provider_id.kind() == AiProviderKind::Api {
            let key = tokio::task::spawn_blocking(move || secrets::resolve_api_key(provider_id))
                .await
                .ok()
                .flatten()
                .map(|(k, _)| k);
            if key.is_none() {
                return Err(AppError::Ai(format!(
                    "{} API 키를 찾을 수 없습니다. 설정 → AI 탭에서 키를 저장해 주세요.",
                    provider_label
                )));
            }
            key
        } else {
            None
        };

        let target = StreamRunTarget {
            provider_id,
            model: model.clone(),
            binary_path,
            api_key,
            ollama_base_url: settings.ollama_base_url.clone(),
        };

        let built_prompt = prompt::build_prompt(&request);

        // Cancel any previous in-flight request for this tab before starting a new one.
        let (cancel_tx, cancel_rx) = watch::channel(false);
        {
            let mut guard = self.active_cancels.lock().await;
            if let Some((_, prev_tx)) = guard.insert(
                request.tab_id.clone(),
                (request.request_id.clone(), cancel_tx),
            ) {
                let _ = prev_tx.send(true);
            }
        }

        let sink = self.get_sink();
        let active_cancels = Arc::clone(&self.active_cancels);
        let request_id = request.request_id.clone();
        let tab_id = request.tab_id.clone();

        tokio::spawn(async move {
            let sink_for_delta = sink.clone();
            let req_id_delta = request_id.clone();
            let tab_id_delta = tab_id.clone();

            let on_delta = Box::new(move |delta: String| {
                if let Some(s) = &sink_for_delta {
                    s.emit_chunk(AiChunkEvent {
                        request_id: req_id_delta.clone(),
                        tab_id: tab_id_delta.clone(),
                        delta,
                    });
                }
            });

            let result = providers::execute_stream(&target, &built_prompt, cancel_rx, on_delta).await;

            // Remove our cancel handle if it is still the active entry for this tab.
            {
                let mut guard = active_cancels.lock().await;
                if guard
                    .get(&tab_id)
                    .map(|(id, _)| id == &request_id)
                    .unwrap_or(false)
                {
                    guard.remove(&tab_id);
                }
            }

            if let Some(s) = sink {
                match result {
                    Ok(()) => s.emit_done(AiDoneEvent {
                        request_id,
                        tab_id,
                        provider_id,
                        provider_label,
                        model,
                    }),
                    Err(err) => s.emit_error(AiErrorEvent {
                        request_id,
                        tab_id,
                        message: err.to_string(),
                    }),
                }
            }
        });

        Ok(())
    }
}
