import {
  Copy,
  FolderOpen,
  Moon,
  Play,
  Save,
  Settings,
  Square,
  Sun,
} from "lucide-react";
import type { CompanionStatus, Language, TabSession, ThemeMode } from "@/types/ipc";

interface TopToolbarProps {
  tab: TabSession;
  running: boolean;
  defaultTimeLimitMs: number;
  defaultMemoryLimitMb: number;
  companionStatus: CompanionStatus;
  theme: ThemeMode;
  vimMode: boolean;
  onLanguageChange: (language: Language) => void;
  onTimeLimitChange: (ms: number) => void;
  onMemoryLimitChange: (mb: number) => void;
  onRunAll: () => void;
  onCancelRun: () => void;
  onCopySubmission: () => void;
  onToggleVim: () => void;
  onOpenFile: () => void;
  onSaveFile: (withSidecar: boolean) => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
}

export function TopToolbar({
  tab,
  running,
  defaultTimeLimitMs,
  defaultMemoryLimitMb,
  companionStatus,
  theme,
  vimMode,
  onLanguageChange,
  onTimeLimitChange,
  onMemoryLimitChange,
  onRunAll,
  onCancelRun,
  onCopySubmission,
  onToggleVim,
  onOpenFile,
  onSaveFile,
  onToggleTheme,
  onOpenSettings,
}: TopToolbarProps) {
  const timeLimitMs = tab.problem?.timeLimitMs ?? defaultTimeLimitMs;
  const memoryLimitMb = tab.problem?.memoryLimitMb ?? defaultMemoryLimitMb;

  return (
    <header className="flex h-11 shrink-0 items-center justify-between border-b border-border bg-bg px-3">
      <div className="flex min-w-0 items-center gap-2">
        <select
          aria-label="Language"
          value={tab.language}
          onChange={(e) => onLanguageChange(e.target.value as Language)}
          className="h-7 rounded-md border border-border bg-subtle px-2 text-xs font-medium text-fg focus:border-border-strong focus:outline-none"
        >
          <option value="cpp">C++</option>
          <option value="python">Python</option>
          <option value="java">Java</option>
        </select>

        <label className="flex h-7 items-center gap-1 rounded-md border border-border bg-subtle px-2 text-xs text-fg-muted">
          <span>TL</span>
          <input
            type="number"
            min={100}
            max={60000}
            step={100}
            value={timeLimitMs}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) onTimeLimitChange(v);
            }}
            className="w-12 bg-transparent text-right font-mono text-xs tabular-nums text-fg focus:outline-none"
          />
          <span className="font-mono text-[11px] text-fg-faint">ms</span>
        </label>

        <label className="flex h-7 items-center gap-1 rounded-md border border-border bg-subtle px-2 text-xs text-fg-muted">
          <span>ML</span>
          <input
            type="number"
            min={16}
            max={8192}
            step={64}
            value={memoryLimitMb}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) onMemoryLimitChange(v);
            }}
            className="w-11 bg-transparent text-right font-mono text-xs tabular-nums text-fg focus:outline-none"
          />
          <span className="font-mono text-[11px] text-fg-faint">MB</span>
        </label>

        <div className="mx-0.5 h-4 w-px bg-border" />

        <button
          type="button"
          onClick={onOpenFile}
          className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-fg-muted transition-colors hover:bg-muted hover:text-fg"
          title="Open source file"
        >
          <FolderOpen className="size-3.5" />
          <span>Open</span>
        </button>

        <button
          type="button"
          onClick={() => onSaveFile(false)}
          className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-fg-muted transition-colors hover:bg-muted hover:text-fg"
          title="Save source file (⌘S)"
        >
          <Save className="size-3.5" />
          <span>Save</span>
        </button>

        <button
          type="button"
          onClick={() => onSaveFile(true)}
          className="flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs text-fg-muted transition-colors hover:bg-muted hover:text-fg"
          title="Save source + .cp.json testcases sidecar"
        >
          <span>+ .cp.json</span>
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onCopySubmission}
          className="flex h-7 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs text-fg-muted transition-colors hover:bg-muted hover:text-fg"
          title="Copy cleaned code for submission (⌘⇧C)"
        >
          <Copy className="size-3.5" />
          <span>Copy</span>
        </button>

        <button
          type="button"
          onClick={onToggleVim}
          aria-pressed={vimMode}
          title="Toggle Vim keybindings"
          className={`flex h-7 items-center rounded-md border px-2 font-mono text-[11px] transition-colors ${
            vimMode
              ? "border-border-strong bg-muted font-medium text-fg"
              : "border-border bg-transparent text-fg-faint hover:text-fg"
          }`}
        >
          VIM
        </button>

        <div
          className="flex h-7 items-center gap-1.5 rounded-md border border-border px-2 font-mono text-[11px] tabular-nums text-fg-muted"
          title={
            companionStatus.running
              ? `Competitive Companion listening on 127.0.0.1:${companionStatus.port}`
              : companionStatus.error ?? "Competitive Companion inactive"
          }
        >
          <span
            className={`size-1.5 rounded-full ${
              companionStatus.running ? "bg-ac" : "bg-wa"
            }`}
          />
          <span>CC :{companionStatus.port}</span>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          title="Toggle color theme"
          aria-label="Toggle color theme"
          className="flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-muted hover:text-fg"
        >
          {theme === "light" ? (
            <Moon className="size-3.5" />
          ) : (
            <Sun className="size-3.5" />
          )}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="Settings (⌘,)"
          aria-label="Settings"
          className="flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-muted hover:text-fg"
        >
          <Settings className="size-3.5" />
        </button>

        {running ? (
          <button
            type="button"
            onClick={onCancelRun}
            className="flex h-7 items-center gap-1.5 rounded-md border border-wa/50 bg-wa/15 px-3 text-xs font-medium text-wa transition-colors hover:bg-wa/25"
          >
            <Square className="size-3 fill-current" />
            <span>Stop</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onRunAll}
            className="flex h-7 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-accent-fg transition-opacity hover:opacity-90"
          >
            <Play className="size-3 fill-current" />
            <span>Run All</span>
          </button>
        )}
      </div>
    </header>
  );
}
