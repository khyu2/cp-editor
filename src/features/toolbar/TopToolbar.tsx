import {
  AlignLeft,
  Copy,
  FolderOpen,
  Moon,
  PanelLeft,
  Play,
  Save,
  Settings,
  Square,
  Sun,
} from "lucide-react";
import { formatShortcut } from "@/lib/platform";
import type {
  CompanionStatus,
  Language,
  LspStatusInfo,
  TabSession,
  ThemeMode,
} from "@/types/ipc";

interface TopToolbarProps {
  tab: TabSession;
  running: boolean;
  defaultTimeLimitMs: number;
  defaultMemoryLimitMb: number;
  companionStatus: CompanionStatus;
  lspStatus: LspStatusInfo;
  theme: ThemeMode;
  vimMode: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onLanguageChange: (language: Language) => void;
  onTimeLimitChange: (ms: number) => void;
  onMemoryLimitChange: (mb: number) => void;
  onRunAll: () => void;
  onCancelRun: () => void;
  onFormat: () => void;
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
  lspStatus,
  theme,
  vimMode,
  sidebarOpen,
  onToggleSidebar,
  onLanguageChange,
  onTimeLimitChange,
  onMemoryLimitChange,
  onRunAll,
  onCancelRun,
  onFormat,
  onCopySubmission,
  onToggleVim,
  onOpenFile,
  onSaveFile,
  onToggleTheme,
  onOpenSettings,
}: TopToolbarProps) {
  const timeLimitMs = tab.problem?.timeLimitMs ?? defaultTimeLimitMs;
  const memoryLimitMb = tab.problem?.memoryLimitMb ?? defaultMemoryLimitMb;
  const saveKey = formatShortcut("⌘S", "Ctrl+S");
  const copyKey = formatShortcut("⌘⇧C", "Ctrl+Shift+C");
  const formatKey = formatShortcut("⌥⇧F", "Shift+Alt+F");
  const settingsKey = formatShortcut("⌘,", "Ctrl+,");
  const sidebarKey = formatShortcut("⌘B", "Ctrl+B");
  const canFormat = tab.language === "cpp" && lspStatus.state === "ready";

  const langOptionLabel = (lang: Language, base: string) => {
    const verdict = tab.solutionVerdicts?.[lang];
    if (verdict === "AC") return `${base} ✓`;
    const hasSaved = Boolean(tab.codeByLanguage?.[lang]?.trim().length);
    return hasSaved && lang !== tab.language ? `${base} •` : base;
  };

  return (
    <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-bg px-3">
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-pressed={sidebarOpen}
          title={`문제 노트 사이드바 (${sidebarKey})`}
          aria-label="문제 노트 사이드바"
          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
            sidebarOpen
              ? "border-border-strong bg-muted text-fg"
              : "border-transparent text-fg-muted hover:bg-muted hover:text-fg"
          }`}
        >
          <PanelLeft className="size-3.5 shrink-0" />
        </button>

        <select
          aria-label="Language"
          value={tab.language}
          onChange={(e) => onLanguageChange(e.target.value as Language)}
          className="h-7 shrink-0 rounded-md border border-border bg-subtle px-2 py-0 text-xs font-medium leading-normal text-fg focus:border-border-strong focus:outline-none"
        >
          <option value="cpp">{langOptionLabel("cpp", "C++")}</option>
          <option value="python">{langOptionLabel("python", "Python")}</option>
          <option value="java">{langOptionLabel("java", "Java")}</option>
        </select>

        <label className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-subtle px-2 text-xs leading-none text-fg-muted">
          <span className="leading-none">TL</span>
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
            className="cp-num w-11 bg-transparent text-right font-mono text-xs leading-none tabular-nums text-fg focus:outline-none"
          />
          <span className="font-mono text-[11px] leading-none text-fg-faint">ms</span>
        </label>

        <label className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-subtle px-2 text-xs leading-none text-fg-muted">
          <span className="leading-none">ML</span>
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
            className="cp-num w-10 bg-transparent text-right font-mono text-xs leading-none tabular-nums text-fg focus:outline-none"
          />
          <span className="font-mono text-[11px] leading-none text-fg-faint">MB</span>
        </label>

        <div className="mx-0.5 h-4 w-px shrink-0 bg-border" />

        <button
          type="button"
          onClick={onOpenFile}
          className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs leading-none text-fg-muted transition-colors hover:bg-muted hover:text-fg"
          title="Open source file"
        >
          <FolderOpen className="size-3.5 shrink-0" />
          <span className="hidden lg:inline">Open</span>
        </button>

        <button
          type="button"
          onClick={() => onSaveFile(false)}
          className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs leading-none text-fg-muted transition-colors hover:bg-muted hover:text-fg"
          title={`Save source file (${saveKey})`}
        >
          <Save className="size-3.5 shrink-0" />
          <span className="hidden lg:inline">Save</span>
        </button>

        <button
          type="button"
          onClick={() => onSaveFile(true)}
          className="inline-flex h-7 shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-border px-2 text-xs leading-none text-fg-muted transition-colors hover:bg-muted hover:text-fg"
          title="Save source + .cp.json testcases sidecar"
        >
          <span>+ .cp.json</span>
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {tab.language === "cpp" && (
          <button
            type="button"
            onClick={onFormat}
            disabled={!canFormat}
            className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border px-2 text-xs leading-none text-fg-muted transition-colors hover:bg-muted hover:text-fg disabled:opacity-45"
            title={
              canFormat
                ? `Format C++ code (${formatKey})`
                : `Format requires clangd (${lspStatus.detail})`
            }
          >
            <AlignLeft className="size-3.5 shrink-0" />
            <span className="hidden xl:inline">Format</span>
          </button>
        )}

        <button
          type="button"
          onClick={onCopySubmission}
          className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border px-2.5 text-xs leading-none text-fg-muted transition-colors hover:bg-muted hover:text-fg"
          title={`Copy cleaned code for submission (${copyKey})`}
        >
          <Copy className="size-3.5 shrink-0" />
          <span className="hidden lg:inline">Copy</span>
        </button>

        <button
          type="button"
          onClick={onToggleVim}
          aria-pressed={vimMode}
          title="Toggle Vim keybindings"
          className={`inline-flex h-7 shrink-0 items-center justify-center whitespace-nowrap rounded-md border px-2 font-mono text-[11px] leading-none transition-colors ${
            vimMode
              ? "border-border-strong bg-muted font-medium text-fg"
              : "border-border bg-transparent text-fg-faint hover:text-fg"
          }`}
        >
          VIM
        </button>

        <div
          className="hidden h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-border px-2 font-mono text-[11px] leading-none tabular-nums text-fg-muted md:inline-flex"
          title={
            companionStatus.running
              ? `Competitive Companion listening on 127.0.0.1:${companionStatus.port}`
              : companionStatus.error ?? "Competitive Companion inactive"
          }
        >
          <span
            className={`size-1.5 shrink-0 rounded-full ${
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
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-muted hover:text-fg"
        >
          {theme === "light" ? (
            <Moon className="size-3.5 shrink-0" />
          ) : (
            <Sun className="size-3.5 shrink-0" />
          )}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title={`Settings (${settingsKey})`}
          aria-label="Settings"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-muted hover:text-fg"
        >
          <Settings className="size-3.5 shrink-0" />
        </button>

        {running ? (
          <button
            type="button"
            onClick={onCancelRun}
            className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-wa/50 bg-wa/15 px-3 text-xs font-medium leading-none text-wa transition-colors hover:bg-wa/25"
          >
            <Square className="size-3 shrink-0 fill-current" />
            <span>Stop</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onRunAll}
            className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-accent px-3 text-xs font-medium leading-none text-accent-fg transition-opacity hover:opacity-90"
          >
            <Play className="size-3 shrink-0 fill-current" />
            <span>Run All</span>
          </button>
        )}
      </div>
    </header>
  );
}
