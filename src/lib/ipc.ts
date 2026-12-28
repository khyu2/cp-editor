import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AiChatRequest,
  AiChunkEvent,
  AiDetectionSnapshot,
  AiDoneEvent,
  AiErrorEvent,
  AiProviderId,
  AiSettings,
  AppSettings,
  BuildCacheStats,
  CompanionProblemPayload,
  CompanionStatus,
  CreateProblemInput,
  DetectedToolchains,
  ExportProblemsResult,
  HotExitSession,
  Language,
  LoadedSourceFile,
  LspCompletionItem,
  LspDiagnosticsEvent,
  LspHoverResult,
  LspSignatureHelpResult,
  LspStatusInfo,
  LspTextEdit,
  OutputChunk,
  OutputStreamKind,
  PchStatusInfo,
  ProblemListFilter,
  ProblemRecord,
  ProblemStatementFetchResult,
  ProblemSummary,
  RunCaseFinishEvent,
  RunCaseStartEvent,
  RunCompileEvent,
  RunCompletedEvent,
  RunRequest,
  SidecarData,
  SnippetBundle,
  SubmissionCopyResult,
  TagCount,
  UpsertCompanionResult,
} from "@/types/ipc";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const DEFAULT_TEMPLATES: Record<Language, string> = {
  cpp: `#include <iostream>
#include <vector>
#include <algorithm>

using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    return 0;
}
`,
  python: `import sys

input = sys.stdin.readline

def solve() -> None:
    pass

if __name__ == "__main__":
    solve()
`,
  java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        StringBuilder sb = new StringBuilder();

        System.out.print(sb);
    }
}
`,
};

export const DEFAULT_AI_SETTINGS: AiSettings = {
  selectionMode: "auto",
  selectedProviderId: null,
  selectedModel: null,
  preferredModels: {},
  autoExplainOnError: false,
  ollamaBaseUrl: "http://127.0.0.1:11434",
  customCliPaths: {},
};

export const FALLBACK_AI_SNAPSHOT: AiDetectionSnapshot = {
  providers: [],
  activeProviderId: null,
  activeProviderLabel: null,
  activeModel: null,
  selectionMode: "auto",
  keyringAvailable: false,
  checkedAt: 0,
};

export const FALLBACK_SETTINGS: AppSettings = {
  theme: "dark",
  companionPort: 10043,
  defaultTimeLimitMs: 2000,
  defaultMemoryLimitMb: 512,
  oleLimitKb: 16384,
  maxConcurrency: 2,
  fontSize: 13,
  fontFamily: "Cascadia Mono",
  vimMode: false,
  binaryCacheEnabled: true,
  cppPchEnabled: true,
  cppLspEnabled: true,
  clangdPath: null,
  formatOnSave: false,
  stripLocalOnCopy: true,
  javaForceMainOnCopy: true,
  profiles: {
    cpp: {
      label: "C++20 (O2)",
      compilerPath: "g++",
      runtimePath: null,
      compileFlags: ["-std=c++20", "-O2", "-Wall", "-Wextra", "-DLOCAL"],
      runFlags: [],
    },
    python: {
      label: "Python 3",
      compilerPath: "python3",
      runtimePath: "python3",
      compileFlags: [],
      runFlags: ["-u"],
    },
    java: {
      label: "Java (javac / java)",
      compilerPath: "javac",
      runtimePath: "java",
      compileFlags: ["-encoding", "UTF-8"],
      runFlags: [],
    },
  },
  templates: DEFAULT_TEMPLATES,
  ai: DEFAULT_AI_SETTINGS,
};

export const ipc = {
  async getSettings(): Promise<AppSettings> {
    if (!isTauriRuntime()) return FALLBACK_SETTINGS;
    return invoke<AppSettings>("get_settings");
  },

  async saveSettings(settings: AppSettings): Promise<CompanionStatus> {
    if (!isTauriRuntime()) {
      return { running: false, port: settings.companionPort, error: "Browser preview mode" };
    }
    return invoke<CompanionStatus>("save_settings", { settings });
  },

  async detectToolchains(): Promise<DetectedToolchains> {
    if (!isTauriRuntime()) {
      return {
        cpp: ["g++"],
        python: ["python3"],
        javac: ["javac"],
        java: ["java"],
        recommended: FALLBACK_SETTINGS.profiles,
      };
    }
    return invoke<DetectedToolchains>("detect_toolchains_cmd");
  },

  async loadSession(): Promise<HotExitSession> {
    if (!isTauriRuntime()) return { activeTabId: null, tabs: [] };
    return invoke<HotExitSession>("load_session");
  },

  async saveSession(session: HotExitSession): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("save_session", { session });
  },

  async startRun(request: RunRequest): Promise<void> {
    if (!isTauriRuntime()) {
      throw new Error("Execution requires the Tauri desktop runtime.");
    }
    await invoke("start_run", { request });
  },

  async cancelRun(tabId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("cancel_run", { tabId });
  },

  async saveSourceFile(
    filePath: string,
    code: string,
    sidecar: SidecarData | null,
  ): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("save_source_file", { filePath, code, sidecar });
  },

  async loadSourceFile(filePath: string): Promise<LoadedSourceFile> {
    return invoke<LoadedSourceFile>("load_source_file", { filePath });
  },

  async getCompanionStatus(): Promise<CompanionStatus> {
    if (!isTauriRuntime()) {
      return { running: false, port: 10043, error: null };
    }
    return invoke<CompanionStatus>("get_companion_status");
  },

  async restartCompanion(port: number): Promise<CompanionStatus> {
    if (!isTauriRuntime()) {
      return { running: false, port, error: null };
    }
    return invoke<CompanionStatus>("restart_companion", { port });
  },

  async copySubmissionCode(language: Language, code: string): Promise<SubmissionCopyResult> {
    if (!isTauriRuntime()) {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(code);
      }
      return {
        code,
        strippedBlocks: 0,
        renamedJavaClass: null,
        javaConstructorWarning: false,
        charCount: code.length,
      };
    }
    return invoke<SubmissionCopyResult>("copy_submission_code", { language, code });
  },

  async readCaseOutputChunk(
    outputRefId: string,
    stream: OutputStreamKind,
    offsetBytes: number,
    maxBytes = 65536,
  ): Promise<OutputChunk> {
    return invoke<OutputChunk>("read_case_output_chunk", {
      outputRefId,
      stream,
      offsetBytes,
      maxBytes,
    });
  },

  async saveCaseOutputFile(
    outputRefId: string,
    stream: OutputStreamKind,
    filePath: string,
  ): Promise<void> {
    await invoke("save_case_output_file", { outputRefId, stream, filePath });
  },

  async getBuildCacheStats(): Promise<BuildCacheStats> {
    if (!isTauriRuntime()) return { entryCount: 0, totalBytes: 0 };
    return invoke<BuildCacheStats>("get_build_cache_stats");
  },

  async clearBuildCache(): Promise<BuildCacheStats> {
    if (!isTauriRuntime()) return { entryCount: 0, totalBytes: 0 };
    return invoke<BuildCacheStats>("clear_build_cache");
  },

  async getPchStatus(): Promise<PchStatusInfo> {
    if (!isTauriRuntime()) {
      return { state: "disabled", detail: "Browser preview mode" };
    }
    return invoke<PchStatusInfo>("get_pch_status");
  },

  async loadSnippets(): Promise<SnippetBundle> {
    if (!isTauriRuntime()) return { snippets: [], rawFiles: {} };
    return invoke<SnippetBundle>("load_snippets");
  },

  async saveSnippetFile(fileKey: string, rawJsonc: string): Promise<SnippetBundle> {
    if (!isTauriRuntime()) return { snippets: [], rawFiles: { [fileKey]: rawJsonc } };
    return invoke<SnippetBundle>("save_snippet_file", { fileKey, rawJsonc });
  },

  async importSnippetFile(sourcePath: string, targetKey: string): Promise<SnippetBundle> {
    return invoke<SnippetBundle>("import_snippet_file", { sourcePath, targetKey });
  },

  async lspGetStatus(): Promise<LspStatusInfo> {
    if (!isTauriRuntime()) {
      return {
        state: "disabled",
        source: null,
        binaryPath: null,
        managedInstalled: false,
        progressPercent: null,
        detail: "Browser preview mode",
      };
    }
    return invoke<LspStatusInfo>("lsp_get_status");
  },

  async lspSyncDocument(tabId: string, code: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("lsp_sync_document", { tabId, code });
  },

  async lspCloseDocument(tabId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("lsp_close_document", { tabId });
  },

  async lspComplete(
    tabId: string,
    code: string,
    line: number,
    character: number,
    triggerCharacter: string | null,
  ): Promise<LspCompletionItem[]> {
    if (!isTauriRuntime()) return [];
    return invoke<LspCompletionItem[]>("lsp_complete", {
      tabId,
      code,
      line,
      character,
      triggerCharacter,
    });
  },

  async lspHover(
    tabId: string,
    line: number,
    character: number,
  ): Promise<LspHoverResult | null> {
    if (!isTauriRuntime()) return null;
    return invoke<LspHoverResult | null>("lsp_hover", { tabId, line, character });
  },

  async lspSignatureHelp(
    tabId: string,
    code: string,
    line: number,
    character: number,
    triggerCharacter: string | null,
  ): Promise<LspSignatureHelpResult | null> {
    if (!isTauriRuntime()) return null;
    return invoke<LspSignatureHelpResult | null>("lsp_signature_help", {
      tabId,
      code,
      line,
      character,
      triggerCharacter,
    });
  },

  async lspFormatDocument(
    tabId: string,
    code: string,
    filePath: string | null,
  ): Promise<LspTextEdit[]> {
    if (!isTauriRuntime()) return [];
    return invoke<LspTextEdit[]>("lsp_format_document", { tabId, code, filePath });
  },

  async lspInstallClangd(): Promise<LspStatusInfo> {
    return invoke<LspStatusInfo>("lsp_install_clangd");
  },

  async lspUninstallClangd(): Promise<LspStatusInfo> {
    return invoke<LspStatusInfo>("lsp_uninstall_clangd");
  },

  async aiGetStatus(): Promise<AiDetectionSnapshot> {
    if (!isTauriRuntime()) return FALLBACK_AI_SNAPSHOT;
    return invoke<AiDetectionSnapshot>("ai_get_status");
  },

  async aiDetectProviders(): Promise<AiDetectionSnapshot> {
    if (!isTauriRuntime()) return FALLBACK_AI_SNAPSHOT;
    return invoke<AiDetectionSnapshot>("ai_detect_providers");
  },

  async aiRefreshModels(providerId: AiProviderId): Promise<AiDetectionSnapshot> {
    if (!isTauriRuntime()) return FALLBACK_AI_SNAPSHOT;
    return invoke<AiDetectionSnapshot>("ai_refresh_models", { providerId });
  },

  async aiLaunchCliLogin(providerId: AiProviderId): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("ai_launch_cli_login", { providerId });
  },

  async aiSetApiKey(providerId: AiProviderId, apiKey: string): Promise<AiDetectionSnapshot> {
    if (!isTauriRuntime()) return FALLBACK_AI_SNAPSHOT;
    return invoke<AiDetectionSnapshot>("ai_set_api_key", { providerId, apiKey });
  },

  async aiDeleteApiKey(providerId: AiProviderId): Promise<AiDetectionSnapshot> {
    if (!isTauriRuntime()) return FALLBACK_AI_SNAPSHOT;
    return invoke<AiDetectionSnapshot>("ai_delete_api_key", { providerId });
  },

  async aiFetchProblemStatement(url: string): Promise<ProblemStatementFetchResult> {
    if (!isTauriRuntime()) {
      return {
        status: "manual_required",
        text: null,
        message: "브라우저 미리보기 모드에서는 지문을 직접 붙여넣어 주세요.",
        sourceUrl: url,
      };
    }
    return invoke<ProblemStatementFetchResult>("ai_fetch_problem_statement", { url });
  },

  async aiSendMessage(request: AiChatRequest): Promise<void> {
    if (!isTauriRuntime()) {
      throw new Error("AI 실행은 Tauri 데스크톱 앱 환경에서 지원됩니다.");
    }
    await invoke("ai_send_message", { request });
  },

  async aiCancelRequest(tabId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("ai_cancel_request", { tabId });
  },

  async dbListProblems(filter?: ProblemListFilter): Promise<ProblemSummary[]> {
    if (!isTauriRuntime()) return [];
    return invoke<ProblemSummary[]>("db_list_problems", { filter: filter ?? null });
  },

  async dbListTags(): Promise<TagCount[]> {
    if (!isTauriRuntime()) return [];
    return invoke<TagCount[]>("db_list_tags");
  },

  async dbGetProblem(problemId: string): Promise<ProblemRecord | null> {
    if (!isTauriRuntime()) return null;
    return invoke<ProblemRecord | null>("db_get_problem", { problemId });
  },

  async dbCreateProblem(input: CreateProblemInput): Promise<ProblemRecord> {
    if (!isTauriRuntime()) {
      throw new Error("SQLite 노트는 데스크톱 앱 환경에서 지원됩니다.");
    }
    return invoke<ProblemRecord>("db_create_problem", { input });
  },

  async dbUpsertCompanionProblem(
    payload: CompanionProblemPayload,
    defaultLanguage: Language,
    defaultCode: string,
  ): Promise<UpsertCompanionResult> {
    return invoke<UpsertCompanionResult>("db_upsert_companion_problem", {
      payload,
      defaultLanguage,
      defaultCode,
    });
  },

  async dbSaveProblem(record: ProblemRecord): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("db_save_problem", { record });
  },

  async dbDeleteProblem(problemId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("db_delete_problem", { problemId });
  },

  async dbExportProblems(
    problemIds: string[],
    targetDir: string,
  ): Promise<ExportProblemsResult> {
    return invoke<ExportProblemsResult>("db_export_problems", {
      problemIds,
      targetDir,
    });
  },

  async pickExportDirectory(): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    const selected = await open({
      directory: true,
      multiple: false,
      title: "문제 노트를 내보낼 폴더 선택",
    });
    return typeof selected === "string" ? selected : null;
  },

  async pickSavePath(defaultName: string, language: Language): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    const ext = language === "cpp" ? "cpp" : language === "python" ? "py" : "java";
    const selected = await save({
      defaultPath: defaultName.endsWith(`.${ext}`) ? defaultName : `${defaultName}.${ext}`,
      filters: [
        { name: "Source File", extensions: [ext] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    return typeof selected === "string" ? selected : null;
  },

  async pickTextSavePath(defaultName: string): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    const selected = await save({
      defaultPath: defaultName,
      filters: [
        { name: "Text File", extensions: ["txt", "out", "log"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    return typeof selected === "string" ? selected : null;
  },

  async pickOpenPath(): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    const selected = await open({
      multiple: false,
      filters: [
        { name: "CP Source", extensions: ["cpp", "cc", "cxx", "py", "java"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    return typeof selected === "string" ? selected : null;
  },

  async pickSnippetOpenPath(): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    const selected = await open({
      multiple: false,
      filters: [
        { name: "VS Code Snippets", extensions: ["code-snippets", "json"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    return typeof selected === "string" ? selected : null;
  },

  async subscribeEvents(handlers: {
    onCompile: (e: RunCompileEvent) => void;
    onCaseStart: (e: RunCaseStartEvent) => void;
    onCaseFinish: (e: RunCaseFinishEvent) => void;
    onRunCompleted: (e: RunCompletedEvent) => void;
    onCompanionProblem: (e: CompanionProblemPayload) => void;
    onCompanionStatus: (e: CompanionStatus) => void;
    onLspStatus: (e: LspStatusInfo) => void;
    onLspDiagnostics: (e: LspDiagnosticsEvent) => void;
    onAiStatus: (e: AiDetectionSnapshot) => void;
    onAiChunk: (e: AiChunkEvent) => void;
    onAiDone: (e: AiDoneEvent) => void;
    onAiError: (e: AiErrorEvent) => void;
  }): Promise<() => void> {
    if (!isTauriRuntime()) return () => {};
    const unlisteners: UnlistenFn[] = await Promise.all([
      listen<RunCompileEvent>("run:compile", (e) => handlers.onCompile(e.payload)),
      listen<RunCaseStartEvent>("run:case-started", (e) => handlers.onCaseStart(e.payload)),
      listen<RunCaseFinishEvent>("run:case-finished", (e) => handlers.onCaseFinish(e.payload)),
      listen<RunCompletedEvent>("run:completed", (e) => handlers.onRunCompleted(e.payload)),
      listen<CompanionProblemPayload>("companion:problem", (e) =>
        handlers.onCompanionProblem(e.payload),
      ),
      listen<CompanionStatus>("companion:status", (e) =>
        handlers.onCompanionStatus(e.payload),
      ),
      listen<LspStatusInfo>("lsp:status", (e) => handlers.onLspStatus(e.payload)),
      listen<LspDiagnosticsEvent>("lsp:diagnostics", (e) =>
        handlers.onLspDiagnostics(e.payload),
      ),
      listen<AiDetectionSnapshot>("ai:status", (e) => handlers.onAiStatus(e.payload)),
      listen<AiChunkEvent>("ai:chunk", (e) => handlers.onAiChunk(e.payload)),
      listen<AiDoneEvent>("ai:done", (e) => handlers.onAiDone(e.payload)),
      listen<AiErrorEvent>("ai:error", (e) => handlers.onAiError(e.payload)),
    ]);
    return () => {
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  },
};
