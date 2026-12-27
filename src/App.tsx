import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CodeEditor } from "@/features/editor/CodeEditor";
import { StatusBar } from "@/features/editor/StatusBar";
import { SettingsDialog } from "@/features/settings/SettingsDialog";
import { TabBar } from "@/features/tabs/TabBar";
import {
  FullOutputDialog,
  type FullOutputRequest,
} from "@/features/testcase/FullOutputDialog";
import { TestCasePanel } from "@/features/testcase/TestCasePanel";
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
    tabs,
    activeTabId,
    selectedCaseIdByTab,
    runStates,
    diffMode,
    toast,
    jumpRequest,
    hydrate,
    setDiffMode,
    showToast,
    requestJumpToLine,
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
    updateTestCase,
    deleteTestCase,
    applyCompanionProblem,
    setCompanionStatus,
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
  } = useEditorStore();

  const [settingsOpen, setSettingsOpen] = useState(false);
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
  ]);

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

  const openSettings = useCallback(() => {
    void refreshRuntimeMeta();
    setSettingsOpen(true);
  }, [refreshRuntimeMeta]);

  const shortcutActions = useMemo(
    () => ({
      onRunAll: () => void runCases(activeTab.id),
      onRunSelectedCase: () => {
        const target = selectedCaseId ?? activeTab.testCases[0]?.id;
        if (target) void runCases(activeTab.id, [target]);
      },
      onCancelRun: () => void cancelRun(activeTab.id),
      onCopySubmission: () => void copySubmission(activeTab.id),
      onSave: () => void saveTabToFile(activeTab.id, false),
      onNewTab: () => addTab(),
      onCloseTab: () => closeTab(activeTab.id),
      onOpenSettings: openSettings,
    }),
    [
      activeTab.id,
      activeTab.testCases,
      selectedCaseId,
      runCases,
      cancelRun,
      copySubmission,
      saveTabToFile,
      addTab,
      closeTab,
      openSettings,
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
        theme={settings.theme}
        vimMode={settings.vimMode}
        onLanguageChange={(lang) => setLanguage(activeTab.id, lang)}
        onTimeLimitChange={(ms) => setTimeLimit(activeTab.id, ms)}
        onMemoryLimitChange={(mb) => setMemoryLimit(activeTab.id, mb)}
        onRunAll={() => void runCases(activeTab.id)}
        onCancelRun={() => void cancelRun(activeTab.id)}
        onCopySubmission={() => void copySubmission(activeTab.id)}
        onToggleVim={() => void toggleVimMode()}
        onOpenFile={() => void openFileFromDisk()}
        onSaveFile={(withSidecar) => void saveTabToFile(activeTab.id, withSidecar)}
        onToggleTheme={handleToggleTheme}
        onOpenSettings={openSettings}
      />

      <main ref={containerRef} className="flex min-h-0 flex-1 overflow-hidden">
        <div
          style={{ width: `${splitPercent}%` }}
          className="h-full min-h-0 min-w-[280px] overflow-hidden"
        >
          <CodeEditor
            tabId={activeTab.id}
            value={activeTab.code}
            language={activeTab.language}
            resolvedTheme={resolvedTheme}
            fontSize={settings.fontSize}
            vimMode={settings.vimMode}
            snippets={snippets}
            diagnostics={activeRunState.compileOutcome?.diagnostics ?? []}
            jumpRequest={jumpRequest}
            onChange={(next) => updateCode(activeTab.id, next)}
            onCursorChange={setCursor}
            onVimStatusChange={setVimStatus}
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
          <TestCasePanel
            tab={activeTab}
            runState={activeRunState}
            selectedCaseId={selectedCaseId}
            diffMode={diffMode}
            onSelectCase={(caseId) => setSelectedCaseId(activeTab.id, caseId)}
            onDiffModeChange={setDiffMode}
            onCheckerChange={(checker) => setChecker(activeTab.id, checker)}
            onAddCase={() => addTestCase(activeTab.id)}
            onUpdateCase={(caseId, patch) => updateTestCase(activeTab.id, caseId, patch)}
            onDeleteCase={(caseId) => deleteTestCase(activeTab.id, caseId)}
            onRunSingleCase={(caseId) => void runCases(activeTab.id, [caseId])}
            onJumpToLine={requestJumpToLine}
            onViewFullOutput={(outputRefId, stream, caseNumber) =>
              setFullOutputReq({ outputRefId, stream, caseNumber })
            }
          />
        </div>
      </main>

      <StatusBar
        tab={activeTab}
        profile={activeProfile}
        cursor={cursor}
        vimStatus={vimStatus}
        compileOutcome={activeRunState.compileOutcome}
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
        settings={settings}
        detectedToolchains={detectedToolchains}
        cacheStats={cacheStats}
        pchStatus={pchStatus}
        snippets={snippets}
        snippetRawFiles={snippetRawFiles}
        onClose={() => setSettingsOpen(false)}
        onSave={saveSettings}
        onAutoDetect={refreshDetectedToolchains}
        onClearCache={clearBuildCache}
        onSaveSnippetFile={saveSnippetFile}
        onImportSnippetFile={importSnippetFile}
      />

      <FullOutputDialog
        request={fullOutputReq}
        onClose={() => setFullOutputReq(null)}
        onToast={showToast}
      />
    </div>
  );
}
