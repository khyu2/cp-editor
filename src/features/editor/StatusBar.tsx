import { formatShortcut } from "@/lib/platform";
import type {
  CompileOutcome,
  LanguageProfile,
  LspStatusInfo,
  TabSession,
} from "@/types/ipc";

interface StatusBarProps {
  tab: TabSession;
  profile: LanguageProfile;
  cursor: { line: number; col: number };
  vimStatus: string | null;
  compileOutcome: CompileOutcome | null;
  lspStatus: LspStatusInfo;
  onOpenLspSettings: () => void;
}

function renderLspLabel(lspStatus: LspStatusInfo): { dotClass: string; text: string } {
  switch (lspStatus.state) {
    case "ready":
      return { dotClass: "bg-ac", text: "clangd" };
    case "downloading":
      return {
        dotClass: "bg-tle animate-pulse",
        text: `clangd ${lspStatus.progressPercent ?? 0}%`,
      };
    case "starting":
      return { dotClass: "bg-tle animate-pulse", text: "clangd..." };
    case "fallback":
      return { dotClass: "bg-tle", text: "g++ lint" };
    case "disabled":
      return { dotClass: "bg-fg-faint", text: "LSP off" };
    default:
      return { dotClass: "bg-fg-faint", text: "LSP" };
  }
}

export function StatusBar({
  tab,
  profile,
  cursor,
  vimStatus,
  compileOutcome,
  lspStatus,
  onOpenLspSettings,
}: StatusBarProps) {
  const lspBadge = renderLspLabel(lspStatus);
  const shortcutHint = formatShortcut(
    "⌘↵ Run · ⌘⇧↵ Case · ⌥⇧F Format · ⌘⇧C Copy · ⌘. Stop",
    "Ctrl+↵ Run · Ctrl+Shift+↵ Case · Shift+Alt+F Format · Ctrl+Shift+C Copy · Ctrl+. Stop",
  );

  return (
    <footer className="flex h-6 shrink-0 items-center justify-between gap-3 border-t border-border bg-subtle px-3 font-mono text-[11px] leading-none text-fg-muted">
      <div className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
        {vimStatus && (
          <>
            <span className="shrink-0 font-semibold leading-none text-fg">{vimStatus}</span>
            <span className="shrink-0 text-fg-faint">|</span>
          </>
        )}
        <span
          className="min-w-0 max-w-[240px] truncate leading-tight"
          title={tab.filePath ?? "Unsaved Scratchpad"}
        >
          {tab.filePath ?? "Scratchpad (Hot Exit)"}
        </span>
        <span className="hidden shrink-0 text-fg-faint lg:inline">|</span>
        <span
          className="hidden min-w-0 max-w-[200px] truncate leading-tight lg:inline"
          title={profile.compilerPath}
        >
          {profile.compilerPath}
        </span>
        {tab.language === "cpp" && (
          <>
            <span className="shrink-0 text-fg-faint">|</span>
            <button
              type="button"
              onClick={onOpenLspSettings}
              title={
                lspStatus.binaryPath
                  ? `${lspStatus.detail} (${lspStatus.binaryPath})`
                  : lspStatus.detail
              }
              className="inline-flex h-5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-1 text-[11px] leading-none text-fg-muted transition-colors hover:bg-muted hover:text-fg"
            >
              <span className={`size-1.5 shrink-0 rounded-full ${lspBadge.dotClass}`} />
              <span>{lspBadge.text}</span>
            </button>
          </>
        )}
        {compileOutcome && (
          <>
            <span className="shrink-0 text-fg-faint">|</span>
            <span
              className={`shrink-0 whitespace-nowrap leading-none tabular-nums ${
                compileOutcome.success ? "text-ac" : "text-wa"
              }`}
            >
              {compileOutcome.success
                ? compileOutcome.cacheHit
                  ? `Cached (0ms)${compileOutcome.pchUsed ? " · PCH" : ""}`
                  : `Built ${compileOutcome.elapsedMs}ms${compileOutcome.pchUsed ? " · PCH" : ""}`
                : `Compile Error (${compileOutcome.diagnostics.length})`}
            </span>
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-4 whitespace-nowrap leading-none tabular-nums">
        <span>
          Ln {cursor.line}, Col {cursor.col}
        </span>
        <span className="hidden text-fg-faint xl:inline">{shortcutHint}</span>
      </div>
    </footer>
  );
}
