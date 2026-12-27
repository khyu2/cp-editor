import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CodeEditor } from "@/features/editor/CodeEditor";
import { StatusBar } from "@/features/editor/StatusBar";
import { SettingsDialog } from "@/features/settings/SettingsDialog";
import { TabBar } from "@/features/tabs/TabBar";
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
    tabs,
    activeTabId,
    runStates,
    diffMode,
    toast,
    jumpRequest,
    hydrate,
    setDiffMode,
    requestJumpToLine,
    addTab,
    closeTab,
    selectTab,
    updateCode,
    setLanguage,
    setChecker,
    setTimeLimit,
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
    saveTabToFile,
    openFileFromDisk,
    saveSettings,
    refreshDetectedToolchains,
  } = useEditorStore();

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cursor, setCursor] = useState({ line: 1, col: 1 });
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

  const runningTabs = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const [id, st] of Object.entries(runStates)) {
      if (st.running) map[id] = true;
    }
    return map;
  }, [runStates]);

  const shortcutActions = useMemo(
    () => ({
      onRunAll: () => void runCases(activeTab.id),
      onCancelRun: () => void cancelRun(activeTab.id),
      onSave: () => void saveTabToFile(activeTab.id, false),
      onNewTab: () => addTab(),
      onCloseTab: () => closeTab(activeTab.id),
    }),
    [activeTab.id, runCases, cancelRun, saveTabToFile, addTab, closeTab],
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
        companionStatus={companionStatus}
        theme={settings.theme}
        onLanguageChange={(lang) => setLanguage(activeTab.id, lang)}
        onTimeLimitChange={(ms) => setTimeLimit(activeTab.id, ms)}
        onRunAll={() => void runCases(activeTab.id)}
        onCancelRun={() => void cancelRun(activeTab.id)}
        onOpenFile={() => void openFileFromDisk()}
        onSaveFile={(withSidecar) => void saveTabToFile(activeTab.id, withSidecar)}
        onToggleTheme={handleToggleTheme}
        onOpenSettings={() => setSettingsOpen(true)}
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
            diagnostics={activeRunState.compileOutcome?.diagnostics ?? []}
            jumpRequest={jumpRequest}
            onChange={(next) => updateCode(activeTab.id, next)}
            onCursorChange={setCursor}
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
            diffMode={diffMode}
            onDiffModeChange={setDiffMode}
            onCheckerChange={(checker) => setChecker(activeTab.id, checker)}
            onAddCase={() => addTestCase(activeTab.id)}
            onUpdateCase={(caseId, patch) => updateTestCase(activeTab.id, caseId, patch)}
            onDeleteCase={(caseId) => deleteTestCase(activeTab.id, caseId)}
            onRunSingleCase={(caseId) => void runCases(activeTab.id, [caseId])}
            onJumpToLine={requestJumpToLine}
          />
        </div>
      </main>

      <StatusBar
        tab={activeTab}
        profile={activeProfile}
        cursor={cursor}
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
        onClose={() => setSettingsOpen(false)}
        onSave={saveSettings}
        onAutoDetect={refreshDetectedToolchains}
      />
    </div>
  );
}
