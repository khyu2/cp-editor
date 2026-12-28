import {
  AlertCircle,
  BookOpen,
  Bug,
  ChevronDown,
  ChevronRight,
  Code2,
  Eye,
  Lightbulb,
  RefreshCw,
  RotateCcw,
  Send,
  Settings,
  Square,
  Terminal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AiMessageView } from "@/features/ai/AiMessageView";
import type { TabAiStreamState, TabRunState } from "@/stores/useEditorStore";
import type {
  AiActionKind,
  AiDetectionSnapshot,
  AiProviderId,
  AiSelectedRange,
  Diagnostic,
  TabSession,
} from "@/types/ipc";

interface AiTutorPanelProps {
  tab: TabSession;
  runState: TabRunState;
  diagnostics: Diagnostic[];
  aiStatus: AiDetectionSnapshot;
  streamState?: TabAiStreamState;
  statementFetching: boolean;
  selection: AiSelectedRange | null;
  autoExplainOnError: boolean;
  onToggleAutoExplain: (next: boolean) => void;
  onSendAction: (options: {
    action: AiActionKind;
    userMessage?: string;
    focusCaseId?: string | null;
    hintLevel?: number;
  }) => void;
  onCancel: () => void;
  onClearChat: () => void;
  onFetchStatement: () => void;
  onUpdateStatement: (text: string) => void;
  onJumpToLine: (line: number) => void;
  onAddTestCase: (input: string, expected: string) => void;
  onAppendToNote: (content: string) => void;
  onOpenAiSettings: () => void;
  onRefreshProviders: () => void;
  onRefreshModels: (providerId: AiProviderId) => Promise<void> | void;
  onSelectModel: (providerId: AiProviderId, modelId: string) => void;
  onLaunchCliLogin: (providerId: AiProviderId) => void;
}

export function AiTutorPanel({
  tab,
  runState,
  diagnostics,
  aiStatus,
  streamState,
  statementFetching,
  selection,
  autoExplainOnError,
  onToggleAutoExplain,
  onSendAction,
  onCancel,
  onClearChat,
  onFetchStatement,
  onUpdateStatement,
  onJumpToLine,
  onAddTestCase,
  onAppendToNote,
  onOpenAiSettings,
  onRefreshProviders,
  onRefreshModels,
  onSelectModel,
  onLaunchCliLogin,
}: AiTutorPanelProps) {
  const [inputText, setInputText] = useState("");
  const [statementOpen, setStatementOpen] = useState(
    () => tab.problemStatement?.status === "manual_required",
  );
  const [confirmReveal, setConfirmReveal] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const activeProvider = aiStatus.providers.find(
    (p) => p.id === aiStatus.activeProviderId,
  );
  const activeModelId = aiStatus.activeModel ?? activeProvider?.defaultModel ?? "default";
  const activeModelOptions =
    activeProvider?.modelOptions && activeProvider.modelOptions.length > 0
      ? activeProvider.modelOptions
      : (activeProvider?.availableModels ?? []).map((id) => ({ id, label: id }));
  const hasCurrentInOptions = activeModelOptions.some((m) => m.id === activeModelId);

  const aiSession = tab.aiSession ?? {
    messages: [],
    hintLevel: 0,
    solutionUnlocked: false,
  };
  const isStreaming = Boolean(streamState?.active);

  const hasSyntaxOrCompileError = Boolean(
    (runState.compileOutcome && !runState.compileOutcome.success) ||
      diagnostics.some((d) => d.severity === "error"),
  );

  const failingCases = tab.testCases.filter((tc) => {
    const v = runState.caseResults[tc.id]?.verdict;
    return v && v !== "AC" && v !== "PENDING" && v !== "RUNNING" && v !== "KILLED";
  });
  const allCasesAc =
    tab.testCases.length > 0 &&
    tab.testCases.every((tc) => runState.caseResults[tc.id]?.verdict === "AC");

  const nextHintLevel = Math.min(3, aiSession.hintLevel + 1);
  const needsLoginClis = aiStatus.providers.filter(
    (p) => p.kind === "cli" && p.status === "needs_login",
  );

  useEffect(() => {
    if (tab.problemStatement?.status === "manual_required") {
      setStatementOpen(true);
    }
  }, [tab.id, tab.problemStatement?.status]);

  useEffect(() => {
    setConfirmReveal(false);
  }, [tab.id]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [aiSession.messages.length, aiSession.messages[aiSession.messages.length - 1]?.content]);

  const handleSubmitChat = () => {
    const trimmed = inputText.trim();
    if (!trimmed || isStreaming) return;
    setInputText("");
    onSendAction({ action: "free_chat", userMessage: trimmed });
  };

  const handleRefresh = () => {
    setRefreshing(true);
    Promise.resolve(onRefreshProviders()).finally(() => setRefreshing(false));
  };

  const handleRefreshModels = () => {
    if (!aiStatus.activeProviderId) return;
    setRefreshingModels(true);
    Promise.resolve(onRefreshModels(aiStatus.activeProviderId)).finally(() =>
      setRefreshingModels(false),
    );
  };

  const stmtStatus = tab.problemStatement?.status ?? "empty";

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      {/* Provider status, quick model switcher & statement toggle bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-border bg-subtle/70 px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenAiSettings}
            title="AI 프로바이더 설정 열기"
            className="inline-flex min-w-0 shrink items-center gap-1.5 rounded px-1.5 py-0.5 text-fg-muted transition-colors hover:bg-muted hover:text-fg"
          >
            <span
              className={`size-1.5 shrink-0 rounded-full ${
                aiStatus.activeProviderId ? "bg-ac" : "bg-wa"
              }`}
            />
            <span className="truncate font-mono">
              {aiStatus.activeProviderLabel
                ? `${aiStatus.selectionMode === "auto" ? "Auto · " : ""}${aiStatus.activeProviderLabel}`
                : "AI 미연결 (클릭하여 연결)"}
            </span>
          </button>

          {aiStatus.activeProviderId && activeModelOptions.length > 0 && (
            <div className="flex min-w-0 items-center gap-1">
              <select
                aria-label="AI 모델 선택"
                value={activeModelId}
                disabled={isStreaming}
                onChange={(e) => onSelectModel(aiStatus.activeProviderId!, e.target.value)}
                className="h-6 max-w-[180px] truncate rounded border border-border bg-bg px-1.5 font-mono text-[11px] text-fg focus:border-border-strong focus:outline-none disabled:opacity-50"
              >
                {!hasCurrentInOptions && (
                  <option value={activeModelId}>{activeModelId}</option>
                )}
                {activeModelOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {(aiStatus.activeProviderId === "agy_cli" ||
                aiStatus.activeProviderId === "ollama") && (
                <button
                  type="button"
                  onClick={handleRefreshModels}
                  disabled={refreshingModels}
                  title="사용 가능한 모델 목록 새로고침"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-border bg-bg text-fg-muted hover:bg-muted hover:text-fg disabled:opacity-40"
                >
                  <RefreshCw
                    className={`size-3 shrink-0 ${refreshingModels ? "animate-spin" : ""}`}
                  />
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setStatementOpen((v) => !v)}
            className="inline-flex h-6 items-center gap-1 rounded border border-border bg-bg px-2 text-[11px] text-fg-muted transition-colors hover:bg-muted hover:text-fg"
          >
            {statementOpen ? (
              <ChevronDown className="size-3 shrink-0" />
            ) : (
              <ChevronRight className="size-3 shrink-0" />
            )}
            <BookOpen className="size-3 shrink-0" />
            <span>지문</span>
            <span
              className={`size-1.5 rounded-full ${
                stmtStatus === "ready"
                  ? "bg-ac"
                  : stmtStatus === "manual_required"
                    ? "bg-tle"
                    : "bg-fg-faint"
              }`}
            />
          </button>

          <button
            type="button"
            onClick={onClearChat}
            disabled={aiSession.messages.length === 0 && aiSession.hintLevel === 0}
            title="현재 탭 AI 대화 및 힌트 단계 초기화"
            className="inline-flex h-6 w-6 items-center justify-center rounded border border-border bg-bg text-fg-muted transition-colors hover:bg-muted hover:text-fg disabled:opacity-40"
          >
            <RotateCcw className="size-3 shrink-0" />
          </button>
        </div>
      </div>

      {/* Collapsible Problem Statement Drawer */}
      {statementOpen && (
        <div className="shrink-0 border-b border-border bg-subtle/40 px-3 py-2">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-fg-muted">
              문제 지문 컨텍스트
              {stmtStatus === "manual_required" && (
                <span className="ml-1.5 font-normal text-tle">
                  (자동 추출 차단됨 — 아래에 붙여넣어 주세요)
                </span>
              )}
            </span>
            {tab.problem?.url && (
              <button
                type="button"
                onClick={onFetchStatement}
                disabled={statementFetching}
                className="inline-flex h-5 items-center gap-1 rounded border border-border bg-bg px-1.5 text-[10px] text-fg-muted hover:bg-muted hover:text-fg disabled:opacity-50"
              >
                <RefreshCw
                  className={`size-2.5 shrink-0 ${statementFetching ? "animate-spin" : ""}`}
                />
                <span>{statementFetching ? "불러오는 중..." : "URL 다시 불러오기"}</span>
              </button>
            )}
          </div>
          <textarea
            value={tab.problemStatement?.text ?? ""}
            onChange={(e) => onUpdateStatement(e.target.value)}
            rows={4}
            placeholder="문제 본문·제약조건을 붙여넣어 주세요..."
            className="cp-scroll block w-full resize-y rounded-md border border-border bg-bg p-2 text-xs leading-relaxed text-fg placeholder:text-fg-faint focus:border-border-strong focus:outline-none"
          />
        </div>
      )}

      {/* Unconnected / Onboarding Helper Banner */}
      {!aiStatus.activeProviderId && (
        <div className="shrink-0 border-b border-tle/40 bg-tle/10 px-3 py-2.5 text-xs">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-medium text-fg">AI 프로바이더를 연결해 주세요</span>
            <button
              type="button"
              onClick={handleRefresh}
              className="inline-flex h-6 items-center gap-1 rounded border border-border bg-bg px-2 text-[11px] text-fg-muted hover:bg-muted hover:text-fg"
            >
              <RefreshCw className={`size-3 ${refreshing ? "animate-spin" : ""}`} />
              <span>다시 탐색</span>
            </button>
          </div>
          <p className="mb-2 text-[11px] leading-relaxed text-fg-muted">
            설치된 Antigravity(agy)/Claude/Codex CLI 로그인, 로컬 Ollama 실행, 또는 무료
            Gemini/OpenRouter API 키 중 하나만 연결하면 바로 학습 튜터를 사용할 수 있습니다.
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {needsLoginClis.map((cli) => (
              <button
                key={cli.id}
                type="button"
                onClick={() => onLaunchCliLogin(cli.id)}
                className="inline-flex h-6 items-center gap-1 rounded border border-border-strong bg-bg px-2 text-[11px] font-medium text-fg hover:bg-muted"
              >
                <Terminal className="size-3 shrink-0" />
                <span>{cli.label} 로그인</span>
              </button>
            ))}
            <button
              type="button"
              onClick={onOpenAiSettings}
              className="inline-flex h-6 items-center gap-1 rounded bg-accent px-2.5 text-[11px] font-medium text-accent-fg hover:opacity-90"
            >
              <Settings className="size-3 shrink-0" />
              <span>AI 연결 설정 열기</span>
            </button>
          </div>
        </div>
      )}

      {/* Quick Learning Actions */}
      <div className="shrink-0 border-b border-border bg-subtle/30 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={isStreaming}
            onClick={() => onSendAction({ action: "explain_syntax_error" })}
            className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors disabled:opacity-45 ${
              hasSyntaxOrCompileError
                ? "border-wa/60 bg-wa/15 text-wa hover:bg-wa/20"
                : "border-border bg-bg text-fg-muted hover:bg-muted hover:text-fg"
            }`}
          >
            <AlertCircle className="size-3.5 shrink-0" />
            <span>문법/오류 설명</span>
          </button>

          <div className="inline-flex items-center overflow-hidden rounded-md border border-border bg-bg">
            <button
              type="button"
              disabled={isStreaming}
              onClick={() =>
                onSendAction({ action: "problem_hint", hintLevel: nextHintLevel })
              }
              title={`다음 단계 힌트 (L${nextHintLevel}) 요청`}
              className="inline-flex h-7 items-center gap-1.5 px-2 text-[11px] font-medium text-fg transition-colors hover:bg-muted disabled:opacity-45"
            >
              <Lightbulb className="size-3.5 shrink-0 text-tle" />
              <span>힌트 L{nextHintLevel}</span>
            </button>
            <div className="flex h-7 items-center border-l border-border bg-subtle/60 px-1">
              {[1, 2, 3].map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  disabled={isStreaming}
                  onClick={() => onSendAction({ action: "problem_hint", hintLevel: lvl })}
                  title={`${lvl}단계 힌트 요청`}
                  className={`h-5 rounded px-1 font-mono text-[10px] transition-colors disabled:opacity-40 ${
                    aiSession.hintLevel >= lvl
                      ? "bg-muted font-semibold text-fg"
                      : "text-fg-faint hover:text-fg"
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={isStreaming}
            onClick={() =>
              onSendAction({
                action: "debug_failure",
                focusCaseId: failingCases[0]?.id ?? null,
              })
            }
            className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors disabled:opacity-45 ${
              failingCases.length > 0
                ? "border-re/60 bg-re/15 text-re hover:bg-re/20"
                : "border-border bg-bg text-fg-muted hover:bg-muted hover:text-fg"
            }`}
          >
            <Bug className="size-3.5 shrink-0" />
            <span>디버깅/반례</span>
          </button>

          <button
            type="button"
            disabled={isStreaming}
            onClick={() => onSendAction({ action: "review_code" })}
            className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors disabled:opacity-45 ${
              allCasesAc
                ? "border-ac/60 bg-ac/15 text-ac hover:bg-ac/20"
                : "border-border bg-bg text-fg-muted hover:bg-muted hover:text-fg"
            }`}
          >
            <Code2 className="size-3.5 shrink-0" />
            <span>코드 리뷰</span>
          </button>

          {!confirmReveal ? (
            <button
              type="button"
              disabled={isStreaming}
              onClick={() => {
                if (aiSession.solutionUnlocked) {
                  onSendAction({ action: "reveal_solution" });
                } else {
                  setConfirmReveal(true);
                }
              }}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-bg px-2 text-[11px] text-fg-faint transition-colors hover:bg-muted hover:text-fg disabled:opacity-45"
            >
              <Eye className="size-3 shrink-0" />
              <span>정답 보기</span>
            </button>
          ) : (
            <div className="inline-flex items-center gap-1 rounded-md border border-tle/50 bg-tle/10 px-2 py-0.5 text-[11px]">
              <span className="text-fg">정답 코드를 열까요?</span>
              <button
                type="button"
                onClick={() => {
                  setConfirmReveal(false);
                  onSendAction({ action: "reveal_solution" });
                }}
                className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-medium text-accent-fg"
              >
                열기
              </button>
              <button
                type="button"
                onClick={() => setConfirmReveal(false)}
                className="rounded px-1 py-0.5 text-[10px] text-fg-muted hover:text-fg"
              >
                취소
              </button>
            </div>
          )}
        </div>

        {selection && (
          <div className="mt-1.5 text-[10px] font-mono text-fg-faint">
            에디터 선택 영역 포함됨: Line {selection.startLine}
            {selection.endLine !== selection.startLine ? `~${selection.endLine}` : ""}
          </div>
        )}
      </div>

      {/* Chat Messages */}
      <div className="cp-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {aiSession.messages.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-subtle/30 p-3.5 text-[11px] leading-relaxed text-fg-muted">
            <div className="mb-1 font-medium text-fg">AI 학습 튜터</div>
            <p>
              상단 버튼으로 <strong>오류 설명</strong> · <strong>단계별 힌트(L1~L3)</strong> ·{" "}
              <strong>반례 디버깅</strong> · <strong>코드 리뷰</strong>를 바로 요청하거나 아래에
              질문을 입력하세요.
            </p>
          </div>
        ) : (
          aiSession.messages.map((msg) => (
            <AiMessageView
              key={msg.id}
              message={msg}
              isStreaming={
                isStreaming && streamState?.assistantMessageId === msg.id
              }
              onJumpToLine={onJumpToLine}
              onAddTestCase={onAddTestCase}
              onAppendToNote={onAppendToNote}
            />
          ))
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Chat Input Footer */}
      <div className="shrink-0 border-t border-border bg-subtle/50 p-2.5">
        <div className="flex items-end gap-2">
          <textarea
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmitChat();
              }
            }}
            rows={2}
            placeholder="질문을 입력하세요... (Enter 전송, Shift+Enter 줄바꿈)"
            className="cp-scroll min-h-[42px] max-h-28 flex-1 resize-none rounded-md border border-border bg-bg px-2.5 py-1.5 text-xs leading-relaxed text-fg placeholder:text-fg-faint focus:border-border-strong focus:outline-none"
          />
          {isStreaming ? (
            <button
              type="button"
              onClick={onCancel}
              title="응답 생성 중단"
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-md border border-wa/50 bg-wa/15 px-3 text-xs font-medium text-wa hover:bg-wa/25"
            >
              <Square className="size-3 shrink-0 fill-current" />
              <span>중단</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmitChat}
              disabled={!inputText.trim()}
              title="전송"
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-md bg-accent px-3 text-xs font-medium text-accent-fg hover:opacity-90 disabled:opacity-40"
            >
              <Send className="size-3.5 shrink-0" />
              <span>전송</span>
            </button>
          )}
        </div>

        <div className="mt-1.5 flex items-center text-[10px] text-fg-faint">
          <label className="inline-flex cursor-pointer items-center gap-1.5 select-none hover:text-fg-muted">
            <input
              type="checkbox"
              checked={autoExplainOnError}
              onChange={(e) => onToggleAutoExplain(e.target.checked)}
              className="size-3 accent-fg"
            />
            <span>CE/RE 시 자동 오류 설명</span>
          </label>
        </div>
      </div>
    </div>
  );
}
