import { ChevronDown, ChevronRight, ExternalLink, Play, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { DiffViewer } from "@/features/testcase/DiffViewer";
import { formatBytes, formatMemoryKb } from "@/lib/tabHelpers";
import type {
  CaseRunResult,
  DiffViewMode,
  OutputStreamKind,
  TestCaseInput,
  Verdict,
} from "@/types/ipc";

interface TestCaseRowProps {
  index: number;
  testCase: TestCaseInput;
  result?: CaseRunResult;
  isRunning: boolean;
  isSelected: boolean;
  diffMode: DiffViewMode;
  onSelect: () => void;
  onUpdate: (patch: Partial<Pick<TestCaseInput, "input" | "expected">>) => void;
  onRunSingle: () => void;
  onDelete: () => void;
  onViewFullOutput: (outputRefId: string, stream: OutputStreamKind, caseNumber: number) => void;
  onAskAiFailure?: () => void;
}

function verdictMeta(verdict: Verdict | undefined, isRunning: boolean): {
  label: string;
  dotClass: string;
  textClass: string;
} {
  if (isRunning) {
    return { label: "RUN", dotClass: "bg-tle animate-pulse", textClass: "text-tle" };
  }
  switch (verdict) {
    case "AC":
      return { label: "AC", dotClass: "bg-ac", textClass: "text-ac" };
    case "WA":
      return { label: "WA", dotClass: "bg-wa", textClass: "text-wa" };
    case "TLE":
      return { label: "TLE", dotClass: "bg-tle", textClass: "text-tle" };
    case "MLE":
      return { label: "MLE", dotClass: "bg-tle", textClass: "text-tle" };
    case "RE":
      return { label: "RE", dotClass: "bg-re", textClass: "text-re" };
    case "OLE":
      return { label: "OLE", dotClass: "bg-re", textClass: "text-re" };
    case "CE":
      return { label: "CE", dotClass: "bg-wa", textClass: "text-wa" };
    case "KILLED":
      return { label: "STOP", dotClass: "bg-fg-faint", textClass: "text-fg-muted" };
    default:
      return { label: "IDLE", dotClass: "bg-border-strong", textClass: "text-fg-faint" };
  }
}

export function TestCaseRow({
  index,
  testCase,
  result,
  isRunning,
  isSelected,
  diffMode,
  onSelect,
  onUpdate,
  onRunSingle,
  onDelete,
  onViewFullOutput,
  onAskAiFailure,
}: TestCaseRowProps) {
  const [stderrOpen, setStderrOpen] = useState(true);
  const meta = verdictMeta(result?.verdict, isRunning);
  const hasStderr = Boolean(result && result.stderr.text.length > 0);
  const showDiff = Boolean(result && result.verdict === "WA" && result.diff.length > 0);
  const isFailureVerdict = Boolean(
    result &&
      ["WA", "TLE", "MLE", "RE", "OLE", "CE"].includes(result.verdict),
  );

  return (
    <section
      onClick={onSelect}
      className={`border-l-2 px-3 py-3 transition-colors ${
        isSelected ? "border-l-border-strong bg-subtle/25" : "border-l-transparent"
      }`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 leading-none">
          <span className="shrink-0 font-mono text-xs font-medium leading-none tabular-nums text-fg-muted">
            #{index + 1}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs font-medium leading-none">
            <span className={`size-1.5 shrink-0 rounded-full ${meta.dotClass}`} />
            <span className={meta.textClass}>{meta.label}</span>
          </span>
          {result && (
            <span className="shrink-0 font-mono text-[11px] leading-none tabular-nums text-fg-faint">
              {result.timeMs} ms
              {result.memoryKb !== null ? ` · ${formatMemoryKb(result.memoryKb)}` : ""}
            </span>
          )}
          {result?.message && (
            <span
              className="min-w-0 truncate text-[11px] leading-tight text-fg-muted"
              title={result.message}
            >
              {result.message}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isFailureVerdict && onAskAiFailure && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAskAiFailure();
              }}
              title={`#${index + 1} 케이스 AI 디버깅 및 반례 요청`}
              className="inline-flex h-6 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded border border-border bg-bg px-1.5 text-[11px] leading-none text-fg-muted transition-colors hover:bg-muted hover:text-fg"
            >
              <Sparkles className="size-3 shrink-0 text-tle" />
              <span>AI 디버깅</span>
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRunSingle();
            }}
            disabled={isRunning}
            title={`Run case #${index + 1}`}
            className="inline-flex h-6 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded px-1.5 text-[11px] leading-none text-fg-muted transition-colors hover:bg-muted hover:text-fg disabled:opacity-40"
          >
            <Play className="size-3 shrink-0" />
            <span>Run</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            title={`Delete case #${index + 1}`}
            aria-label={`Delete case ${index + 1}`}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-faint transition-colors hover:bg-muted hover:text-wa"
          >
            <Trash2 className="size-3 shrink-0" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 @[400px]:grid-cols-2">
        <div className="min-w-0">
          <div className="mb-1 text-[11px] font-medium leading-none text-fg-faint">Input</div>
          <textarea
            value={testCase.input}
            onFocus={onSelect}
            onChange={(e) => onUpdate({ input: e.target.value })}
            rows={4}
            spellCheck={false}
            placeholder="stdin..."
            className="cp-scroll block w-full resize-y rounded-md border border-border bg-subtle p-2 font-mono text-xs leading-relaxed text-fg placeholder:text-fg-faint focus:border-border-strong focus:outline-none"
          />
        </div>
        <div className="min-w-0">
          <div className="mb-1 text-[11px] font-medium leading-none text-fg-faint">Expected</div>
          <textarea
            value={testCase.expected}
            onFocus={onSelect}
            onChange={(e) => onUpdate({ expected: e.target.value })}
            rows={4}
            spellCheck={false}
            placeholder="expected stdout..."
            className="cp-scroll block w-full resize-y rounded-md border border-border bg-subtle p-2 font-mono text-xs leading-relaxed text-fg placeholder:text-fg-faint focus:border-border-strong focus:outline-none"
          />
        </div>
      </div>

      {result && (
        <div className="mt-2 space-y-2">
          {showDiff ? (
            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] leading-none text-fg-faint">
                <span>Diff ({diffMode === "side-by-side" ? "Split" : "Unified"})</span>
                {result.stdout.truncated && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono tabular-nums text-tle">
                      64 KB / {formatBytes(result.stdout.totalBytes)} (full judged)
                    </span>
                    {result.outputRefId && (
                      <button
                        type="button"
                        onClick={() =>
                          onViewFullOutput(result.outputRefId!, "stdout", index + 1)
                        }
                        className="inline-flex h-5 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded border border-border px-1.5 text-[11px] leading-none text-fg hover:bg-muted"
                      >
                        <ExternalLink className="size-3 shrink-0" />
                        <span>View Full</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
              <DiffViewer lines={result.diff} mode={diffMode} />
            </div>
          ) : (
            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] leading-none text-fg-faint">
                <span>Actual Output</span>
                {result.stdout.truncated && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono tabular-nums text-tle">
                      64 KB / {formatBytes(result.stdout.totalBytes)} (full judged)
                    </span>
                    {result.outputRefId && (
                      <button
                        type="button"
                        onClick={() =>
                          onViewFullOutput(result.outputRefId!, "stdout", index + 1)
                        }
                        className="inline-flex h-5 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded border border-border px-1.5 text-[11px] leading-none text-fg hover:bg-muted"
                      >
                        <ExternalLink className="size-3 shrink-0" />
                        <span>View Full</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
              <pre className="cp-scroll m-0 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-subtle p-2 font-mono text-xs text-fg">
                {result.stdout.text || "(empty)"}
              </pre>
            </div>
          )}

          {hasStderr && (
            <div className="rounded-md border border-border bg-subtle/60">
              <div className="flex items-center justify-between gap-2 px-2 py-1">
                <button
                  type="button"
                  onClick={() => setStderrOpen((v) => !v)}
                  className="inline-flex h-5 items-center gap-1 font-mono text-[11px] font-medium leading-none text-fg-muted hover:text-fg"
                >
                  {stderrOpen ? (
                    <ChevronDown className="size-3 shrink-0" />
                  ) : (
                    <ChevronRight className="size-3 shrink-0" />
                  )}
                  <span>stderr</span>
                </button>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] leading-none tabular-nums text-fg-faint">
                    {formatBytes(result.stderr.totalBytes)}
                    {result.stderr.truncated ? " (truncated)" : ""}
                  </span>
                  {result.stderr.truncated && result.outputRefId && (
                    <button
                      type="button"
                      onClick={() =>
                        onViewFullOutput(result.outputRefId!, "stderr", index + 1)
                      }
                      className="inline-flex h-5 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded border border-border px-1.5 text-[10px] leading-none text-fg hover:bg-muted"
                    >
                      <ExternalLink className="size-2.5 shrink-0" />
                      <span>Full</span>
                    </button>
                  )}
                </div>
              </div>
              {stderrOpen && (
                <pre className="cp-scroll m-0 max-h-36 overflow-auto whitespace-pre-wrap break-all border-t border-border px-2 py-1.5 font-mono text-xs text-re">
                  {result.stderr.text}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
