import { ChevronDown, ChevronRight, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { DiffViewer } from "@/features/testcase/DiffViewer";
import { formatBytes } from "@/lib/tabHelpers";
import type { CaseRunResult, DiffViewMode, TestCaseInput, Verdict } from "@/types/ipc";

interface TestCaseRowProps {
  index: number;
  testCase: TestCaseInput;
  result?: CaseRunResult;
  isRunning: boolean;
  diffMode: DiffViewMode;
  onUpdate: (patch: Partial<Pick<TestCaseInput, "input" | "expected">>) => void;
  onRunSingle: () => void;
  onDelete: () => void;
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
  diffMode,
  onUpdate,
  onRunSingle,
  onDelete,
}: TestCaseRowProps) {
  const [stderrOpen, setStderrOpen] = useState(true);
  const meta = verdictMeta(result?.verdict, isRunning);
  const hasStderr = Boolean(result && result.stderr.text.length > 0);
  const showDiff = Boolean(result && result.verdict === "WA" && result.diff.length > 0);

  return (
    <section className="px-3 py-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="font-mono text-xs font-medium tabular-nums text-fg-muted">
            #{index + 1}
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono text-xs font-medium">
            <span className={`size-1.5 rounded-full ${meta.dotClass}`} />
            <span className={meta.textClass}>{meta.label}</span>
          </span>
          {result && (
            <span className="font-mono text-[11px] tabular-nums text-fg-faint">
              {result.timeMs} ms
            </span>
          )}
          {result?.message && (
            <span className="truncate text-[11px] text-fg-muted">
              {result.message}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRunSingle}
            disabled={isRunning}
            title={`Run case #${index + 1}`}
            className="flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-fg-muted transition-colors hover:bg-muted hover:text-fg disabled:opacity-40"
          >
            <Play className="size-3" />
            <span>Run</span>
          </button>
          <button
            type="button"
            onClick={onDelete}
            title={`Delete case #${index + 1}`}
            aria-label={`Delete case ${index + 1}`}
            className="flex h-6 w-6 items-center justify-center rounded text-fg-faint transition-colors hover:bg-muted hover:text-wa"
          >
            <Trash2 className="size-3" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <div className="mb-1 text-[11px] font-medium text-fg-faint">Input</div>
          <textarea
            value={testCase.input}
            onChange={(e) => onUpdate({ input: e.target.value })}
            rows={4}
            spellCheck={false}
            placeholder="stdin..."
            className="cp-scroll w-full resize-y rounded-md border border-border bg-subtle p-2 font-mono text-xs text-fg placeholder:text-fg-faint focus:border-border-strong focus:outline-none"
          />
        </div>
        <div>
          <div className="mb-1 text-[11px] font-medium text-fg-faint">Expected</div>
          <textarea
            value={testCase.expected}
            onChange={(e) => onUpdate({ expected: e.target.value })}
            rows={4}
            spellCheck={false}
            placeholder="expected stdout..."
            className="cp-scroll w-full resize-y rounded-md border border-border bg-subtle p-2 font-mono text-xs text-fg placeholder:text-fg-faint focus:border-border-strong focus:outline-none"
          />
        </div>
      </div>

      {result && (
        <div className="mt-2 space-y-2">
          {showDiff ? (
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-fg-faint">
                <span>Diff ({diffMode === "side-by-side" ? "Split" : "Unified"})</span>
                {result.stdout.truncated && (
                  <span className="font-mono tabular-nums text-tle">
                    Preview truncated (64 KB / {formatBytes(result.stdout.totalBytes)} — judged on full output)
                  </span>
                )}
              </div>
              <DiffViewer lines={result.diff} mode={diffMode} />
            </div>
          ) : (
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-fg-faint">
                <span>Actual Output</span>
                {result.stdout.truncated && (
                  <span className="font-mono tabular-nums text-tle">
                    Preview truncated (64 KB / {formatBytes(result.stdout.totalBytes)} — judged on full output)
                  </span>
                )}
              </div>
              <pre className="cp-scroll m-0 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-subtle p-2 font-mono text-xs text-fg">
                {result.stdout.text || "(empty)"}
              </pre>
            </div>
          )}

          {hasStderr && (
            <div className="rounded-md border border-border bg-subtle/60">
              <button
                type="button"
                onClick={() => setStderrOpen((v) => !v)}
                className="flex w-full items-center justify-between px-2 py-1 text-[11px] font-medium text-fg-muted hover:text-fg"
              >
                <span className="inline-flex items-center gap-1 font-mono">
                  {stderrOpen ? (
                    <ChevronDown className="size-3" />
                  ) : (
                    <ChevronRight className="size-3" />
                  )}
                  stderr
                </span>
                <span className="font-mono text-[10px] tabular-nums text-fg-faint">
                  {formatBytes(result.stderr.totalBytes)}
                  {result.stderr.truncated ? " (truncated)" : ""}
                </span>
              </button>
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
