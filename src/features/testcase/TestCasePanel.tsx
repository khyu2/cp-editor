import { AlertCircle, Columns2, Plus, Rows2, Sparkles } from "lucide-react";
import { TestCaseRow } from "@/features/testcase/TestCaseRow";
import type { TabRunState } from "@/stores/useEditorStore";
import type {
  CheckerMode,
  DiffViewMode,
  OutputStreamKind,
  TabSession,
  TestCaseInput,
} from "@/types/ipc";

interface TestCasePanelProps {
  tab: TabSession;
  runState: TabRunState;
  selectedCaseId: string | null;
  diffMode: DiffViewMode;
  onSelectCase: (caseId: string) => void;
  onDiffModeChange: (mode: DiffViewMode) => void;
  onCheckerChange: (checker: CheckerMode) => void;
  onAddCase: () => void;
  onUpdateCase: (
    caseId: string,
    patch: Partial<Pick<TestCaseInput, "input" | "expected">>,
  ) => void;
  onDeleteCase: (caseId: string) => void;
  onRunSingleCase: (caseId: string) => void;
  onJumpToLine: (line: number) => void;
  onViewFullOutput: (outputRefId: string, stream: OutputStreamKind, caseNumber: number) => void;
  onAskAiCompileError?: () => void;
  onAskAiCaseFailure?: (caseId: string) => void;
}

function checkerKey(mode: CheckerMode): string {
  if (mode.type === "tokenIgnoreWhitespace") return "token";
  if (mode.type === "exact") return "exact";
  if (mode.epsilon <= 1e-8) return "float-1e-9";
  return "float-1e-6";
}

function checkerFromKey(key: string): CheckerMode {
  switch (key) {
    case "exact":
      return { type: "exact" };
    case "float-1e-6":
      return { type: "floatingPoint", epsilon: 1e-6 };
    case "float-1e-9":
      return { type: "floatingPoint", epsilon: 1e-9 };
    default:
      return { type: "tokenIgnoreWhitespace" };
  }
}

export function TestCasePanel({
  tab,
  runState,
  selectedCaseId,
  diffMode,
  onSelectCase,
  onDiffModeChange,
  onCheckerChange,
  onAddCase,
  onUpdateCase,
  onDeleteCase,
  onRunSingleCase,
  onJumpToLine,
  onViewFullOutput,
  onAskAiCompileError,
  onAskAiCaseFailure,
}: TestCasePanelProps) {
  const total = tab.testCases.length;
  const passed = tab.testCases.filter(
    (tc) => runState.caseResults[tc.id]?.verdict === "AC",
  ).length;
  const completed = tab.testCases.filter((tc) => Boolean(runState.caseResults[tc.id])).length;

  const compileFailed = Boolean(
    runState.compileOutcome && !runState.compileOutcome.success,
  );

  return (
    <aside className="@container flex h-full min-h-0 flex-col bg-bg">
      <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-border bg-subtle px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2 text-xs leading-none">
          <span className="shrink-0 font-medium text-fg">Testcases</span>
          <span className="shrink-0 font-mono text-[11px] leading-none tabular-nums text-fg-muted">
            {completed > 0 ? `${passed}/${total} AC` : `${total} cases`}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <select
            aria-label="Checker mode"
            value={checkerKey(tab.checker)}
            onChange={(e) => onCheckerChange(checkerFromKey(e.target.value))}
            className="h-6 max-w-[144px] rounded border border-border bg-bg px-1.5 py-0 text-[11px] leading-normal text-fg-muted focus:border-border-strong focus:outline-none"
          >
            <option value="token">Token (Ignore WS)</option>
            <option value="float-1e-6">Float (1e-6)</option>
            <option value="float-1e-9">Float (1e-9)</option>
            <option value="exact">Exact</option>
          </select>

          <button
            type="button"
            onClick={() =>
              onDiffModeChange(diffMode === "side-by-side" ? "unified" : "side-by-side")
            }
            title={
              diffMode === "side-by-side"
                ? "Switch to Unified Diff"
                : "Switch to Side-by-Side Diff"
            }
            className="inline-flex h-6 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded border border-border bg-bg px-1.5 text-[11px] leading-none text-fg-muted transition-colors hover:text-fg"
          >
            {diffMode === "side-by-side" ? (
              <>
                <Columns2 className="size-3 shrink-0" />
                <span className="hidden @[380px]:inline">Split</span>
              </>
            ) : (
              <>
                <Rows2 className="size-3 shrink-0" />
                <span className="hidden @[380px]:inline">Unified</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onAddCase}
            className="inline-flex h-6 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded border border-border bg-bg px-2 text-[11px] font-medium leading-none text-fg transition-colors hover:bg-muted"
          >
            <Plus className="size-3 shrink-0" />
            <span>Add</span>
          </button>
        </div>
      </div>

      {compileFailed && runState.compileOutcome && (
        <div className="shrink-0 border-b border-wa/40 bg-wa/10 px-3 py-2">
          <div className="mb-1 flex items-center justify-between gap-2 text-xs font-medium leading-none text-wa">
            <div className="flex items-center gap-1.5">
              <AlertCircle className="size-3.5 shrink-0" />
              <span>Compilation Error</span>
            </div>
            {onAskAiCompileError && (
              <button
                type="button"
                onClick={onAskAiCompileError}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-wa/50 bg-bg px-2 text-[11px] font-medium text-fg transition-colors hover:bg-muted"
              >
                <Sparkles className="size-3 shrink-0 text-wa" />
                <span>AI 오류 설명</span>
              </button>
            )}
          </div>
          {runState.compileOutcome.diagnostics.length > 0 && (
            <div className="mb-1.5 flex flex-wrap gap-1.5">
              {runState.compileOutcome.diagnostics.slice(0, 6).map((d, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onJumpToLine(d.line)}
                  className="inline-flex items-center rounded border border-wa/40 bg-bg/70 px-1.5 py-1 font-mono text-[11px] leading-none tabular-nums text-wa hover:bg-bg"
                >
                  L{d.line}
                  {d.column ? `:${d.column}` : ""} · {d.message.slice(0, 48)}
                </button>
              ))}
            </div>
          )}
          <pre className="cp-scroll m-0 max-h-36 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-fg">
            {runState.compileOutcome.stderr}
          </pre>
        </div>
      )}

      <div className="cp-scroll min-h-0 flex-1 divide-y divide-border overflow-y-auto">
        {tab.testCases.map((tc, idx) => (
          <TestCaseRow
            key={tc.id}
            index={idx}
            testCase={tc}
            result={runState.caseResults[tc.id]}
            isRunning={Boolean(runState.runningCaseIds[tc.id])}
            isSelected={selectedCaseId === tc.id}
            diffMode={diffMode}
            onSelect={() => onSelectCase(tc.id)}
            onUpdate={(patch) => onUpdateCase(tc.id, patch)}
            onRunSingle={() => onRunSingleCase(tc.id)}
            onDelete={() => onDeleteCase(tc.id)}
            onViewFullOutput={onViewFullOutput}
            onAskAiFailure={
              onAskAiCaseFailure ? () => onAskAiCaseFailure(tc.id) : undefined
            }
          />
        ))}
      </div>
    </aside>
  );
}
