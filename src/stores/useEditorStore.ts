import { create } from "zustand";
import { applyLspTextEditsToString, mergeTabDiagnostics } from "@/features/editor/lsp/lspAdapters";
import {
  DEFAULT_AI_SETTINGS,
  FALLBACK_AI_SNAPSHOT,
  FALLBACK_SETTINGS,
  ipc,
} from "@/lib/ipc";
import {
  createEmptyAiSession,
  createScratchTab,
  createTestCase,
  generateId,
  inferPlatformFromUrl,
  mergeCompanionProblem,
  normalizeTabSession,
  problemRecordToTab,
  tabToProblemRecord,
} from "@/lib/tabHelpers";
import type {
  AiActionKind,
  AiCaseContext,
  AiChatMessage,
  AiChunkEvent,
  AiDetectionSnapshot,
  AiDoneEvent,
  AiErrorEvent,
  AiProviderId,
  AiSelectedRange,
  AppSettings,
  BuildCacheStats,
  CaseRunResult,
  CheckerMode,
  CodeSnippet,
  CompanionProblemPayload,
  CompanionStatus,
  CompileOutcome,
  DetectedToolchains,
  Diagnostic,
  DiffViewMode,
  Language,
  LspDiagnosticsEvent,
  LspStatusInfo,
  PchStatusInfo,
  ProblemListFilter,
  ProblemStatus,
  ProblemSummary,
  RunCaseFinishEvent,
  RunCaseStartEvent,
  RunCompileEvent,
  RunCompletedEvent,
  SidecarData,
  TabSession,
  TagCount,
  TestCaseInput,
  Verdict,
} from "@/types/ipc";

export type RightPaneTab = "testcases" | "note" | "ai";

export interface TabAiStreamState {
  requestId: string;
  assistantMessageId: string;
  active: boolean;
}

const MAX_PERSISTED_AI_MESSAGES = 40;
const SIDEBAR_STORAGE_KEY = "cp-editor.problem-sidebar-open";

function loadInitialSidebarOpen(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function defaultUserPromptForAction(action: AiActionKind, hintLevel: number): string {
  switch (action) {
    case "explain_syntax_error":
      return "현재 코드의 문법/컴파일 오류 원인과 수정 방향을 설명해 주세요.";
    case "problem_hint":
      return `문제 풀이 ${hintLevel}단계 힌트를 주세요.`;
    case "debug_failure":
      return "실패한 테스트케이스(WA/TLE/RE)의 원인을 분석하고 반례나 점검 포인트를 알려주세요.";
    case "review_code":
      return "현재 코드의 시간·공간 복잡도와 엣지 케이스, 개선점을 리뷰해 주세요.";
    case "reveal_solution":
      return "정답 예시 코드와 핵심 풀이를 설명해 주세요.";
    case "summarize_note":
      return "현재 풀이와 접근법을 학습 노트용으로 간결하게 요약해 주세요.";
    case "free_chat":
      return "";
  }
}

export interface TabRunState {
  running: boolean;
  runId: string | null;
  compileOutcome: CompileOutcome | null;
  caseResults: Record<string, CaseRunResult>;
  runningCaseIds: Record<string, boolean>;
}

export const EMPTY_RUN_STATE: TabRunState = {
  running: false,
  runId: null,
  compileOutcome: null,
  caseResults: {},
  runningCaseIds: {},
};

interface ToastState {
  id: number;
  message: string;
  tone: "info" | "error";
}

interface EditorStoreState {
  hydrated: boolean;
  settings: AppSettings;
  detectedToolchains: DetectedToolchains | null;
  companionStatus: CompanionStatus;
  snippets: CodeSnippet[];
  snippetRawFiles: Record<string, string>;
  cacheStats: BuildCacheStats;
  pchStatus: PchStatusInfo | null;
  lspStatus: LspStatusInfo;
  liveDiagnosticsByTab: Record<string, Diagnostic[]>;
  compileDiagnosticsStaleByTab: Record<string, boolean>;
  tabs: TabSession[];
  activeTabId: string;
  selectedCaseIdByTab: Record<string, string>;
  runStates: Record<string, TabRunState>;
  diffMode: DiffViewMode;
  rightPaneTab: RightPaneTab;
  problemSidebarOpen: boolean;
  problemSummaries: ProblemSummary[];
  problemTags: TagCount[];
  problemFilter: ProblemListFilter;
  problemsLoading: boolean;
  aiStatus: AiDetectionSnapshot;
  aiStreamingByTab: Record<string, TabAiStreamState>;
  aiStatementFetchingByTab: Record<string, boolean>;
  editorSelectionByTab: Record<string, AiSelectedRange | null>;
  lastAutoExplainedKeyByTab: Record<string, string>;
  toast: ToastState | null;
  jumpRequest: { line: number; nonce: number } | null;
  formatRequest: { tabId: string; nonce: number } | null;

  hydrate: () => Promise<void>;
  setDiffMode: (mode: DiffViewMode) => void;
  setRightPaneTab: (tab: RightPaneTab) => void;
  setEditorSelection: (tabId: string, selection: AiSelectedRange | null) => void;
  showToast: (message: string, tone?: "info" | "error") => void;
  clearToast: () => void;
  requestJumpToLine: (line: number) => void;
  requestFormatActiveTab: () => void;
  setSelectedCaseId: (tabId: string, caseId: string) => void;

  addTab: (language?: Language) => void;
  closeTab: (tabId: string) => void;
  selectTab: (tabId: string) => void;
  updateCode: (tabId: string, code: string) => void;
  setLanguage: (tabId: string, language: Language) => void;
  setChecker: (tabId: string, checker: CheckerMode) => void;
  setTimeLimit: (tabId: string, timeLimitMs: number) => void;
  setMemoryLimit: (tabId: string, memoryLimitMb: number) => void;

  addTestCase: (tabId: string) => void;
  addTestCaseWithContent: (tabId: string, input: string, expected: string) => void;
  updateTestCase: (
    tabId: string,
    caseId: string,
    patch: Partial<Pick<TestCaseInput, "input" | "expected">>,
  ) => void;
  deleteTestCase: (tabId: string, caseId: string) => void;

  applyCompanionProblem: (payload: CompanionProblemPayload) => void;
  setCompanionStatus: (status: CompanionStatus) => void;
  onLspStatus: (status: LspStatusInfo) => void;
  onLspDiagnostics: (event: LspDiagnosticsEvent) => void;
  installClangd: () => Promise<void>;
  uninstallClangd: () => Promise<void>;
  adjustFontSize: (delta: number | "reset") => Promise<void>;

  runCases: (tabId: string, onlyCaseIds?: string[]) => Promise<void>;
  cancelRun: (tabId: string) => Promise<void>;
  onCompileEvent: (event: RunCompileEvent) => void;
  onCaseStart: (event: RunCaseStartEvent) => void;
  onCaseFinish: (event: RunCaseFinishEvent) => void;
  onRunCompleted: (event: RunCompletedEvent) => void;

  copySubmission: (tabId: string) => Promise<void>;
  toggleVimMode: () => Promise<void>;

  saveTabToFile: (tabId: string, withSidecar: boolean, forceDialog?: boolean) => Promise<void>;
  openFileFromDisk: () => Promise<void>;
  saveSettings: (next: AppSettings) => Promise<void>;
  refreshDetectedToolchains: () => Promise<DetectedToolchains>;
  refreshRuntimeMeta: () => Promise<void>;
  clearBuildCache: () => Promise<void>;
  saveSnippetFile: (fileKey: string, rawJsonc: string) => Promise<boolean>;
  importSnippetFile: (targetKey: string) => Promise<void>;

  onAiStatus: (snapshot: AiDetectionSnapshot) => void;
  refreshAiProviders: () => Promise<AiDetectionSnapshot>;
  refreshAiModels: (providerId: AiProviderId) => Promise<AiDetectionSnapshot>;
  selectAiModel: (providerId: AiProviderId, modelId: string) => Promise<void>;
  launchAiCliLogin: (providerId: AiProviderId) => Promise<void>;
  setAiApiKey: (providerId: AiProviderId, apiKey: string) => Promise<void>;
  deleteAiApiKey: (providerId: AiProviderId) => Promise<void>;
  fetchProblemStatement: (tabId: string, urlOverride?: string) => Promise<void>;
  updateProblemStatement: (tabId: string, text: string) => void;
  sendAiAction: (
    tabId: string,
    options: {
      action: AiActionKind;
      userMessage?: string;
      focusCaseId?: string | null;
      hintLevel?: number;
      openPanel?: boolean;
    },
  ) => Promise<void>;
  cancelAiRequest: (tabId: string) => Promise<void>;
  clearAiSession: (tabId: string) => void;
  onAiChunk: (event: AiChunkEvent) => void;
  onAiDone: (event: AiDoneEvent) => void;
  onAiError: (event: AiErrorEvent) => void;

  toggleProblemSidebar: () => void;
  setProblemSidebarOpen: (open: boolean) => void;
  setProblemFilter: (patch: Partial<ProblemListFilter>) => void;
  refreshProblemLibrary: () => Promise<void>;
  openProblemFromDb: (problemId: string) => Promise<void>;
  createNewProblemNote: (input?: {
    title?: string;
    url?: string;
    difficulty?: string;
    tags?: string[];
  }) => Promise<void>;
  promoteScratchpadToProblem: (tabId: string, title?: string) => Promise<void>;
  updateProblemMeta: (
    tabId: string,
    patch: {
      title?: string;
      status?: ProblemStatus;
      difficulty?: string | null;
      tags?: string[];
      noteMarkdown?: string;
    },
  ) => void;
  appendToProblemNote: (tabId: string, markdownBlock: string) => void;
  deleteProblemFromDb: (problemId: string) => Promise<void>;
  exportProblemsToFolder: (problemIds?: string[]) => Promise<void>;
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
const problemDbSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
let librarySearchTimer: ReturnType<typeof setTimeout> | null = null;
let toastCounter = 0;

function scheduleSessionSave(get: () => EditorStoreState, dirtyTabId?: string) {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const { tabs, activeTabId, hydrated } = get();
    if (!hydrated) return;
    void ipc.saveSession({ activeTabId, tabs }).catch(() => {});
  }, 450);

  if (dirtyTabId) {
    scheduleProblemDbSave(get, dirtyTabId);
  }
}

function scheduleProblemDbSave(get: () => EditorStoreState, tabId: string) {
  const existing = problemDbSaveTimers.get(tabId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    problemDbSaveTimers.delete(tabId);
    const { tabs, settings, hydrated, refreshProblemLibrary } = get();
    if (!hydrated) return;
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab?.problemId) return;
    const record = tabToProblemRecord(
      tab,
      settings.defaultTimeLimitMs,
      settings.defaultMemoryLimitMb,
    );
    if (!record) return;
    void ipc
      .dbSaveProblem(record)
      .then(() => refreshProblemLibrary())
      .catch(() => {});
  }, 450);
  problemDbSaveTimers.set(tabId, timer);
}

const initialTab = createScratchTab("cpp", FALLBACK_SETTINGS.templates, 0);

export const useEditorStore = create<EditorStoreState>((set, get) => ({
  hydrated: false,
  settings: FALLBACK_SETTINGS,
  detectedToolchains: null,
  companionStatus: { running: false, port: 10043, error: null },
  snippets: [],
  snippetRawFiles: {},
  cacheStats: { entryCount: 0, totalBytes: 0 },
  pchStatus: null,
  lspStatus: {
    state: "idle",
    source: null,
    binaryPath: null,
    managedInstalled: false,
    progressPercent: null,
    detail: "Waiting for C++ tab",
  },
  liveDiagnosticsByTab: {},
  compileDiagnosticsStaleByTab: {},
  tabs: [initialTab],
  activeTabId: initialTab.id,
  selectedCaseIdByTab: {},
  runStates: {},
  diffMode: "side-by-side",
  rightPaneTab: "testcases",
  problemSidebarOpen: loadInitialSidebarOpen(),
  problemSummaries: [],
  problemTags: [],
  problemFilter: {},
  problemsLoading: false,
  aiStatus: FALLBACK_AI_SNAPSHOT,
  aiStreamingByTab: {},
  aiStatementFetchingByTab: {},
  editorSelectionByTab: {},
  lastAutoExplainedKeyByTab: {},
  toast: null,
  jumpRequest: null,
  formatRequest: null,

  hydrate: async () => {
    const [
      settings,
      session,
      companionStatus,
      detected,
      snippetBundle,
      cacheStats,
      pchStatus,
      lspStatus,
      aiStatus,
      problemSummaries,
      problemTags,
    ] = await Promise.all([
      ipc.getSettings().catch(() => FALLBACK_SETTINGS),
      ipc.loadSession().catch(() => ({ activeTabId: null, tabs: [] })),
      ipc.getCompanionStatus().catch(() => ({ running: false, port: 10043, error: null })),
      ipc.detectToolchains().catch(() => null),
      ipc.loadSnippets().catch(() => ({ snippets: [], rawFiles: {} })),
      ipc.getBuildCacheStats().catch(() => ({ entryCount: 0, totalBytes: 0 })),
      ipc.getPchStatus().catch(() => null),
      ipc.lspGetStatus().catch(() => ({
        state: "idle" as const,
        source: null,
        binaryPath: null,
        managedInstalled: false,
        progressPercent: null,
        detail: "Waiting for C++ tab",
      })),
      ipc.aiGetStatus().catch(() => FALLBACK_AI_SNAPSHOT),
      ipc.dbListProblems().catch(() => []),
      ipc.dbListTags().catch(() => []),
    ]);

    const normalizedSettings: AppSettings = {
      ...FALLBACK_SETTINGS,
      ...settings,
      ai: {
        ...DEFAULT_AI_SETTINGS,
        ...(settings.ai ?? {}),
        preferredModels: settings.ai?.preferredModels ?? {},
        customCliPaths: settings.ai?.customCliPaths ?? {},
      },
    };

    const restoredTabs =
      session.tabs.length > 0
        ? session.tabs.map(normalizeTabSession)
        : [createScratchTab("cpp", normalizedSettings.templates, 0)];

    const activeId =
      session.activeTabId && restoredTabs.some((t) => t.id === session.activeTabId)
        ? session.activeTabId
        : restoredTabs[0].id;

    set({
      hydrated: true,
      settings: normalizedSettings,
      detectedToolchains: detected,
      companionStatus,
      snippets: snippetBundle.snippets,
      snippetRawFiles: snippetBundle.rawFiles,
      cacheStats,
      pchStatus,
      lspStatus,
      aiStatus,
      problemSummaries,
      problemTags,
      tabs: restoredTabs,
      activeTabId: activeId,
    });
  },

  setDiffMode: (mode) => set({ diffMode: mode }),

  setRightPaneTab: (tab) => set({ rightPaneTab: tab }),

  setEditorSelection: (tabId, selection) =>
    set((state) => ({
      editorSelectionByTab: { ...state.editorSelectionByTab, [tabId]: selection },
    })),

  showToast: (message, tone = "info") => {
    const id = ++toastCounter;
    set({ toast: { id, message, tone } });
    setTimeout(() => {
      if (get().toast?.id === id) {
        set({ toast: null });
      }
    }, 3500);
  },

  clearToast: () => set({ toast: null }),

  requestJumpToLine: (line) =>
    set({ jumpRequest: { line, nonce: Date.now() + Math.random() } }),

  requestFormatActiveTab: () => {
    const { activeTabId } = get();
    set({ formatRequest: { tabId: activeTabId, nonce: Date.now() + Math.random() } });
  },

  setSelectedCaseId: (tabId, caseId) =>
    set((state) => ({
      selectedCaseIdByTab: { ...state.selectedCaseIdByTab, [tabId]: caseId },
    })),

  addTab: (language) => {
    const { tabs, settings, activeTabId } = get();
    const active = tabs.find((t) => t.id === activeTabId);
    const nextLang = language ?? active?.language ?? "cpp";
    const tab = createScratchTab(nextLang, settings.templates, tabs.length);
    set({ tabs: [...tabs, tab], activeTabId: tab.id });
    scheduleSessionSave(get);
  },

  closeTab: (tabId) => {
    const {
      tabs,
      activeTabId,
      settings,
      runStates,
      liveDiagnosticsByTab,
      compileDiagnosticsStaleByTab,
      aiStreamingByTab,
      aiStatementFetchingByTab,
      editorSelectionByTab,
      lastAutoExplainedKeyByTab,
    } = get();
    void ipc.cancelRun(tabId);
    void ipc.lspCloseDocument(tabId);
    void ipc.aiCancelRequest(tabId);

    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;

    const remaining = tabs.filter((t) => t.id !== tabId);
    const nextRunStates = { ...runStates };
    delete nextRunStates[tabId];
    const nextLiveDiags = { ...liveDiagnosticsByTab };
    delete nextLiveDiags[tabId];
    const nextStale = { ...compileDiagnosticsStaleByTab };
    delete nextStale[tabId];
    const nextAiStreaming = { ...aiStreamingByTab };
    delete nextAiStreaming[tabId];
    const nextAiFetching = { ...aiStatementFetchingByTab };
    delete nextAiFetching[tabId];
    const nextSelections = { ...editorSelectionByTab };
    delete nextSelections[tabId];
    const nextAutoKeys = { ...lastAutoExplainedKeyByTab };
    delete nextAutoKeys[tabId];

    if (remaining.length === 0) {
      const fresh = createScratchTab("cpp", settings.templates, 0);
      set({
        tabs: [fresh],
        activeTabId: fresh.id,
        runStates: nextRunStates,
        liveDiagnosticsByTab: nextLiveDiags,
        compileDiagnosticsStaleByTab: nextStale,
        aiStreamingByTab: nextAiStreaming,
        aiStatementFetchingByTab: nextAiFetching,
        editorSelectionByTab: nextSelections,
        lastAutoExplainedKeyByTab: nextAutoKeys,
      });
      scheduleSessionSave(get);
      return;
    }

    const nextActive =
      activeTabId === tabId
        ? remaining[Math.max(0, idx - 1)].id
        : activeTabId;

    set({
      tabs: remaining,
      activeTabId: nextActive,
      runStates: nextRunStates,
      liveDiagnosticsByTab: nextLiveDiags,
      compileDiagnosticsStaleByTab: nextStale,
      aiStreamingByTab: nextAiStreaming,
      aiStatementFetchingByTab: nextAiFetching,
      editorSelectionByTab: nextSelections,
      lastAutoExplainedKeyByTab: nextAutoKeys,
    });
    scheduleSessionSave(get);
  },

  selectTab: (tabId) => {
    set({ activeTabId: tabId });
    scheduleSessionSave(get);
  },

  updateCode: (tabId, code) => {
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId) return t;
        const nextStatus =
          t.problemId && (!t.problemStatus || t.problemStatus === "todo")
            ? "solving"
            : t.problemStatus;
        return {
          ...t,
          code,
          dirty: true,
          problemStatus: nextStatus,
          codeByLanguage: {
            ...(t.codeByLanguage ?? {}),
            [t.language]: code,
          },
        };
      }),
      compileDiagnosticsStaleByTab: {
        ...state.compileDiagnosticsStaleByTab,
        [tabId]: true,
      },
    }));
    scheduleSessionSave(get, tabId);
  },

  setLanguage: (tabId, language) => {
    const { settings } = get();
    if (language !== "cpp") {
      void ipc.lspCloseDocument(tabId);
    }
    set((state) => {
      const nextLive = { ...state.liveDiagnosticsByTab };
      delete nextLive[tabId];
      return {
        tabs: state.tabs.map((t) => {
          if (t.id !== tabId || t.language === language) return t;
          const updatedMap: Partial<Record<Language, string>> = {
            ...(t.codeByLanguage ?? {}),
            [t.language]: t.code,
          };
          const existingTarget = updatedMap[language];
          const nextCode =
            existingTarget !== undefined
              ? existingTarget
              : settings.templates[language] ?? "";
          updatedMap[language] = nextCode;
          return {
            ...t,
            language,
            code: nextCode,
            codeByLanguage: updatedMap,
            dirty: true,
          };
        }),
        liveDiagnosticsByTab: nextLive,
      };
    });
    scheduleSessionSave(get, tabId);
  },

  setChecker: (tabId, checker) => {
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, checker } : t)),
    }));
    scheduleSessionSave(get, tabId);
  },

  setTimeLimit: (tabId, timeLimitMs) => {
    const clamped = Math.max(100, Math.min(60000, Math.round(timeLimitMs)));
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId) return t;
        const problem = t.problem
          ? { ...t.problem, timeLimitMs: clamped }
          : {
              name: t.title,
              group: null,
              url: null,
              timeLimitMs: clamped,
              memoryLimitMb: state.settings.defaultMemoryLimitMb,
              batchId: null,
              batchSize: null,
            };
        return { ...t, problem };
      }),
    }));
    scheduleSessionSave(get, tabId);
  },

  setMemoryLimit: (tabId, memoryLimitMb) => {
    const clamped = Math.max(16, Math.min(8192, Math.round(memoryLimitMb)));
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId) return t;
        const problem = t.problem
          ? { ...t.problem, memoryLimitMb: clamped }
          : {
              name: t.title,
              group: null,
              url: null,
              timeLimitMs: state.settings.defaultTimeLimitMs,
              memoryLimitMb: clamped,
              batchId: null,
              batchSize: null,
            };
        return { ...t, problem };
      }),
    }));
    scheduleSessionSave(get, tabId);
  },

  addTestCase: (tabId) => {
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId
          ? { ...t, testCases: [...t.testCases, createTestCase("", "")] }
          : t,
      ),
    }));
    scheduleSessionSave(get, tabId);
  },

  addTestCaseWithContent: (tabId, input, expected) => {
    const nextCase = createTestCase(input, expected);
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId
          ? { ...t, testCases: [...t.testCases, nextCase] }
          : t,
      ),
      selectedCaseIdByTab: { ...state.selectedCaseIdByTab, [tabId]: nextCase.id },
    }));
    scheduleSessionSave(get, tabId);
    get().showToast("반례 테스트케이스를 추가했습니다.");
  },

  updateTestCase: (tabId, caseId, patch) => {
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              testCases: t.testCases.map((tc) =>
                tc.id === caseId ? { ...tc, ...patch } : tc,
              ),
            }
          : t,
      ),
    }));
    scheduleSessionSave(get, tabId);
  },

  deleteTestCase: (tabId, caseId) => {
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId) return t;
        const filtered = t.testCases.filter((tc) => tc.id !== caseId);
        return {
          ...t,
          testCases: filtered.length > 0 ? filtered : [createTestCase("", "")],
        };
      }),
    }));
    scheduleSessionSave(get, tabId);
  },

  applyCompanionProblem: (payload) => {
    const { tabs, activeTabId, settings, showToast, refreshProblemLibrary } = get();
    const active = tabs.find((t) => t.id === activeTabId);
    const defaultLang = active?.language ?? "cpp";
    const defaultCode = settings.templates[defaultLang] ?? "";

    void ipc
      .dbUpsertCompanionProblem(payload, defaultLang, defaultCode)
      .then((res) => {
        const latestTabs = get().tabs;
        const existingTab = latestTabs.find(
          (t) =>
            t.problemId === res.record.id ||
            (payload.url.trim().length > 0 &&
              t.problem?.url?.trim() === payload.url.trim()),
        );

        if (existingTab) {
          set({ activeTabId: existingTab.id });
          scheduleSessionSave(get);
          showToast(`기존 문제 탭으로 이동했습니다: ${res.record.title}`);
        } else {
          const newTab = problemRecordToTab(res.record, settings.templates);
          if (newTab.problem) {
            newTab.problem.batchId = payload.batchId;
            newTab.problem.batchSize = payload.batchSize;
          }
          set((s) => ({ tabs: [...s.tabs, newTab], activeTabId: newTab.id }));
          scheduleSessionSave(get);
          showToast(
            res.created
              ? `문제 노트 생성: ${res.record.title} (예제 ${payload.tests.length}개)`
              : `저장된 문제 노트 불러옴: ${res.record.title}`,
          );
          if (
            payload.url.trim() &&
            (!res.record.problemStatement || !res.record.problemStatement.text.trim())
          ) {
            void get().fetchProblemStatement(newTab.id, payload.url);
          }
        }
        void refreshProblemLibrary();
      })
      .catch(() => {
        // Fallback for non-Tauri preview runtime
        const merged = mergeCompanionProblem(tabs, payload, defaultLang, settings.templates);
        set({ tabs: merged.tabs, activeTabId: merged.activeTabId });
        scheduleSessionSave(get);
        showToast(
          merged.focusedExisting
            ? `기존 탭으로 이동했습니다: ${payload.name}`
            : `문제 수신: ${payload.name} (예제 ${payload.tests.length}개)`,
        );
      });
  },

  setCompanionStatus: (status) => set({ companionStatus: status }),

  onLspStatus: (status) => set({ lspStatus: status }),

  onLspDiagnostics: (event) =>
    set((state) => ({
      liveDiagnosticsByTab: {
        ...state.liveDiagnosticsByTab,
        [event.tabId]: event.diagnostics,
      },
    })),

  installClangd: async () => {
    const { showToast } = get();
    try {
      const status = await ipc.lspInstallClangd();
      set({ lspStatus: status });
      showToast("내장 clangd 설치가 완료되었습니다.");
    } catch (err) {
      showToast(`clangd 설치 실패: ${String(err)}`, "error");
    }
  },

  uninstallClangd: async () => {
    const { showToast } = get();
    try {
      const status = await ipc.lspUninstallClangd();
      set({ lspStatus: status });
      showToast("내장 clangd를 제거했습니다.");
    } catch (err) {
      showToast(`clangd 제거 실패: ${String(err)}`, "error");
    }
  },

  adjustFontSize: async (delta) => {
    const { settings, showToast } = get();
    const nextSize =
      delta === "reset"
        ? 13
        : Math.max(10, Math.min(24, settings.fontSize + delta));
    if (nextSize === settings.fontSize) return;
    const next = { ...settings, fontSize: nextSize };
    set({ settings: next });
    try {
      await ipc.saveSettings(next);
      showToast(`폰트 크기: ${nextSize}px`);
    } catch {
      // Keep local zoom even if persistence failed transiently.
    }
  },

  runCases: async (tabId, onlyCaseIds) => {
    const { tabs, settings, runStates, showToast } = get();
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;

    const targetCases = onlyCaseIds
      ? tab.testCases.filter((tc) => onlyCaseIds.includes(tc.id))
      : tab.testCases;

    if (targetCases.length === 0) {
      showToast("실행할 테스트케이스가 없습니다.", "error");
      return;
    }

    if (onlyCaseIds && onlyCaseIds.length === 1) {
      set((s) => ({
        selectedCaseIdByTab: { ...s.selectedCaseIdByTab, [tabId]: onlyCaseIds[0] },
      }));
    }

    const runId = generateId("run");
    const prevState = runStates[tabId] ?? EMPTY_RUN_STATE;
    const nextCaseResults = onlyCaseIds ? { ...prevState.caseResults } : {};
    for (const tc of targetCases) {
      delete nextCaseResults[tc.id];
    }

    set((state) => ({
      runStates: {
        ...state.runStates,
        [tabId]: {
          running: true,
          runId,
          compileOutcome: null,
          caseResults: nextCaseResults,
          runningCaseIds: {},
        },
      },
    }));

    try {
      await ipc.startRun({
        runId,
        tabId,
        language: tab.language,
        code: tab.code,
        cases: targetCases,
        timeLimitMs: tab.problem?.timeLimitMs ?? settings.defaultTimeLimitMs,
        memoryLimitMb: tab.problem?.memoryLimitMb ?? settings.defaultMemoryLimitMb,
        checker: tab.checker,
        oleLimitBytes: settings.oleLimitKb * 1024,
        maxConcurrency: settings.maxConcurrency,
      });
    } catch (err) {
      set((state) => ({
        runStates: {
          ...state.runStates,
          [tabId]: {
            ...(state.runStates[tabId] ?? EMPTY_RUN_STATE),
            running: false,
          },
        },
      }));
      showToast(String(err), "error");
    }
  },

  cancelRun: async (tabId) => {
    await ipc.cancelRun(tabId);
  },

  onCompileEvent: (event) => {
    set((state) => {
      const cur = state.runStates[event.tabId];
      if (!cur || cur.runId !== event.runId) return state;
      return {
        runStates: {
          ...state.runStates,
          [event.tabId]: {
            ...cur,
            compileOutcome: event.outcome,
          },
        },
        compileDiagnosticsStaleByTab: {
          ...state.compileDiagnosticsStaleByTab,
          [event.tabId]: false,
        },
      };
    });

    if (!event.outcome.success) {
      const state = get();
      if (state.settings.ai.autoExplainOnError && state.aiStatus.activeProviderId) {
        const tab = state.tabs.find((t) => t.id === event.tabId);
        if (tab) {
          const sig = `CE::${tab.code}::${event.outcome.stderr}`;
          if (state.lastAutoExplainedKeyByTab[event.tabId] !== sig) {
            set((s) => ({
              lastAutoExplainedKeyByTab: { ...s.lastAutoExplainedKeyByTab, [event.tabId]: sig },
            }));
            void get().sendAiAction(event.tabId, {
              action: "explain_syntax_error",
              openPanel: true,
            });
          }
        }
      }
    }
  },

  onCaseStart: (event) => {
    set((state) => {
      const cur = state.runStates[event.tabId];
      if (!cur || cur.runId !== event.runId) return state;
      return {
        runStates: {
          ...state.runStates,
          [event.tabId]: {
            ...cur,
            runningCaseIds: { ...cur.runningCaseIds, [event.caseId]: true },
          },
        },
      };
    });
  },

  onCaseFinish: (event) => {
    set((state) => {
      const cur = state.runStates[event.tabId];
      if (!cur || cur.runId !== event.runId) return state;
      const nextRunning = { ...cur.runningCaseIds };
      delete nextRunning[event.result.caseId];
      return {
        runStates: {
          ...state.runStates,
          [event.tabId]: {
            ...cur,
            runningCaseIds: nextRunning,
            caseResults: {
              ...cur.caseResults,
              [event.result.caseId]: event.result,
            },
          },
        },
      };
    });
  },

  onRunCompleted: (event) => {
    set((state) => {
      const cur = state.runStates[event.tabId];
      if (!cur || cur.runId !== event.runId) return state;
      return {
        runStates: {
          ...state.runStates,
          [event.tabId]: {
            ...cur,
            running: false,
            runningCaseIds: {},
          },
        },
      };
    });

    if (!event.cancelled) {
      const state = get();
      const run = state.runStates[event.tabId];
      const tab = state.tabs.find((t) => t.id === event.tabId);

      // Update per-language verdict & problem status for SQLite problem tabs
      if (run && tab) {
        let summaryVerdict: Verdict | null = null;
        if (run.compileOutcome && !run.compileOutcome.success) {
          summaryVerdict = "CE";
        } else if (tab.testCases.length > 0) {
          const results = tab.testCases
            .map((tc) => run.caseResults[tc.id])
            .filter(Boolean);
          if (results.length > 0) {
            const firstFail = results.find((r) => r.verdict !== "AC");
            if (firstFail) {
              summaryVerdict = firstFail.verdict;
            } else if (results.length === tab.testCases.length) {
              summaryVerdict = "AC";
            }
          }
        }

        if (summaryVerdict) {
          set((s) => ({
            tabs: s.tabs.map((t) => {
              if (t.id !== event.tabId) return t;
              let nextStatus = t.problemStatus;
              if (t.problemId && nextStatus !== "review") {
                if (summaryVerdict === "AC") {
                  nextStatus = "solved";
                } else if (!nextStatus || nextStatus === "todo") {
                  nextStatus = "solving";
                }
              }
              return {
                ...t,
                problemStatus: nextStatus,
                solutionVerdicts: {
                  ...(t.solutionVerdicts ?? {}),
                  [t.language]: summaryVerdict,
                },
              };
            }),
          }));
          scheduleSessionSave(get, event.tabId);
        }
      }

      if (state.settings.ai.autoExplainOnError && state.aiStatus.activeProviderId) {
        if (run && tab && run.compileOutcome?.success !== false) {
          const reResult = Object.values(run.caseResults).find((r) => r.verdict === "RE");
          if (reResult) {
            const sig = `RE::${tab.code}::${reResult.caseId}::${reResult.stderr.text}`;
            if (state.lastAutoExplainedKeyByTab[event.tabId] !== sig) {
              set((s) => ({
                lastAutoExplainedKeyByTab: {
                  ...s.lastAutoExplainedKeyByTab,
                  [event.tabId]: sig,
                },
              }));
              void get().sendAiAction(event.tabId, {
                action: "debug_failure",
                focusCaseId: reResult.caseId,
                openPanel: true,
              });
            }
          }
        }
      }
    }
  },

  copySubmission: async (tabId) => {
    const { tabs, showToast } = get();
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;

    try {
      const res = await ipc.copySubmissionCode(tab.language, tab.code);
      const notes: string[] = [];
      if (res.strippedBlocks > 0) notes.push(`로컬 블록 ${res.strippedBlocks}개 제거`);
      if (res.renamedJavaClass) notes.push(`${res.renamedJavaClass} → Main`);
      if (res.javaConstructorWarning) notes.push("생성자명 수동 확인 필요");
      const suffix = notes.length > 0 ? ` (${notes.join(", ")})` : "";
      showToast(`제출용 코드 복사 완료${suffix}`);
    } catch (err) {
      showToast(`복사 실패: ${String(err)}`, "error");
    }
  },

  toggleVimMode: async () => {
    const { settings, saveSettings } = get();
    await saveSettings({ ...settings, vimMode: !settings.vimMode });
  },

  saveTabToFile: async (tabId, withSidecar, forceDialog = false) => {
    const { tabs, settings, lspStatus, showToast } = get();
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;

    let codeToSave = tab.code;
    if (settings.formatOnSave && tab.language === "cpp" && lspStatus.state === "ready") {
      try {
        const edits = await ipc.lspFormatDocument(tab.id, tab.code, tab.filePath);
        if (edits.length > 0) {
          codeToSave = applyLspTextEditsToString(tab.code, edits);
        }
      } catch {
        // Proceed with save even if formatting fails.
      }
    }

    let targetPath = forceDialog ? null : tab.filePath;
    if (!targetPath) {
      const safeName = tab.title.replace(/[^\w.-]+/g, "_");
      targetPath = await ipc.pickSavePath(safeName, tab.language);
      if (!targetPath) return;
    }

    const sidecar: SidecarData | null = withSidecar
      ? {
          version: 1,
          language: tab.language,
          problem: tab.problem,
          checker: tab.checker,
          testCases: tab.testCases,
          problemStatement: tab.problemStatement ?? null,
        }
      : null;

    try {
      await ipc.saveSourceFile(targetPath, codeToSave, sidecar);
      const baseName = targetPath.split(/[\\/]/).pop() ?? tab.title;
      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.id === tabId
            ? {
                ...t,
                code: codeToSave,
                filePath: targetPath,
                title: t.problem ? t.title : baseName,
                dirty: false,
              }
            : t,
        ),
      }));
      scheduleSessionSave(get);
      showToast(withSidecar ? "소스 및 테스트케이스(.cp.json) 저장 완료" : "소스 파일 저장 완료");
    } catch (err) {
      showToast(`저장 실패: ${String(err)}`, "error");
    }
  },

  openFileFromDisk: async () => {
    const { tabs, showToast } = get();
    const path = await ipc.pickOpenPath();
    if (!path) return;

    const alreadyOpen = tabs.find((t) => t.filePath === path);
    if (alreadyOpen) {
      set({ activeTabId: alreadyOpen.id });
      return;
    }

    try {
      const loaded = await ipc.loadSourceFile(path);
      const newTab: TabSession = {
        id: generateId("tab"),
        title: loaded.sidecar?.problem?.name ?? loaded.title,
        language: loaded.language,
        code: loaded.code,
        filePath: loaded.filePath,
        dirty: false,
        problem: loaded.sidecar?.problem ?? null,
        checker: loaded.sidecar?.checker ?? { type: "tokenIgnoreWhitespace" },
        testCases:
          loaded.sidecar && loaded.sidecar.testCases.length > 0
            ? loaded.sidecar.testCases
            : [createTestCase("", "")],
        problemStatement: loaded.sidecar?.problemStatement ?? null,
        aiSession: createEmptyAiSession(),
      };
      set((state) => ({ tabs: [...state.tabs, newTab], activeTabId: newTab.id }));
      scheduleSessionSave(get);
      showToast(`파일 열기 완료: ${loaded.title}`);
    } catch (err) {
      showToast(`파일 열기 실패: ${String(err)}`, "error");
    }
  },

  saveSettings: async (next) => {
    const { showToast, refreshRuntimeMeta } = get();
    try {
      const status = await ipc.saveSettings(next);
      set({ settings: next, companionStatus: status });
      void refreshRuntimeMeta();
      showToast("설정이 저장되었습니다.");
    } catch (err) {
      showToast(`설정 저장 실패: ${String(err)}`, "error");
    }
  },

  refreshDetectedToolchains: async () => {
    const detected = await ipc.detectToolchains();
    set({ detectedToolchains: detected });
    return detected;
  },

  refreshRuntimeMeta: async () => {
    const [cacheStats, pchStatus, lspStatus] = await Promise.all([
      ipc.getBuildCacheStats().catch(() => ({ entryCount: 0, totalBytes: 0 })),
      ipc.getPchStatus().catch(() => null),
      ipc.lspGetStatus().catch(() => get().lspStatus),
    ]);
    set({ cacheStats, pchStatus, lspStatus });
  },

  clearBuildCache: async () => {
    const { showToast, refreshRuntimeMeta } = get();
    try {
      const stats = await ipc.clearBuildCache();
      set({ cacheStats: stats });
      void refreshRuntimeMeta();
      showToast("빌드 및 PCH 캐시를 초기화했습니다.");
    } catch (err) {
      showToast(`캐시 초기화 실패: ${String(err)}`, "error");
    }
  },

  saveSnippetFile: async (fileKey, rawJsonc) => {
    const { showToast } = get();
    try {
      const bundle = await ipc.saveSnippetFile(fileKey, rawJsonc);
      set({ snippets: bundle.snippets, snippetRawFiles: bundle.rawFiles });
      showToast(`스니펫(${fileKey}) 저장 완료`);
      return true;
    } catch (err) {
      showToast(`스니펫 문법 오류: ${String(err)}`, "error");
      return false;
    }
  },

  importSnippetFile: async (targetKey) => {
    const { showToast } = get();
    const path = await ipc.pickSnippetOpenPath();
    if (!path) return;
    try {
      const bundle = await ipc.importSnippetFile(path, targetKey);
      set({ snippets: bundle.snippets, snippetRawFiles: bundle.rawFiles });
      showToast(`VS Code 스니펫 가져오기 완료 (${targetKey})`);
    } catch (err) {
      showToast(`스니펫 가져오기 실패: ${String(err)}`, "error");
    }
  },

  onAiStatus: (snapshot) => set({ aiStatus: snapshot }),

  refreshAiProviders: async () => {
    const snapshot = await ipc.aiDetectProviders();
    set({ aiStatus: snapshot });
    return snapshot;
  },

  refreshAiModels: async (providerId) => {
    const snapshot = await ipc.aiRefreshModels(providerId);
    set({ aiStatus: snapshot });
    return snapshot;
  },

  selectAiModel: async (providerId, modelId) => {
    const { settings, aiStatus, showToast } = get();
    const cleaned = modelId.trim() || "default";
    const nextPreferred = { ...settings.ai.preferredModels, [providerId]: cleaned };
    const nextSettings: AppSettings = {
      ...settings,
      ai: {
        ...settings.ai,
        preferredModels: nextPreferred,
        selectedModel:
          settings.ai.selectionMode === "manual" &&
          settings.ai.selectedProviderId === providerId
            ? cleaned
            : settings.ai.selectedModel,
      },
    };

    const providerInfo = aiStatus.providers.find((p) => p.id === providerId);
    const label =
      providerInfo?.modelOptions?.find((m) => m.id === cleaned)?.label ?? cleaned;

    set({
      settings: nextSettings,
      aiStatus:
        aiStatus.activeProviderId === providerId
          ? { ...aiStatus, activeModel: cleaned }
          : aiStatus,
    });

    try {
      const status = await ipc.saveSettings(nextSettings);
      set({ companionStatus: status });
      showToast(`AI 모델 변경: ${label}`);
    } catch (err) {
      showToast(`모델 저장 실패: ${String(err)}`, "error");
    }
  },

  launchAiCliLogin: async (providerId) => {
    const { showToast } = get();
    try {
      await ipc.aiLaunchCliLogin(providerId);
      showToast("로그인 터미널을 열었습니다. 완료 후 '다시 탐색'을 눌러주세요.");
    } catch (err) {
      showToast(String(err), "error");
    }
  },

  setAiApiKey: async (providerId, apiKey) => {
    const { showToast } = get();
    try {
      const snapshot = await ipc.aiSetApiKey(providerId, apiKey);
      set({ aiStatus: snapshot });
      showToast("API 키를 OS 자격증명 저장소에 안전하게 저장했습니다.");
    } catch (err) {
      showToast(String(err), "error");
    }
  },

  deleteAiApiKey: async (providerId) => {
    const { showToast } = get();
    try {
      const snapshot = await ipc.aiDeleteApiKey(providerId);
      set({ aiStatus: snapshot });
      showToast("저장된 API 키를 삭제했습니다.");
    } catch (err) {
      showToast(String(err), "error");
    }
  },

  fetchProblemStatement: async (tabId, urlOverride) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    const targetUrl = (urlOverride ?? tab?.problem?.url ?? "").trim();
    if (!targetUrl) {
      get().showToast("연결된 문제 URL이 없습니다. 지문을 직접 붙여넣어 주세요.", "error");
      return;
    }

    set((s) => ({
      aiStatementFetchingByTab: { ...s.aiStatementFetchingByTab, [tabId]: true },
    }));

    try {
      const res = await ipc.aiFetchProblemStatement(targetUrl);
      const now = Date.now();
      set((state) => ({
        tabs: state.tabs.map((t) => {
          if (t.id !== tabId) return t;
          if (res.status === "ready" && res.text) {
            return {
              ...t,
              problemStatement: {
                text: res.text,
                source: "fetched",
                status: "ready",
                sourceUrl: targetUrl,
                updatedAt: now,
              },
            };
          }
          // Preserve existing manual text if any, otherwise mark manual_required.
          const existingText = t.problemStatement?.text?.trim() ?? "";
          return {
            ...t,
            problemStatement: {
              text: existingText,
              source: existingText ? t.problemStatement?.source ?? "manual" : "manual",
              status: existingText ? "ready" : "manual_required",
              sourceUrl: targetUrl,
              updatedAt: now,
            },
          };
        }),
      }));
      scheduleSessionSave(get, tabId);
      if (res.status !== "ready" && !urlOverride) {
        get().showToast(res.message);
      }
    } catch (err) {
      get().showToast(`지문 불러오기 실패: ${String(err)}`, "error");
    } finally {
      set((s) => ({
        aiStatementFetchingByTab: { ...s.aiStatementFetchingByTab, [tabId]: false },
      }));
    }
  },

  updateProblemStatement: (tabId, text) => {
    const trimmed = text.trim();
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              problemStatement: {
                text,
                source: "manual",
                status: trimmed.length > 0 ? "ready" : "empty",
                sourceUrl: t.problem?.url ?? t.problemStatement?.sourceUrl ?? null,
                updatedAt: Date.now(),
              },
            }
          : t,
      ),
    }));
    scheduleSessionSave(get, tabId);
  },

  sendAiAction: async (tabId, options) => {
    const state = get();
    const tab = state.tabs.find((t) => t.id === tabId);
    if (!tab) return;

    if (options.openPanel) {
      set({ rightPaneTab: "ai" });
    }

    const session = tab.aiSession ?? createEmptyAiSession();
    const requestedHintLevel =
      options.action === "problem_hint"
        ? Math.max(1, Math.min(3, options.hintLevel ?? Math.min(3, session.hintLevel + 1)))
        : session.hintLevel;
    const nextSolutionUnlocked =
      session.solutionUnlocked || options.action === "reveal_solution";

    const userText =
      options.userMessage?.trim() ||
      defaultUserPromptForAction(options.action, requestedHintLevel);
    if (!userText) return;

    const requestId = generateId("ai");
    const now = Date.now();
    const userMsg: AiChatMessage = {
      id: generateId("msg"),
      role: "user",
      action: options.action,
      content: userText,
      hintLevel: options.action === "problem_hint" ? requestedHintLevel : null,
      providerLabel: null,
      createdAt: now,
    };
    const assistantMsgId = generateId("msg");
    const assistantMsg: AiChatMessage = {
      id: assistantMsgId,
      role: "assistant",
      action: options.action,
      content: "",
      hintLevel: options.action === "problem_hint" ? requestedHintLevel : null,
      providerLabel: state.aiStatus.activeProviderLabel ?? null,
      createdAt: now + 1,
    };

    const runState = state.runStates[tabId] ?? EMPTY_RUN_STATE;
    const mergedDiagnostics = mergeTabDiagnostics(
      state.liveDiagnosticsByTab[tabId] ?? [],
      runState.compileOutcome?.diagnostics ?? [],
      Boolean(state.compileDiagnosticsStaleByTab[tabId]),
    );

    const caseContexts: AiCaseContext[] = tab.testCases.map((tc, index) => {
      const res = runState.caseResults[tc.id];
      return {
        index,
        caseId: tc.id,
        input: tc.input,
        expected: tc.expected,
        verdict: res?.verdict ?? null,
        timeMs: res?.timeMs ?? null,
        memoryKb: res?.memoryKb ?? null,
        stdout: res?.stdout.text ?? null,
        stderr: res?.stderr.text ?? null,
        message: res?.message ?? null,
      };
    });

    const priorHistory = session.messages.slice(-4);

    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== tabId) return t;
        const prev = t.aiSession ?? createEmptyAiSession();
        const combined = [...prev.messages, userMsg, assistantMsg].slice(
          -MAX_PERSISTED_AI_MESSAGES,
        );
        return {
          ...t,
          aiSession: {
            messages: combined,
            hintLevel: Math.max(prev.hintLevel, requestedHintLevel),
            solutionUnlocked: nextSolutionUnlocked,
          },
        };
      }),
      aiStreamingByTab: {
        ...s.aiStreamingByTab,
        [tabId]: {
          requestId,
          assistantMessageId: assistantMsgId,
          active: true,
        },
      },
    }));
    scheduleSessionSave(get);

    try {
      await ipc.aiSendMessage({
        requestId,
        tabId,
        action: options.action,
        userMessage: userText,
        language: tab.language,
        code: tab.code,
        selection: state.editorSelectionByTab[tabId] ?? null,
        problem: tab.problem,
        problemStatement: tab.problemStatement?.text ?? null,
        diagnostics: mergedDiagnostics,
        compileStderr: runState.compileOutcome?.success === false ? runState.compileOutcome.stderr : null,
        cases: caseContexts,
        focusCaseId: options.focusCaseId ?? null,
        hintLevel: requestedHintLevel,
        solutionUnlocked: nextSolutionUnlocked,
        history: priorHistory,
      });
    } catch (err) {
      const errText = String(err);
      set((s) => ({
        tabs: s.tabs.map((t) => {
          if (t.id !== tabId) return t;
          const prev = t.aiSession ?? createEmptyAiSession();
          return {
            ...t,
            aiSession: {
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === assistantMsgId ? { ...m, content: `⚠️ ${errText}` } : m,
              ),
            },
          };
        }),
        aiStreamingByTab: {
          ...s.aiStreamingByTab,
          [tabId]: { requestId, assistantMessageId: assistantMsgId, active: false },
        },
      }));
      get().showToast(errText, "error");
    }
  },

  cancelAiRequest: async (tabId) => {
    await ipc.aiCancelRequest(tabId);
    set((s) => {
      const cur = s.aiStreamingByTab[tabId];
      if (!cur) return s;
      return {
        aiStreamingByTab: {
          ...s.aiStreamingByTab,
          [tabId]: { ...cur, active: false },
        },
      };
    });
  },

  clearAiSession: (tabId) => {
    void ipc.aiCancelRequest(tabId);
    set((s) => {
      const nextStream = { ...s.aiStreamingByTab };
      delete nextStream[tabId];
      const nextAuto = { ...s.lastAutoExplainedKeyByTab };
      delete nextAuto[tabId];
      return {
        tabs: s.tabs.map((t) =>
          t.id === tabId ? { ...t, aiSession: createEmptyAiSession() } : t,
        ),
        aiStreamingByTab: nextStream,
        lastAutoExplainedKeyByTab: nextAuto,
      };
    });
    scheduleSessionSave(get, tabId);
  },

  onAiChunk: (event) => {
    set((state) => {
      const stream = state.aiStreamingByTab[event.tabId];
      if (!stream || stream.requestId !== event.requestId) return state;
      return {
        tabs: state.tabs.map((t) => {
          if (t.id !== event.tabId) return t;
          const prev = t.aiSession ?? createEmptyAiSession();
          return {
            ...t,
            aiSession: {
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === stream.assistantMessageId
                  ? { ...m, content: m.content + event.delta }
                  : m,
              ),
            },
          };
        }),
      };
    });
  },

  onAiDone: (event) => {
    let summarizedContent: string | null = null;
    set((state) => {
      const stream = state.aiStreamingByTab[event.tabId];
      if (!stream || stream.requestId !== event.requestId) return state;
      return {
        tabs: state.tabs.map((t) => {
          if (t.id !== event.tabId) return t;
          const prev = t.aiSession ?? createEmptyAiSession();
          return {
            ...t,
            aiSession: {
              ...prev,
              messages: prev.messages.map((m) => {
                if (m.id !== stream.assistantMessageId) return m;
                const finalText =
                  m.content.trim().length > 0 ? m.content : "(응답이 비어 있습니다.)";
                if (m.action === "summarize_note" && m.content.trim().length > 0) {
                  summarizedContent = m.content.trim();
                }
                return {
                  ...m,
                  providerLabel: `${event.providerLabel}${
                    event.model && event.model !== "default" ? ` · ${event.model}` : ""
                  }`,
                  content: finalText,
                };
              }),
            },
          };
        }),
        aiStreamingByTab: {
          ...state.aiStreamingByTab,
          [event.tabId]: { ...stream, active: false },
        },
      };
    });
    if (summarizedContent) {
      get().appendToProblemNote(event.tabId, summarizedContent);
      set({ rightPaneTab: "note" });
      get().showToast("AI 요약 초안을 노트에 추가했습니다.");
    }
    scheduleSessionSave(get, event.tabId);
  },

  onAiError: (event) => {
    set((state) => {
      const stream = state.aiStreamingByTab[event.tabId];
      if (!stream || stream.requestId !== event.requestId) return state;
      return {
        tabs: state.tabs.map((t) => {
          if (t.id !== event.tabId) return t;
          const prev = t.aiSession ?? createEmptyAiSession();
          return {
            ...t,
            aiSession: {
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === stream.assistantMessageId
                  ? {
                      ...m,
                      content:
                        m.content.trim().length > 0
                          ? `${m.content}\n\n⚠️ ${event.message}`
                          : `⚠️ ${event.message}`,
                    }
                  : m,
              ),
            },
          };
        }),
        aiStreamingByTab: {
          ...state.aiStreamingByTab,
          [event.tabId]: { ...stream, active: false },
        },
      };
    });
    scheduleSessionSave(get, event.tabId);
    get().showToast(event.message, "error");
  },

  toggleProblemSidebar: () => {
    const next = !get().problemSidebarOpen;
    get().setProblemSidebarOpen(next);
  },

  setProblemSidebarOpen: (open) => {
    set({ problemSidebarOpen: open });
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, open ? "1" : "0");
    } catch {
      // ignore storage quota errors
    }
    if (open) {
      void get().refreshProblemLibrary();
    }
  },

  setProblemFilter: (patch) => {
    const nextFilter = { ...get().problemFilter, ...patch };
    set({ problemFilter: nextFilter });
    if (librarySearchTimer) clearTimeout(librarySearchTimer);
    librarySearchTimer = setTimeout(() => {
      void get().refreshProblemLibrary();
    }, 180);
  },

  refreshProblemLibrary: async () => {
    const { problemFilter } = get();
    set({ problemsLoading: true });
    try {
      const [summaries, tags] = await Promise.all([
        ipc.dbListProblems(problemFilter),
        ipc.dbListTags(),
      ]);
      set({ problemSummaries: summaries, problemTags: tags });
    } finally {
      set({ problemsLoading: false });
    }
  },

  openProblemFromDb: async (problemId) => {
    const { tabs, settings, showToast } = get();
    const existing = tabs.find((t) => t.problemId === problemId);
    if (existing) {
      set({ activeTabId: existing.id });
      scheduleSessionSave(get);
      return;
    }

    try {
      const record = await ipc.dbGetProblem(problemId);
      if (!record) {
        showToast("문제 노트를 찾을 수 없습니다.", "error");
        return;
      }
      const nextTab = problemRecordToTab(record, settings.templates);
      set((s) => ({ tabs: [...s.tabs, nextTab], activeTabId: nextTab.id }));
      scheduleSessionSave(get);
    } catch (err) {
      showToast(`문제 열기 실패: ${String(err)}`, "error");
    }
  },

  createNewProblemNote: async (input) => {
    const { tabs, activeTabId, settings, showToast, refreshProblemLibrary } = get();
    const active = tabs.find((t) => t.id === activeTabId);
    const lang = active?.language ?? "cpp";
    const title = input?.title?.trim() || "새 문제 노트";
    try {
      const record = await ipc.dbCreateProblem({
        title,
        url: input?.url?.trim() || null,
        groupName: null,
        difficulty: input?.difficulty?.trim() || null,
        status: "todo",
        tags: input?.tags ?? [],
        language: lang,
        code: settings.templates[lang] ?? "",
        noteMarkdown: "",
        timeLimitMs: settings.defaultTimeLimitMs,
        memoryLimitMb: settings.defaultMemoryLimitMb,
        checker: { type: "tokenIgnoreWhitespace" },
        testCases: [createTestCase("", "")],
        problemStatement: null,
        aiSession: createEmptyAiSession(),
      });
      const nextTab = problemRecordToTab(record, settings.templates);
      set((s) => ({
        tabs: [...s.tabs, nextTab],
        activeTabId: nextTab.id,
        rightPaneTab: "note",
      }));
      scheduleSessionSave(get);
      void refreshProblemLibrary();
      showToast(`새 문제 노트 생성: ${record.title}`);
    } catch (err) {
      showToast(`문제 생성 실패: ${String(err)}`, "error");
    }
  },

  promoteScratchpadToProblem: async (tabId, titleOverride) => {
    const { tabs, settings, showToast, refreshProblemLibrary } = get();
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab || tab.problemId) return;

    const title = titleOverride?.trim() || tab.problem?.name || tab.title;
    try {
      const record = await ipc.dbCreateProblem({
        title,
        url: tab.problem?.url ?? null,
        groupName: tab.problem?.group ?? null,
        difficulty: tab.problemDifficulty ?? null,
        status: tab.problemStatus ?? "solving",
        tags: tab.problemTags ?? [],
        language: tab.language,
        code: tab.code,
        codeByLanguage: tab.codeByLanguage ?? { [tab.language]: tab.code },
        noteMarkdown: tab.noteMarkdown ?? "",
        timeLimitMs: tab.problem?.timeLimitMs ?? settings.defaultTimeLimitMs,
        memoryLimitMb: tab.problem?.memoryLimitMb ?? settings.defaultMemoryLimitMb,
        checker: tab.checker,
        testCases: tab.testCases,
        problemStatement: tab.problemStatement ?? null,
        aiSession: tab.aiSession ?? createEmptyAiSession(),
      });

      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.id === tabId
            ? {
                ...t,
                title: record.title,
                problemId: record.id,
                platform: record.platform,
                problemStatus: record.status,
                problem: t.problem
                  ? { ...t.problem, name: record.title }
                  : {
                      name: record.title,
                      group: null,
                      url: record.url,
                      timeLimitMs: record.timeLimitMs,
                      memoryLimitMb: record.memoryLimitMb,
                      batchId: null,
                      batchSize: null,
                    },
              }
            : t,
        ),
      }));
      scheduleSessionSave(get);
      void refreshProblemLibrary();
      showToast(`SQLite 노트에 저장했습니다: ${record.title}`);
    } catch (err) {
      showToast(`노트 저장 실패: ${String(err)}`, "error");
    }
  },

  updateProblemMeta: (tabId, patch) => {
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId) return t;
        const nextTitle = patch.title !== undefined ? patch.title : t.title;
        return {
          ...t,
          title: nextTitle,
          problem:
            patch.title !== undefined
              ? t.problem
                ? { ...t.problem, name: nextTitle }
                : {
                    name: nextTitle,
                    group: null,
                    url: null,
                    timeLimitMs: state.settings.defaultTimeLimitMs,
                    memoryLimitMb: state.settings.defaultMemoryLimitMb,
                    batchId: null,
                    batchSize: null,
                  }
              : t.problem,
          platform:
            t.platform ??
            (t.problem ? inferPlatformFromUrl(t.problem.url, t.problem.group) : "custom"),
          problemStatus:
            patch.status !== undefined ? patch.status : t.problemStatus ?? "todo",
          problemDifficulty:
            patch.difficulty !== undefined ? patch.difficulty : t.problemDifficulty ?? null,
          problemTags: patch.tags !== undefined ? patch.tags : t.problemTags ?? [],
          noteMarkdown:
            patch.noteMarkdown !== undefined ? patch.noteMarkdown : t.noteMarkdown ?? "",
        };
      }),
    }));
    scheduleSessionSave(get, tabId);
  },

  appendToProblemNote: (tabId, markdownBlock) => {
    const trimmed = markdownBlock.trim();
    if (!trimmed) return;
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId) return t;
        const prev = (t.noteMarkdown ?? "").trimEnd();
        const next = prev.length > 0 ? `${prev}\n\n${trimmed}\n` : `${trimmed}\n`;
        return { ...t, noteMarkdown: next };
      }),
    }));
    scheduleSessionSave(get, tabId);
    get().showToast("노트에 추가했습니다.");
  },

  deleteProblemFromDb: async (problemId) => {
    const { showToast, refreshProblemLibrary } = get();
    try {
      await ipc.dbDeleteProblem(problemId);
      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.problemId === problemId ? { ...t, problemId: null } : t,
        ),
      }));
      scheduleSessionSave(get);
      await refreshProblemLibrary();
      showToast("문제 노트를 삭제했습니다.");
    } catch (err) {
      showToast(`삭제 실패: ${String(err)}`, "error");
    }
  },

  exportProblemsToFolder: async (problemIds) => {
    const { problemSummaries, showToast } = get();
    const ids =
      problemIds && problemIds.length > 0
        ? problemIds
        : problemSummaries.map((p) => p.id);
    if (ids.length === 0) {
      showToast("내보낼 문제 노트가 없습니다.", "error");
      return;
    }

    const dir = await ipc.pickExportDirectory();
    if (!dir) return;

    try {
      const res = await ipc.dbExportProblems(ids, dir);
      showToast(`${res.exportedCount}개 문제 노트를 폴더로 내보냈습니다.`);
    } catch (err) {
      showToast(`내보내기 실패: ${String(err)}`, "error");
    }
  },
}));
