import { ChevronDown, KeyRound, RefreshCw, ShieldCheck, Terminal, Trash2 } from "lucide-react";
import { useState } from "react";
import type {
  AiDetectionSnapshot,
  AiProviderId,
  AiProviderInfo,
  AiProviderStatusKind,
  AiSettings,
} from "@/types/ipc";

interface AiSettingsTabProps {
  aiSettings: AiSettings;
  aiStatus: AiDetectionSnapshot;
  onChangeSettings: (next: AiSettings) => void;
  onRefreshProviders: () => Promise<AiDetectionSnapshot>;
  onRefreshModels: (providerId: AiProviderId) => Promise<AiDetectionSnapshot>;
  onLaunchCliLogin: (providerId: AiProviderId) => Promise<void>;
  onSetApiKey: (providerId: AiProviderId, apiKey: string) => Promise<void>;
  onDeleteApiKey: (providerId: AiProviderId) => Promise<void>;
}

function statusMeta(status: AiProviderStatusKind): { label: string; dotClass: string } {
  switch (status) {
    case "ready":
      return { label: "연결됨", dotClass: "bg-ac" };
    case "needs_login":
      return { label: "로그인 필요", dotClass: "bg-tle" };
    case "needs_key":
      return { label: "키 미설정", dotClass: "bg-fg-faint" };
    case "no_models":
      return { label: "모델 없음", dotClass: "bg-tle" };
    case "not_installed":
      return { label: "미설치", dotClass: "bg-fg-faint" };
    case "unavailable":
      return { label: "미실행", dotClass: "bg-fg-faint" };
  }
}

export function AiSettingsTab({
  aiSettings,
  aiStatus,
  onChangeSettings,
  onRefreshProviders,
  onRefreshModels,
  onLaunchCliLogin,
  onSetApiKey,
  onDeleteApiKey,
}: AiSettingsTabProps) {
  const [detecting, setDetecting] = useState(false);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [keyDrafts, setKeyDrafts] = useState<Partial<Record<AiProviderId, string>>>({});
  const [savingKeyId, setSavingKeyId] = useState<AiProviderId | null>(null);

  const localAndCliProviders = aiStatus.providers.filter((p) => p.kind !== "api");
  const apiProviders = aiStatus.providers.filter((p) => p.kind === "api");
  const readyProviders = aiStatus.providers.filter((p) => p.status === "ready");
  const hasAnyReady = readyProviders.length > 0;

  const targetProviderId: AiProviderId | null =
    aiSettings.selectionMode === "manual"
      ? aiSettings.selectedProviderId ?? aiStatus.activeProviderId
      : aiStatus.activeProviderId;
  const selectedProviderInfo: AiProviderInfo | undefined = aiStatus.providers.find(
    (p) => p.id === targetProviderId,
  );
  const selectedProviderModelOptions =
    selectedProviderInfo?.modelOptions && selectedProviderInfo.modelOptions.length > 0
      ? selectedProviderInfo.modelOptions
      : (selectedProviderInfo?.availableModels ?? []).map((id) => ({ id, label: id }));
  const currentTargetModel = targetProviderId
    ? aiSettings.preferredModels?.[targetProviderId] ??
      (aiSettings.selectionMode === "manual" ? aiSettings.selectedModel : null) ??
      selectedProviderInfo?.defaultModel ??
      "default"
    : "";

  const updateModelForTarget = (modelId: string) => {
    if (!targetProviderId) return;
    const cleaned = modelId.trim();
    const nextPreferred = { ...(aiSettings.preferredModels ?? {}) };
    if (cleaned) {
      nextPreferred[targetProviderId] = cleaned;
    } else {
      delete nextPreferred[targetProviderId];
    }
    onChangeSettings({
      ...aiSettings,
      preferredModels: nextPreferred,
      selectedModel:
        aiSettings.selectionMode === "manual" ? cleaned || null : aiSettings.selectedModel,
    });
  };

  const handleRefresh = async () => {
    setDetecting(true);
    try {
      await onRefreshProviders();
    } finally {
      setDetecting(false);
    }
  };

  const handleRefreshModels = async () => {
    if (!targetProviderId) return;
    setRefreshingModels(true);
    try {
      await onRefreshModels(targetProviderId);
    } finally {
      setRefreshingModels(false);
    }
  };

  const handleSaveKey = async (providerId: AiProviderId) => {
    const raw = (keyDrafts[providerId] ?? "").trim();
    if (!raw) return;
    setSavingKeyId(providerId);
    try {
      await onSetApiKey(providerId, raw);
      setKeyDrafts((prev) => ({ ...prev, [providerId]: "" }));
    } finally {
      setSavingKeyId(null);
    }
  };

  const handleDeleteKey = async (providerId: AiProviderId) => {
    setSavingKeyId(providerId);
    try {
      await onDeleteApiKey(providerId);
    } finally {
      setSavingKeyId(null);
    }
  };

  return (
    <div className="divide-y divide-border text-xs">
      {/* Core: Active AI + 1-click provider & model selector */}
      <section className="space-y-3 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`size-2 shrink-0 rounded-full ${
                aiStatus.activeProviderId ? "bg-ac" : "bg-wa"
              }`}
            />
            <span className="font-medium text-fg">
              {aiStatus.activeProviderLabel
                ? aiStatus.activeProviderLabel
                : "연결된 AI 없음"}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={detecting}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-bg px-2.5 text-[11px] text-fg hover:bg-muted disabled:opacity-50"
          >
            <RefreshCw className={`size-3 shrink-0 ${detecting ? "animate-spin" : ""}`} />
            <span>{detecting ? "탐색 중..." : "다시 탐색"}</span>
          </button>
        </div>

        {/* 1-click provider selection pills */}
        {hasAnyReady && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                onChangeSettings({
                  ...aiSettings,
                  selectionMode: "auto",
                })
              }
              className={`h-7 rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                aiSettings.selectionMode === "auto"
                  ? "border-border-strong bg-muted text-fg"
                  : "border-border bg-bg text-fg-muted hover:text-fg"
              }`}
            >
              자동 (추천)
            </button>
            {readyProviders.map((p) => {
              const active =
                aiSettings.selectionMode === "manual" &&
                aiSettings.selectedProviderId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    onChangeSettings({
                      ...aiSettings,
                      selectionMode: "manual",
                      selectedProviderId: p.id,
                      selectedModel:
                        aiSettings.preferredModels?.[p.id] ?? p.defaultModel,
                    })
                  }
                  className={`h-7 rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                    active
                      ? "border-border-strong bg-muted text-fg"
                      : "border-border bg-bg text-fg-muted hover:text-fg"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Model dropdown (always available for active provider) */}
        {selectedProviderInfo && targetProviderId && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-[200px] flex-1 flex-col gap-1">
              <span className="text-[11px] text-fg-muted">사용할 모델</span>
              <select
                value={
                  selectedProviderModelOptions.some((m) => m.id === currentTargetModel)
                    ? currentTargetModel
                    : ""
                }
                onChange={(e) => updateModelForTarget(e.target.value)}
                className="h-8 rounded-md border border-border bg-bg px-2 font-mono text-xs text-fg"
              >
                {!selectedProviderModelOptions.some((m) => m.id === currentTargetModel) &&
                  currentTargetModel && (
                    <option value={currentTargetModel}>{currentTargetModel}</option>
                  )}
                {selectedProviderModelOptions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            {(targetProviderId === "agy_cli" || targetProviderId === "ollama") && (
              <button
                type="button"
                onClick={() => void handleRefreshModels()}
                disabled={refreshingModels}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-bg px-2.5 text-[11px] text-fg-muted hover:bg-muted hover:text-fg disabled:opacity-50"
              >
                <RefreshCw
                  className={`size-3 shrink-0 ${refreshingModels ? "animate-spin" : ""}`}
                />
                <span>{refreshingModels ? "조회 중..." : "목록 새로고침"}</span>
              </button>
            )}
          </div>
        )}

        <label className="flex cursor-pointer items-center justify-between gap-3 pt-1">
          <div>
            <div className="text-fg">컴파일·런타임 오류(CE/RE) 시 자동 설명</div>
            <div className="text-[11px] text-fg-faint">
              끄면 버튼을 눌렀을 때만 AI를 호출해 토큰을 절약합니다.
            </div>
          </div>
          <input
            type="checkbox"
            checked={aiSettings.autoExplainOnError}
            onChange={(e) =>
              onChangeSettings({
                ...aiSettings,
                autoExplainOnError: e.target.checked,
              })
            }
            className="size-4 accent-fg"
          />
        </label>
      </section>

      {/* Compact local / CLI status list */}
      <section className="space-y-2 py-3.5">
        <h2 className="text-xs font-medium text-fg">자동 감지된 AI (구독 CLI · 로컬)</h2>
        <div className="divide-y divide-border rounded-md border border-border bg-subtle/30">
          {localAndCliProviders.map((p) => {
            const meta = statusMeta(p.status);
            return (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={`size-1.5 shrink-0 rounded-full ${meta.dotClass}`} />
                    <span className="font-medium text-fg">{p.label}</span>
                    <span className="text-[10px] text-fg-faint">{meta.label}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-fg-muted">{p.detail}</div>
                </div>
                {p.status === "needs_login" && (
                  <button
                    type="button"
                    onClick={() => void onLaunchCliLogin(p.id)}
                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-border-strong bg-bg px-2 text-[11px] font-medium text-fg hover:bg-muted"
                  >
                    <Terminal className="size-3 shrink-0" />
                    <span>로그인</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Progressive disclosure: API Keys & Advanced Paths */}
      <section className="py-3">
        <details className="group" open={!hasAnyReady}>
          <summary className="flex cursor-pointer list-none items-center justify-between py-1 text-xs font-medium text-fg-muted hover:text-fg">
            <span>API 키 연결 · 고급 설정</span>
            <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
          </summary>

          <div className="mt-3 space-y-4">
            {/* API keys stored in OS keychain */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-fg">
                  API 키 (OS 자격증명 저장소 보관)
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[10px] ${
                    aiStatus.keyringAvailable ? "text-ac" : "text-tle"
                  }`}
                >
                  <ShieldCheck className="size-3 shrink-0" />
                  <span>{aiStatus.keyringAvailable ? "키체인 안전 저장" : "키체인 확인 필요"}</span>
                </span>
              </div>

              <div className="space-y-2">
                {apiProviders.map((api) => {
                  const meta = statusMeta(api.status);
                  const busy = savingKeyId === api.id;
                  return (
                    <div
                      key={api.id}
                      className="rounded-md border border-border bg-subtle/40 p-2.5"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <KeyRound className="size-3 text-fg-muted" />
                          <span className="font-medium text-fg">{api.label}</span>
                          <span className="text-[10px] text-fg-faint">· {meta.label}</span>
                        </div>
                        {api.hasStoredKey && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteKey(api.id)}
                            className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10px] text-fg-muted hover:bg-muted hover:text-wa disabled:opacity-40"
                          >
                            <Trash2 className="size-2.5 shrink-0" />
                            <span>삭제</span>
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="password"
                          value={keyDrafts[api.id] ?? ""}
                          onChange={(e) =>
                            setKeyDrafts((prev) => ({ ...prev, [api.id]: e.target.value }))
                          }
                          placeholder={
                            api.hasStoredKey ? "새 키 입력 시 덮어쓰기" : "API 키 입력..."
                          }
                          className="h-7 flex-1 rounded border border-border bg-bg px-2 font-mono text-xs text-fg placeholder:text-fg-faint"
                        />
                        <button
                          type="button"
                          disabled={busy || !(keyDrafts[api.id] ?? "").trim()}
                          onClick={() => void handleSaveKey(api.id)}
                          className="inline-flex h-7 shrink-0 items-center rounded border border-border-strong bg-bg px-2.5 text-[11px] font-medium text-fg hover:bg-muted disabled:opacity-40"
                        >
                          {busy ? "저장 중..." : "저장"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Advanced paths & custom model */}
            <div className="space-y-2.5 border-t border-border pt-3">
              {selectedProviderInfo && targetProviderId && (
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-fg-muted">
                    커스텀 모델 ID 직접 입력 ({selectedProviderInfo.label})
                  </span>
                  <input
                    type="text"
                    value={currentTargetModel}
                    placeholder={selectedProviderInfo.defaultModel}
                    onChange={(e) => updateModelForTarget(e.target.value)}
                    className="h-7 rounded border border-border bg-bg px-2 font-mono text-xs text-fg placeholder:text-fg-faint"
                  />
                </label>
              )}

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-fg-muted">Ollama 서버 주소</span>
                <input
                  type="text"
                  value={aiSettings.ollamaBaseUrl}
                  onChange={(e) =>
                    onChangeSettings({
                      ...aiSettings,
                      ollamaBaseUrl: e.target.value || "http://127.0.0.1:11434",
                    })
                  }
                  placeholder="http://127.0.0.1:11434"
                  className="h-7 rounded border border-border bg-bg px-2 font-mono text-xs text-fg"
                />
              </label>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {localAndCliProviders
                  .filter((p) => p.kind === "cli")
                  .map((cli) => (
                    <label key={cli.id} className="flex flex-col gap-1">
                      <span className="text-[10px] text-fg-faint">{cli.label} 경로</span>
                      <input
                        type="text"
                        value={aiSettings.customCliPaths[cli.id] ?? ""}
                        placeholder="자동 탐색"
                        onChange={(e) => {
                          const nextPaths = { ...aiSettings.customCliPaths };
                          if (e.target.value.trim()) {
                            nextPaths[cli.id] = e.target.value;
                          } else {
                            delete nextPaths[cli.id];
                          }
                          onChangeSettings({ ...aiSettings, customCliPaths: nextPaths });
                        }}
                        className="h-7 rounded border border-border bg-bg px-2 font-mono text-[11px] text-fg placeholder:text-fg-faint"
                      />
                    </label>
                  ))}
              </div>
            </div>
          </div>
        </details>
      </section>
    </div>
  );
}
