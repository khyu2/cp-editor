import { create } from "zustand";
import { FALLBACK_SETTINGS, ipc } from "@/lib/ipc";
import {
  createScratchTab,
  createTestCase,
  generateId,
  mergeCompanionProblem,
} from "@/lib/tabHelpers";
import type {
  AppSettings,
  CaseRunResult,
  CheckerMode,
  CompanionProblemPayload,
  CompanionStatus,
  CompileOutcome,
  DetectedToolchains,
  DiffViewMode,
  Language,
  RunCaseFinishEvent,
  RunCaseStartEvent,
  RunCompileEvent,
  RunCompletedEvent,
  SidecarData,
  TabSession,
  TestCaseInput,
} from "@/types/ipc";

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
  tabs: TabSession[];
  activeTabId: string;
  runStates: Record<string, TabRunState>;
  diffMode: DiffViewMode;
  toast: ToastState | null;
  jumpRequest: { line: number; nonce: number } | null;

  hydrate: () => Promise<void>;
  setDiffMode: (mode: DiffViewMode) => void;
  showToast: (message: string, tone?: "info" | "error") => void;
  clearToast: () => void;
  requestJumpToLine: (line: number) => void;

  addTab: (language?: Language) => void;
  closeTab: (tabId: string) => void;
  selectTab: (tabId: string) => void;
  updateCode: (tabId: string, code: string) => void;
  setLanguage: (tabId: string, language: Language) => void;
  setChecker: (tabId: string, checker: CheckerMode) => void;
  setTimeLimit: (tabId: string, timeLimitMs: number) => void;

  addTestCase: (tabId: string) => void;
  updateTestCase: (
    tabId: string,
    caseId: string,
    patch: Partial<Pick<TestCaseInput, "input" | "expected">>,
  ) => void;
  deleteTestCase: (tabId: string, caseId: string) => void;

  applyCompanionProblem: (payload: CompanionProblemPayload) => void;
  setCompanionStatus: (status: CompanionStatus) => void;

  runCases: (tabId: string, onlyCaseIds?: string[]) => Promise<void>;
  cancelRun: (tabId: string) => Promise<void>;
  onCompileEvent: (event: RunCompileEvent) => void;
  onCaseStart: (event: RunCaseStartEvent) => void;
  onCaseFinish: (event: RunCaseFinishEvent) => void;
  onRunCompleted: (event: RunCompletedEvent) => void;

  saveTabToFile: (tabId: string, withSidecar: boolean, forceDialog?: boolean) => Promise<void>;
  openFileFromDisk: () => Promise<void>;
  saveSettings: (next: AppSettings) => Promise<void>;
  refreshDetectedToolchains: () => Promise<DetectedToolchains>;
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let toastCounter = 0;

function scheduleSessionSave(get: () => EditorStoreState) {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const { tabs, activeTabId, hydrated } = get();
    if (!hydrated) return;
    void ipc.saveSession({ activeTabId, tabs }).catch(() => {
      // Non-fatal in preview or transient IO errors.
    });
  }, 450);
}

const initialTab = createScratchTab("cpp", FALLBACK_SETTINGS.templates, 0);

export const useEditorStore = create<EditorStoreState>((set, get) => ({
  hydrated: false,
  settings: FALLBACK_SETTINGS,
  detectedToolchains: null,
  companionStatus: { running: false, port: 10043, error: null },
  tabs: [initialTab],
  activeTabId: initialTab.id,
  runStates: {},
  diffMode: "side-by-side",
  toast: null,
  jumpRequest: null,

  hydrate: async () => {
    const [settings, session, companionStatus, detected] = await Promise.all([
      ipc.getSettings().catch(() => FALLBACK_SETTINGS),
      ipc.loadSession().catch(() => ({ activeTabId: null, tabs: [] })),
      ipc.getCompanionStatus().catch(() => ({ running: false, port: 10043, error: null })),
      ipc.detectToolchains().catch(() => null),
    ]);

    const restoredTabs =
      session.tabs.length > 0
        ? session.tabs
        : [createScratchTab("cpp", settings.templates, 0)];

    const activeId =
      session.activeTabId && restoredTabs.some((t) => t.id === session.activeTabId)
        ? session.activeTabId
        : restoredTabs[0].id;

    set({
      hydrated: true,
      settings,
      detectedToolchains: detected,
      companionStatus,
      tabs: restoredTabs,
      activeTabId: activeId,
    });
  },

  setDiffMode: (mode) => set({ diffMode: mode }),

  showToast: (message, tone = "info") => {
    const id = ++toastCounter;
    set({ toast: { id, message, tone } });
    setTimeout(() => {
      if (get().toast?.id === id) {
        set({ toast: null });
      }
    }, 3200);
  },

  clearToast: () => set({ toast: null }),

  requestJumpToLine: (line) =>
    set({ jumpRequest: { line, nonce: Date.now() + Math.random() } }),

  addTab: (language) => {
    const { tabs, settings, activeTabId } = get();
    const active = tabs.find((t) => t.id === activeTabId);
    const nextLang = language ?? active?.language ?? "cpp";
    const tab = createScratchTab(nextLang, settings.templates, tabs.length);
    set({ tabs: [...tabs, tab], activeTabId: tab.id });
    scheduleSessionSave(get);
  },

  closeTab: (tabId) => {
    const { tabs, activeTabId, settings, runStates } = get();
    void ipc.cancelRun(tabId);

    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;

    const remaining = tabs.filter((t) => t.id !== tabId);
    const nextRunStates = { ...runStates };
    delete nextRunStates[tabId];

    if (remaining.length === 0) {
      const fresh = createScratchTab("cpp", settings.templates, 0);
      set({ tabs: [fresh], activeTabId: fresh.id, runStates: nextRunStates });
      scheduleSessionSave(get);
      return;
    }

    const nextActive =
      activeTabId === tabId
        ? remaining[Math.max(0, idx - 1)].id
        : activeTabId;

    set({ tabs: remaining, activeTabId: nextActive, runStates: nextRunStates });
    scheduleSessionSave(get);
  },

  selectTab: (tabId) => {
    set({ activeTabId: tabId });
    scheduleSessionSave(get);
  },

  updateCode: (tabId, code) => {
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId ? { ...t, code, dirty: true } : t,
      ),
    }));
    scheduleSessionSave(get);
  },

  setLanguage: (tabId, language) => {
    const { settings } = get();
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId) return t;
        const oldTemplate = settings.templates[t.language]?.trim() ?? "";
        const shouldSwapTemplate = t.code.trim() === "" || t.code.trim() === oldTemplate;
        const nextCode = shouldSwapTemplate ? settings.templates[language] ?? "" : t.code;
        return { ...t, language, code: nextCode, dirty: true };
      }),
    }));
    scheduleSessionSave(get);
  },

  setChecker: (tabId, checker) => {
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, checker } : t)),
    }));
    scheduleSessionSave(get);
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
    scheduleSessionSave(get);
  },

  addTestCase: (tabId) => {
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId
          ? { ...t, testCases: [...t.testCases, createTestCase("", "")] }
          : t,
      ),
    }));
    scheduleSessionSave(get);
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
    scheduleSessionSave(get);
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
    scheduleSessionSave(get);
  },

  applyCompanionProblem: (payload) => {
    const { tabs, activeTabId, settings, showToast } = get();
    const active = tabs.find((t) => t.id === activeTabId);
    const defaultLang = active?.language ?? "cpp";
    const merged = mergeCompanionProblem(tabs, payload, defaultLang, settings.templates);

    set({ tabs: merged.tabs, activeTabId: merged.activeTabId });
    scheduleSessionSave(get);

    if (merged.focusedExisting) {
      showToast(`기존 탭으로 이동했습니다: ${payload.name}`);
    } else {
      showToast(`문제 수신: ${payload.name} (예제 ${payload.tests.length}개)`);
    }
  },

  setCompanionStatus: (status) => set({ companionStatus: status }),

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
      };
    });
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
  },

  saveTabToFile: async (tabId, withSidecar, forceDialog = false) => {
    const { tabs, showToast } = get();
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;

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
        }
      : null;

    try {
      await ipc.saveSourceFile(targetPath, tab.code, sidecar);
      const baseName = targetPath.split(/[\\/]/).pop() ?? tab.title;
      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.id === tabId
            ? {
                ...t,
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
      };
      set((state) => ({ tabs: [...state.tabs, newTab], activeTabId: newTab.id }));
      scheduleSessionSave(get);
      showToast(`파일 열기 완료: ${loaded.title}`);
    } catch (err) {
      showToast(`파일 열기 실패: ${String(err)}`, "error");
    }
  },

  saveSettings: async (next) => {
    const { showToast } = get();
    try {
      const status = await ipc.saveSettings(next);
      set({ settings: next, companionStatus: status });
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
}));
