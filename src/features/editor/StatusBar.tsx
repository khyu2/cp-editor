import type { CompileOutcome, LanguageProfile, TabSession } from "@/types/ipc";

interface StatusBarProps {
  tab: TabSession;
  profile: LanguageProfile;
  cursor: { line: number; col: number };
  vimStatus: string | null;
  compileOutcome: CompileOutcome | null;
}

export function StatusBar({
  tab,
  profile,
  cursor,
  vimStatus,
  compileOutcome,
}: StatusBarProps) {
  return (
    <footer className="flex h-6 shrink-0 items-center justify-between border-t border-border bg-subtle px-3 font-mono text-[11px] text-fg-muted">
      <div className="flex min-w-0 items-center gap-3">
        {vimStatus && (
          <>
            <span className="font-semibold text-fg">{vimStatus}</span>
            <span className="text-fg-faint">|</span>
          </>
        )}
        <span className="max-w-[300px] truncate" title={tab.filePath ?? "Unsaved Scratchpad"}>
          {tab.filePath ?? "Scratchpad (Hot Exit)"}
        </span>
        <span className="text-fg-faint">|</span>
        <span className="max-w-[240px] truncate" title={profile.compilerPath}>
          {profile.compilerPath}
        </span>
        {compileOutcome && (
          <>
            <span className="text-fg-faint">|</span>
            <span
              className={`tabular-nums ${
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
      <div className="flex shrink-0 items-center gap-4 tabular-nums">
        <span>
          Ln {cursor.line}, Col {cursor.col}
        </span>
        <span className="text-fg-faint">⌘↵ Run · ⌘⇧↵ Case · ⌘⇧C Copy · ⌘. Stop</span>
      </div>
    </footer>
  );
}
