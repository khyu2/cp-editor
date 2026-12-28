import { formatShortcut } from "@/lib/platform";
import type {
  AiDetectionSnapshot,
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
  aiStatus: AiDetectionSnapshot;
  onOpenLspSettings: () => void;
  onOpenAiSettings: () => void;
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

function compactAiLabel(aiStatus: AiDetectionSnapshot): string {
  switch (aiStatus.activeProviderId) {
    case "agy_cli":
      return "AI: agy";
    case "claude_cli":
      return "AI: Claude";
    case "codex_cli":
      return "AI: Codex";
    case "ollama":
      return "AI: Ollama";
    case "gemini_api":
      return "AI: Gemini";
    case "openrouter":
      return "AI: OpenRouter";
    case "openai_api":
      return "AI: OpenAI";
    case "anthropic_api":
      return "AI: Anthropic";
    default:
      return "AI: 미연결";
  }
}

export function StatusBar({
  tab,
  profile,
  cursor,
  vimStatus,
  compileOutcome,
  lspStatus,
  aiStatus,
  onOpenLspSettings,
  onOpenAiSettings,
}: StatusBarProps) {
  const lspBadge = renderLspLabel(lspStatus);
  const shortcutHint = formatShortcut(
    "⌘↵ Run · ⌘⇧A AI · ⌥⇧F Format · ⌘⇧C Copy · ⌘. Stop",
    "Ctrl+↵ Run · Ctrl+Shift+A AI · Shift+Alt+F Format · Ctrl+Shift+C Copy · Ctrl+. Stop",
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
          className="hidden shrink-0 whitespace-nowrap leading-tight lg:inline"
          title={profile.compilerPath}
        >
          {profile.label}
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
        <span className="shrink-0 text-fg-faint">|</span>
        <button
          type="button"
          onClick={onOpenAiSettings}
          title={
            aiStatus.activeProviderLabel
              ? `활성 AI: ${aiStatus.activeProviderLabel}${
                  aiStatus.activeModel && aiStatus.activeModel !== "default"
                    ? ` (${aiStatus.activeModel})`
                    : ""
                }`
              : "AI 미연결 — 클릭해서 설정"
          }
          className="inline-flex h-5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-1 text-[11px] leading-none text-fg-muted transition-colors hover:bg-muted hover:text-fg"
        >
          <span
            className={`size-1.5 shrink-0 rounded-full ${
              aiStatus.activeProviderId ? "bg-ac" : "bg-fg-faint"
            }`}
          />
          <span>{compactAiLabel(aiStatus)}</span>
        </button>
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
