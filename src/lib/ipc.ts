import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  CompanionProblemPayload,
  CompanionStatus,
  DetectedToolchains,
  HotExitSession,
  Language,
  LoadedSourceFile,
  RunCaseFinishEvent,
  RunCaseStartEvent,
  RunCompileEvent,
  RunCompletedEvent,
  RunRequest,
  SidecarData,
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

export const FALLBACK_SETTINGS: AppSettings = {
  theme: "dark",
  companionPort: 10043,
  defaultTimeLimitMs: 2000,
  defaultMemoryLimitMb: 512,
  oleLimitKb: 16384,
  maxConcurrency: 2,
  fontSize: 13,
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

  async subscribeEvents(handlers: {
    onCompile: (e: RunCompileEvent) => void;
    onCaseStart: (e: RunCaseStartEvent) => void;
    onCaseFinish: (e: RunCaseFinishEvent) => void;
    onRunCompleted: (e: RunCompletedEvent) => void;
    onCompanionProblem: (e: CompanionProblemPayload) => void;
    onCompanionStatus: (e: CompanionStatus) => void;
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
    ]);
    return () => {
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  },
};
