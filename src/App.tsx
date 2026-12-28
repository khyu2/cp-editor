import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RightWorkbenchPanel } from "@/features/ai/RightWorkbenchPanel";
import { CodeEditor } from "@/features/editor/CodeEditor";
import { mergeTabDiagnostics } from "@/features/editor/lsp/lspAdapters";
import { StatusBar } from "@/features/editor/StatusBar";
import { ProblemSidebar } from "@/features/notes/ProblemSidebar";
import {
  SettingsDialog,
  type SettingsTabKey,
} from "@/features/settings/SettingsDialog";
import { TabBar } from "@/features/tabs/TabBar";
import {
  FullOutputDialog,
  type FullOutputRequest,
} from "@/features/testcase/FullOutputDialog";
import { TopToolbar } from "@/features/toolbar/TopToolbar";
import { useGlobalShortcuts } from "@/hooks/useGlobalShortcuts";
import { useThemeSync } from "@/hooks/useThemeSync";
import { ipc } from "@/lib/ipc";
import { EMPTY_RUN_STATE, useEditorStore } from "@/stores/useEditorStore";

export function App() {
  const {
    settings,
    detectedToolchains,
    companionStatus,
    snippets,
    snippetRawFiles,
    cacheStats,
    pchStatus,
    lspStatus,
    liveDiagnosticsByTab,
    compileDiagnosticsStaleByTab,
    tabs,
    activeTabId,
    selectedCaseIdByTab,
    runStates,
    diffMode,
    rightPaneTab,
    problemSidebarOpen,
    problemSummaries,
    problemTags,
    problemFilter,
    problemsLoading,
    aiStatus,
    aiStreamingByTab,
    aiStatementFetchingByTab,
    editorSelectionByTab,
    toast,
    jumpRequest,
    formatRequest,
    hydrate,
    setDiffMode,
    setRightPaneTab,
    setEditorSelection,
    showToast,
    requestJumpToLine,
    requestFormatActiveTab,
    setSelectedCaseId,
    addTab,
    closeTab,
    selectTab,
    updateCode,
    setLanguage,
    setChecker,
    setTimeLimit,
    setMemoryLimit,
    addTestCase,
    addTestCaseWithContent,
    updateTestCase,
    deleteTestCase,
    applyCompanionProblem,
    setCompanionStatus,
    onLspStatus,
    onLspDiagnostics,
    installClangd,
    uninstallClangd,
    adjustFontSize,
    runCases,
    cancelRun,
    onCompileEvent,
    onCaseStart,
    onCaseFinish,
    onRunCompleted,
    copySubmission,
    toggleVimMode,
    saveTabToFile,
    openFileFromDisk,
    saveSettings,
    refreshDetectedToolchains,
    refreshRuntimeMeta,
    clearBuildCache,
    saveSnippetFile,
    importSnippetFile,
    onAiStatus,
    refreshAiProviders,
    refreshAiModels,
    selectAiModel,
    launchAiCliLogin,
    setAiApiKey,
    deleteAiApiKey,
    fetchProblemStatement,
    updateProblemStatement,
    sendAiAction,
    cancelAiRequest,
    clearAiSession,
    onAiChunk,
    onAiDone,
    onAiError,
    toggleProblemSidebar,
    setProblemSidebarOpen,
    setProblemFilter,
    openProblemFromDb,
    createNewProblemNote,
    promoteScratchpadToProblem,
    updateProblemMeta,
    appendToProblemNote,
    deleteProblemFromDb,
    exportProblemsToFolder,
  } = useEditorStore();

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabKey>("general");
  const [fullOutputReq, setFullOutputReq] = useState<FullOutputRequest | null>(null);
  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [vimStatus, setVimStatus] = useState<string | null>(null);
  const [splitPercent, setSplitPercent] = useState(56);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const resolvedTheme = useThemeSync(settings.theme);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    let cleanup = () => {};
    void ipc
      .subscribeEvents({
        onCompile: onCompileEvent,
        onCaseStart,
        onCaseFinish,
        onRunCompleted,
        onCompanionProblem: applyCompanionProblem,
        onCompanionStatus: setCompanionStatus,
        onLspStatus,
        onLspDiagnostics,
        onAiStatus,
        onAiChunk,
        onAiDone,
        onAiError,
      })
      .then((unlisten) => {
        cleanup = unlisten;
      });
    return () => cleanup();
  }, [
    onCompileEvent,
    onCaseStart,
    onCaseFinish,
    onRunCompleted,
    applyCompanionProblem,
    setCompanionStatus,
    onLspStatus,
    onLspDiagnostics,
    onAiStatus,
    onAiChunk,
    onAiDone,
    onAiError,
  ]);

  // Auto-refresh AI providers when returning from a CLI login terminal window.
  useEffect(() => {
    const onFocus = () => {
      if (!aiStatus.activeProviderId) {
        void refreshAiProviders();
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [aiStatus.activeProviderId, refreshAiProviders]);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );
  const activeRunState = runStates[activeTab.id] ?? EMPTY_RUN_STATE;
  const activeProfile = settings.profiles[activeTab.language];
  const selectedCaseId =
    selectedCaseIdByTab[activeTab.id] ?? activeTab.testCases[0]?.id ?? null;

  const runningTabs = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const [id, st] of Object.entries(runStates)) {
      if (st.running) map[id] = true;
    }
    return map;
  }, [runStates]);

  const openSettings = useCallback(
    (tab: SettingsTabKey = "general") => {
      void refreshRuntimeMeta();
      if (tab === "ai") {
        void refreshAiProviders();
      }
      setSettingsInitialTab(tab);
      setSettingsOpen(true);
    },
    [refreshRuntimeMeta, refreshAiProviders],
  );

  const activeDiagnostics = useMemo(
    () =>
      mergeTabDiagnostics(
        liveDiagnosticsByTab[activeTab.id] ?? [],
        activeRunState.compileOutcome?.diagnostics ?? [],
        Boolean(compileDiagnosticsStaleByTab[activeTab.id]),
      ),
    [
      activeRunState.compileOutcome?.diagnostics,
      activeTab.id,
      compileDiagnosticsStaleByTab,
      liveDiagnosticsByTab,
    ],
  );

  const shortcutActions = useMemo(
    () => ({
      onRunAll: () => void runCases(activeTab.id),
      onRunSelectedCase: () => {
        const target = selectedCaseId ?? activeTab.testCases[0]?.id;
        if (target) void runCases(activeTab.id, [target]);
      },
      onCancelRun: () => void cancelRun(activeTab.id),
      onCopySubmission: () => void copySubmission(activeTab.id),
      onFormat: requestFormatActiveTab,
      onSave: () => void saveTabToFile(activeTab.id, false),
      onNewTab: () => addTab(),
      onCloseTab: () => closeTab(activeTab.id),
      onOpenSettings: () => openSettings("general"),
      onToggleSidebar: toggleProblemSidebar,
      onToggleNotePane: () =>
        setRightPaneTab(rightPaneTab === "note" ? "testcases" : "note"),
      onToggleAiPane: () =>
        setRightPaneTab(rightPaneTab === "ai" ? "testcases" : "ai"),
      onAskAiQuick: () => {
        const hasCompileErr = Boolean(
          (activeRunState.compileOutcome && !activeRunState.compileOutcome.success) ||
            activeDiagnostics.some((d) => d.severity === "error"),
        );
        void sendAiAction(activeTab.id, {
          action: hasCompileErr ? "explain_syntax_error" : "problem_hint",
          openPanel: true,
        });
      },
      onZoomIn: () => void adjustFontSize(1),
      onZoomOut: () => void adjustFontSize(-1),
      onZoomReset: () => void adjustFontSize("reset"),
    }),
    [
      activeTab.id,
      activeTab.testCases,
      activeRunState.compileOutcome,
      activeDiagnostics,
      selectedCaseId,
      rightPaneTab,
      runCases,
      cancelRun,
      copySubmission,
      requestFormatActiveTab,
      saveTabToFile,
      addTab,
      closeTab,
      openSettings,
      toggleProblemSidebar,
      setRightPaneTab,
      sendAiAction,
      adjustFontSize,
    ],
  );
  useGlobalShortcuts(shortcutActions);

  const handleToggleTheme = useCallback(() => {
    const nextTheme = resolvedTheme === "dark" ? "light" : "dark";
    void saveSettings({ ...settings, theme: nextTheme });
  }, [resolvedTheme, saveSettings, settings]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      setSplitPercent(Math.max(30, Math.min(75, pct)));
    };
    const onUp = () => {
      draggingRef.current = false;
      document.body.style.cursor = "";
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-bg text-fg">
      <TabBar
        tabs={tabs}
        activeTabId={activeTab.id}
        runningTabs={runningTabs}
        onSelect={selectTab}
        onClose={closeTab}
        onAdd={() => addTab()}
      />

      <TopToolbar
        tab={activeTab}
        running={activeRunState.running}
        defaultTimeLimitMs={settings.defaultTimeLimitMs}
        defaultMemoryLimitMb={settings.defaultMemoryLimitMb}
        companionStatus={companionStatus}
        lspStatus={lspStatus}
        theme={settings.theme}
        vimMode={settings.vimMode}
        sidebarOpen={problemSidebarOpen}
        onToggleSidebar={toggleProblemSidebar}
        onLanguageChange={(lang) => setLanguage(activeTab.id, lang)}
        onTimeLimitChange={(ms) => setTimeLimit(activeTab.id, ms)}
        onMemoryLimitChange={(mb) => setMemoryLimit(activeTab.id, mb)}
        onRunAll={() => void runCases(activeTab.id)}
        onCancelRun={() => void cancelRun(activeTab.id)}
        onFormat={requestFormatActiveTab}
        onCopySubmission={() => void copySubmission(activeTab.id)}
        onToggleVim={() => void toggleVimMode()}
        onOpenFile={() => void openFileFromDisk()}
        onSaveFile={(withSidecar) => void saveTabToFile(activeTab.id, withSidecar)}
        onToggleTheme={handleToggleTheme}
        onOpenSettings={() => openSettings("general")}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {problemSidebarOpen && (
          <ProblemSidebar
            problems={problemSummaries}
            allTags={problemTags}
            filter={problemFilter}
            loading={problemsLoading}
            activeProblemId={activeTab.problemId ?? null}
            onFilterChange={setProblemFilter}
            onOpenProblem={(pid) => void openProblemFromDb(pid)}
            onCreateProblem={(input) => createNewProblemNote(input)}
            onDeleteProblem={(pid) => deleteProblemFromDb(pid)}
            onExportProblems={(ids) => exportProblemsToFolder(ids)}
            onClose={() => setProblemSidebarOpen(false)}
          />
        )}

        <main ref={containerRef} className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div
          style={{ width: `clamp(280px, ${splitPercent}%, calc(100% - 304px))` }}
          className="h-full min-h-0 shrink-0 overflow-hidden"
        >
          <CodeEditor
            tabId={activeTab.id}
            value={activeTab.code}
            language={activeTab.language}
            filePath={activeTab.filePath}
            resolvedTheme={resolvedTheme}
            fontSize={settings.fontSize}
            fontFamily={settings.fontFamily}
            vimMode={settings.vimMode}
            lspReady={lspStatus.state === "ready"}
            snippets={snippets}
            diagnostics={activeDiagnostics}
            jumpRequest={jumpRequest}
            formatRequest={formatRequest}
            onChange={(next) => updateCode(activeTab.id, next)}
            onCursorChange={setCursor}
            onSelectionChange={(sel) => setEditorSelection(activeTab.id, sel)}
            onVimStatusChange={setVimStatus}
            onRequestFormat={requestFormatActiveTab}
            onToast={showToast}
          />
        </div>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize editor and testcase panel"
          onPointerDown={() => {
            draggingRef.current = true;
            document.body.style.cursor = "col-resize";
          }}
          className="w-1 shrink-0 cursor-col-resize bg-border transition-colors hover:bg-border-strong"
        />

        <div className="h-full min-h-0 min-w-[300px] flex-1 overflow-hidden">
          <RightWorkbenchPanel
            activePane={rightPaneTab}
            onChangePane={setRightPaneTab}
            tab={activeTab}
            runState={activeRunState}
            diagnostics={activeDiagnostics}
            selectedCaseId={selectedCaseId}
            diffMode={diffMode}
            aiStatus={aiStatus}
            aiStreamState={aiStreamingByTab[activeTab.id]}
            statementFetching={Boolean(aiStatementFetchingByTab[activeTab.id])}
            editorSelection={editorSelectionByTab[activeTab.id] ?? null}
            autoExplainOnError={settings.ai.autoExplainOnError}
            onToggleAutoExplain={(next) =>
              void saveSettings({
                ...settings,
                ai: { ...settings.ai, autoExplainOnError: next },
              })
            }
            onSelectCase={(caseId) => setSelectedCaseId(activeTab.id, caseId)}
            onDiffModeChange={setDiffMode}
            onCheckerChange={(checker) => setChecker(activeTab.id, checker)}
            onAddCase={() => addTestCase(activeTab.id)}
            onAddCaseWithContent={(input, expected) =>
              addTestCaseWithContent(activeTab.id, input, expected)
            }
            onUpdateCase={(caseId, patch) => updateTestCase(activeTab.id, caseId, patch)}
            onDeleteCase={(caseId) => deleteTestCase(activeTab.id, caseId)}
            onRunSingleCase={(caseId) => void runCases(activeTab.id, [caseId])}
            onJumpToLine={requestJumpToLine}
            onViewFullOutput={(outputRefId, stream, caseNumber) =>
              setFullOutputReq({ outputRefId, stream, caseNumber })
            }
            onAskAi={(opts) => void sendAiAction(activeTab.id, opts)}
            onCancelAi={() => void cancelAiRequest(activeTab.id)}
            onClearAiChat={() => clearAiSession(activeTab.id)}
            onFetchStatement={() => void fetchProblemStatement(activeTab.id)}
            onUpdateStatement={(text) => updateProblemStatement(activeTab.id, text)}
            onOpenAiSettings={() => openSettings("ai")}
            onRefreshAiProviders={() => void refreshAiProviders()}
            onRefreshAiModels={(providerId) =>
              refreshAiModels(providerId).then(() => undefined)
            }
            onSelectAiModel={(providerId, modelId) => void selectAiModel(providerId, modelId)}
            onLaunchAiCliLogin={(providerId) => void launchAiCliLogin(providerId)}
            allTags={problemTags}
            onUpdateProblemMeta={(patch) => updateProblemMeta(activeTab.id, patch)}
            onPromoteScratchpad={(title) => promoteScratchpadToProblem(activeTab.id, title)}
            onSwitchLanguage={(lang) => setLanguage(activeTab.id, lang)}
            onAppendToNote={(content) => appendToProblemNote(activeTab.id, content)}
            onExportCurrentProblem={() => {
              if (activeTab.problemId) {
                void exportProblemsToFolder([activeTab.problemId]);
              }
            }}
          />
        </div>
        </main>
      </div>

      <StatusBar
        tab={activeTab}
        profile={activeProfile}
        cursor={cursor}
        vimStatus={vimStatus}
        compileOutcome={activeRunState.compileOutcome}
        lspStatus={lspStatus}
        aiStatus={aiStatus}
        onOpenLspSettings={() => openSettings("toolchains")}
        onOpenAiSettings={() => openSettings("ai")}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed right-4 bottom-9 z-50 rounded-md border px-3 py-1.5 text-xs shadow-sm ${
            toast.tone === "error"
              ? "border-wa/50 bg-elevated text-wa"
              : "border-border-strong bg-elevated text-fg"
          }`}
        >
          {toast.message}
        </div>
      )}

      <SettingsDialog
        open={settingsOpen}
        initialTab={settingsInitialTab}
        settings={settings}
        detectedToolchains={detectedToolchains}
        cacheStats={cacheStats}
        pchStatus={pchStatus}
        lspStatus={lspStatus}
        aiStatus={aiStatus}
        snippets={snippets}
        snippetRawFiles={snippetRawFiles}
        onClose={() => setSettingsOpen(false)}
        onSave={saveSettings}
        onAutoDetect={refreshDetectedToolchains}
        onClearCache={clearBuildCache}
        onInstallClangd={installClangd}
        onUninstallClangd={uninstallClangd}
        onSaveSnippetFile={saveSnippetFile}
        onImportSnippetFile={importSnippetFile}
        onRefreshAiProviders={refreshAiProviders}
        onRefreshAiModels={refreshAiModels}
        onLaunchAiCliLogin={launchAiCliLogin}
        onSetAiApiKey={setAiApiKey}
        onDeleteAiApiKey={deleteAiApiKey}
      />

      <FullOutputDialog
        request={fullOutputReq}
        onClose={() => setFullOutputReq(null)}
        onToast={showToast}
      />
    </div>
  );
}
