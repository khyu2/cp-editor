import { FileText, ListChecks, Sparkles } from "lucide-react";
import { AiTutorPanel } from "@/features/ai/AiTutorPanel";
import { ProblemNotePanel } from "@/features/notes/ProblemNotePanel";
import { TestCasePanel } from "@/features/testcase/TestCasePanel";
import type {
  RightPaneTab,
  TabAiStreamState,
  TabRunState,
} from "@/stores/useEditorStore";
import type {
  AiActionKind,
  AiDetectionSnapshot,
  AiProviderId,
  AiSelectedRange,
  CheckerMode,
  Diagnostic,
  DiffViewMode,
  Language,
  OutputStreamKind,
  ProblemStatus,
  TabSession,
  TagCount,
  TestCaseInput,
} from "@/types/ipc";

interface RightWorkbenchPanelProps {
  activePane: RightPaneTab;
  onChangePane: (pane: RightPaneTab) => void;
  tab: TabSession;
  runState: TabRunState;
  diagnostics: Diagnostic[];
  selectedCaseId: string | null;
  diffMode: DiffViewMode;
  aiStatus: AiDetectionSnapshot;
  aiStreamState?: TabAiStreamState;
  statementFetching: boolean;
  editorSelection: AiSelectedRange | null;
  autoExplainOnError: boolean;
  onToggleAutoExplain: (next: boolean) => void;
  onSelectCase: (caseId: string) => void;
  onDiffModeChange: (mode: DiffViewMode) => void;
  onCheckerChange: (checker: CheckerMode) => void;
  onAddCase: () => void;
  onAddCaseWithContent: (input: string, expected: string) => void;
  onUpdateCase: (
    caseId: string,
    patch: Partial<Pick<TestCaseInput, "input" | "expected">>,
  ) => void;
  onDeleteCase: (caseId: string) => void;
  onRunSingleCase: (caseId: string) => void;
  onJumpToLine: (line: number) => void;
  onViewFullOutput: (outputRefId: string, stream: OutputStreamKind, caseNumber: number) => void;
  onAskAi: (options: {
    action: AiActionKind;
    userMessage?: string;
    focusCaseId?: string | null;
    hintLevel?: number;
    openPanel?: boolean;
  }) => void;
  onCancelAi: () => void;
  onClearAiChat: () => void;
  onFetchStatement: () => void;
  onUpdateStatement: (text: string) => void;
  onOpenAiSettings: () => void;
  onRefreshAiProviders: () => void;
  onRefreshAiModels: (providerId: AiProviderId) => Promise<void> | void;
  onSelectAiModel: (providerId: AiProviderId, modelId: string) => void;
  onLaunchAiCliLogin: (providerId: AiProviderId) => void;
  allTags: TagCount[];
  onUpdateProblemMeta: (patch: {
    title?: string;
    status?: ProblemStatus;
    difficulty?: string | null;
    tags?: string[];
    noteMarkdown?: string;
  }) => void;
  onPromoteScratchpad: (title?: string) => Promise<void>;
  onSwitchLanguage: (lang: Language) => void;
  onAppendToNote: (content: string) => void;
  onExportCurrentProblem: () => void;
}

export function RightWorkbenchPanel({
  activePane,
  onChangePane,
  tab,
  runState,
  diagnostics,
  selectedCaseId,
  diffMode,
  aiStatus,
  aiStreamState,
  statementFetching,
  editorSelection,
  autoExplainOnError,
  onToggleAutoExplain,
  onSelectCase,
  onDiffModeChange,
  onCheckerChange,
  onAddCase,
  onAddCaseWithContent,
  onUpdateCase,
  onDeleteCase,
  onRunSingleCase,
  onJumpToLine,
  onViewFullOutput,
  onAskAi,
  onCancelAi,
  onClearAiChat,
  onFetchStatement,
  onUpdateStatement,
  onOpenAiSettings,
  onRefreshAiProviders,
  onRefreshAiModels,
  onSelectAiModel,
  onLaunchAiCliLogin,
  allTags,
  onUpdateProblemMeta,
  onPromoteScratchpad,
  onSwitchLanguage,
  onAppendToNote,
  onExportCurrentProblem,
}: RightWorkbenchPanelProps) {
  const total = tab.testCases.length;
  const passed = tab.testCases.filter(
    (tc) => runState.caseResults[tc.id]?.verdict === "AC",
  ).length;
  const completed = tab.testCases.filter((tc) => Boolean(runState.caseResults[tc.id])).length;
  const compileFailed = Boolean(runState.compileOutcome && !runState.compileOutcome.success);
  const aiStreaming = Boolean(aiStreamState?.active);
  const aiMsgCount = tab.aiSession?.messages.length ?? 0;
  const hasNote = Boolean(tab.noteMarkdown && tab.noteMarkdown.trim().length > 0);

  return (
    <aside className="flex h-full min-h-0 flex-col bg-bg">
      <div className="flex h-9 shrink-0 items-stretch border-b border-border bg-subtle px-2">
        <button
          type="button"
          onClick={() => onChangePane("testcases")}
          className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 text-xs font-medium leading-none transition-colors ${
            activePane === "testcases"
              ? "border-fg text-fg"
              : "border-transparent text-fg-muted hover:text-fg"
          }`}
        >
          <ListChecks className="size-3.5 shrink-0" />
          <span>Testcases</span>
          <span
            className={`font-mono text-[10px] tabular-nums ${
              compileFailed ? "text-wa" : "text-fg-faint"
            }`}
          >
            {compileFailed ? "CE" : completed > 0 ? `${passed}/${total}` : `${total}`}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onChangePane("note")}
          className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 text-xs font-medium leading-none transition-colors ${
            activePane === "note"
              ? "border-fg text-fg"
              : "border-transparent text-fg-muted hover:text-fg"
          }`}
        >
          <FileText className="size-3.5 shrink-0" />
          <span>Note</span>
          {hasNote && <span className="size-1.5 rounded-full bg-ac" />}
        </button>

        <button
          type="button"
          onClick={() => onChangePane("ai")}
          className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 text-xs font-medium leading-none transition-colors ${
            activePane === "ai"
              ? "border-fg text-fg"
              : "border-transparent text-fg-muted hover:text-fg"
          }`}
        >
          <Sparkles className="size-3.5 shrink-0" />
          <span>AI Tutor</span>
          {aiStreaming ? (
            <span className="size-1.5 animate-pulse rounded-full bg-tle" />
          ) : (
            <span
              className={`size-1.5 rounded-full ${
                aiStatus.activeProviderId ? "bg-ac" : "bg-fg-faint"
              }`}
            />
          )}
          {aiMsgCount > 0 && (
            <span className="font-mono text-[10px] tabular-nums text-fg-faint">
              {Math.ceil(aiMsgCount / 2)}
            </span>
          )}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {activePane === "testcases" ? (
          <TestCasePanel
            tab={tab}
            runState={runState}
            selectedCaseId={selectedCaseId}
            diffMode={diffMode}
            onSelectCase={onSelectCase}
            onDiffModeChange={onDiffModeChange}
            onCheckerChange={onCheckerChange}
            onAddCase={onAddCase}
            onUpdateCase={onUpdateCase}
            onDeleteCase={onDeleteCase}
            onRunSingleCase={onRunSingleCase}
            onJumpToLine={onJumpToLine}
            onViewFullOutput={onViewFullOutput}
            onAskAiCompileError={() =>
              onAskAi({ action: "explain_syntax_error", openPanel: true })
            }
            onAskAiCaseFailure={(caseId) =>
              onAskAi({ action: "debug_failure", focusCaseId: caseId, openPanel: true })
            }
          />
        ) : activePane === "note" ? (
          <ProblemNotePanel
            tab={tab}
            allTags={allTags}
            aiStreaming={aiStreaming}
            onUpdateMeta={onUpdateProblemMeta}
            onPromoteScratchpad={onPromoteScratchpad}
            onSwitchLanguage={onSwitchLanguage}
            onSummarizeWithAi={() =>
              onAskAi({ action: "summarize_note", openPanel: false })
            }
            onExportCurrent={onExportCurrentProblem}
            onJumpToLine={onJumpToLine}
          />
        ) : (
          <AiTutorPanel
            tab={tab}
            runState={runState}
            diagnostics={diagnostics}
            aiStatus={aiStatus}
            streamState={aiStreamState}
            statementFetching={statementFetching}
            selection={editorSelection}
            autoExplainOnError={autoExplainOnError}
            onToggleAutoExplain={onToggleAutoExplain}
            onSendAction={(opts) => onAskAi({ ...opts, openPanel: false })}
            onCancel={onCancelAi}
            onClearChat={onClearAiChat}
            onFetchStatement={onFetchStatement}
            onUpdateStatement={onUpdateStatement}
            onJumpToLine={onJumpToLine}
            onAddTestCase={onAddCaseWithContent}
            onAppendToNote={onAppendToNote}
            onOpenAiSettings={onOpenAiSettings}
            onRefreshProviders={onRefreshAiProviders}
            onRefreshModels={onRefreshAiModels}
            onSelectModel={onSelectAiModel}
            onLaunchCliLogin={onLaunchAiCliLogin}
          />
        )}
      </div>
    </aside>
  );
}
