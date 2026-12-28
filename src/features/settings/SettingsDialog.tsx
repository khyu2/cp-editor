import { Download, RefreshCw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  buildEditorFontStack,
  EDITOR_FONT_PRESETS,
} from "@/features/editor/editorTheme";
import { SnippetsTab } from "@/features/settings/SnippetsTab";
import { TemplatesTab } from "@/features/settings/TemplatesTab";
import { formatBytes } from "@/lib/tabHelpers";
import type {
  AppSettings,
  BuildCacheStats,
  CodeSnippet,
  DetectedToolchains,
  Language,
  LspStatusInfo,
  PchStatusInfo,
  ThemeMode,
} from "@/types/ipc";

export type SettingsTabKey = "general" | "toolchains" | "templates" | "snippets";

interface SettingsDialogProps {
  open: boolean;
  initialTab?: SettingsTabKey;
  settings: AppSettings;
  detectedToolchains: DetectedToolchains | null;
  cacheStats: BuildCacheStats;
  pchStatus: PchStatusInfo | null;
  lspStatus: LspStatusInfo;
  snippets: CodeSnippet[];
  snippetRawFiles: Record<string, string>;
  onClose: () => void;
  onSave: (next: AppSettings) => Promise<void>;
  onAutoDetect: () => Promise<DetectedToolchains>;
  onClearCache: () => Promise<void>;
  onInstallClangd: () => Promise<void>;
  onUninstallClangd: () => Promise<void>;
  onSaveSnippetFile: (fileKey: string, rawJsonc: string) => Promise<boolean>;
  onImportSnippetFile: (targetKey: string) => Promise<void>;
}

const LANGUAGES: Language[] = ["cpp", "python", "java"];

export function SettingsDialog({
  open,
  initialTab = "general",
  settings,
  detectedToolchains,
  cacheStats,
  pchStatus,
  lspStatus,
  snippets,
  snippetRawFiles,
  onClose,
  onSave,
  onAutoDetect,
  onClearCache,
  onInstallClangd,
  onUninstallClangd,
  onSaveSnippetFile,
  onImportSnippetFile,
}: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [activeTab, setActiveTab] = useState<SettingsTabKey>(initialTab);
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [detecting, setDetecting] = useState(false);
  const [customFontMode, setCustomFontMode] = useState(
    () => !(EDITOR_FONT_PRESETS as readonly string[]).includes(settings.fontFamily),
  );

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setActiveTab(initialTab);
      setCustomFontMode(
        !(EDITOR_FONT_PRESETS as readonly string[]).includes(settings.fontFamily),
      );
    }
  }, [open, settings, initialTab]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };
    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, []);

  const updateProfileField = (
    lang: Language,
    field: "compilerPath" | "runtimePath" | "compileFlags" | "runFlags",
    raw: string,
  ) => {
    setDraft((prev) => {
      const current = prev.profiles[lang];
      const updated = { ...current };
      if (field === "compilerPath") updated.compilerPath = raw;
      else if (field === "runtimePath") updated.runtimePath = raw.trim() || null;
      else if (field === "compileFlags") {
        updated.compileFlags = raw.split(/\s+/).filter(Boolean);
      } else {
        updated.runFlags = raw.split(/\s+/).filter(Boolean);
      }
      return {
        ...prev,
        profiles: { ...prev.profiles, [lang]: updated },
      };
    });
  };

  const handleAutoDetect = async () => {
    setDetecting(true);
    try {
      const detected = await onAutoDetect();
      setDraft((prev) => ({ ...prev, profiles: detected.recommended }));
    } finally {
      setDetecting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSave(draft);
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="settings-dialog-title"
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = "";
        onClose();
      }}
      className="cp-dialog m-auto max-h-[86vh] w-[680px] max-w-[94vw] rounded-lg border border-border-strong bg-elevated p-0 text-fg shadow-md"
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
        <h1 id="settings-dialog-title" className="text-sm font-semibold tracking-tight">
          Settings
        </h1>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Close settings"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-muted hover:text-fg"
        >
          <X className="size-4 shrink-0" />
        </button>
      </div>

      <div className="cp-scroll flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-border bg-subtle px-4">
        {(
          [
            { key: "general", label: "General" },
            { key: "toolchains", label: "Toolchains & Cache" },
            { key: "templates", label: "Templates" },
            { key: "snippets", label: "Snippets" },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setActiveTab(t.key)}
            className={`inline-flex shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-xs font-medium leading-none transition-colors ${
              activeTab === t.key
                ? "border-fg text-fg"
                : "border-transparent text-fg-muted hover:text-fg"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="cp-scroll min-h-0 flex-1 overflow-y-auto px-4">
          {activeTab === "general" && (
            <div className="divide-y divide-border">
              <section className="py-3.5">
                <h2 className="mb-2.5 text-xs font-medium text-fg-muted">
                  Runner & Editor Defaults
                </h2>
                <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">Theme</span>
                    <select
                      autoFocus
                      value={draft.theme}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, theme: e.target.value as ThemeMode }))
                      }
                      className="h-8 rounded-md border border-border bg-bg px-2 text-fg"
                    >
                      <option value="dark">Dark</option>
                      <option value="light">Light</option>
                      <option value="system">System</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">Competitive Companion Port</span>
                    <input
                      type="number"
                      min={1024}
                      max={65535}
                      value={draft.companionPort}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          companionPort: Number(e.target.value) || 10043,
                        }))
                      }
                      className="h-8 rounded-md border border-border bg-bg px-2 font-mono tabular-nums text-fg"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">Default Time Limit (ms)</span>
                    <input
                      type="number"
                      min={100}
                      max={60000}
                      step={100}
                      value={draft.defaultTimeLimitMs}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          defaultTimeLimitMs: Number(e.target.value) || 2000,
                        }))
                      }
                      className="h-8 rounded-md border border-border bg-bg px-2 font-mono tabular-nums text-fg"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">Default Memory Limit (MB)</span>
                    <input
                      type="number"
                      min={16}
                      max={8192}
                      step={64}
                      value={draft.defaultMemoryLimitMb}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          defaultMemoryLimitMb: Number(e.target.value) || 512,
                        }))
                      }
                      className="h-8 rounded-md border border-border bg-bg px-2 font-mono tabular-nums text-fg"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">Parallel Workers</span>
                    <input
                      type="number"
                      min={1}
                      max={32}
                      value={draft.maxConcurrency}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          maxConcurrency: Math.max(1, Number(e.target.value) || 1),
                        }))
                      }
                      className="h-8 rounded-md border border-border bg-bg px-2 font-mono tabular-nums text-fg"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">OLE Output Cap (KB)</span>
                    <input
                      type="number"
                      min={64}
                      max={131072}
                      value={draft.oleLimitKb}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          oleLimitKb: Math.max(64, Number(e.target.value) || 16384),
                        }))
                      }
                      className="h-8 rounded-md border border-border bg-bg px-2 font-mono tabular-nums text-fg"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">Editor Font Size (px)</span>
                    <input
                      type="number"
                      min={10}
                      max={24}
                      value={draft.fontSize}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          fontSize: Math.max(10, Math.min(24, Number(e.target.value) || 13)),
                        }))
                      }
                      className="h-8 rounded-md border border-border bg-bg px-2 font-mono tabular-nums text-fg"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">Editor Font Family</span>
                    <select
                      value={customFontMode ? "__custom__" : draft.fontFamily}
                      onChange={(e) => {
                        if (e.target.value === "__custom__") {
                          setCustomFontMode(true);
                        } else {
                          setCustomFontMode(false);
                          setDraft((p) => ({ ...p, fontFamily: e.target.value }));
                        }
                      }}
                      className="h-8 rounded-md border border-border bg-bg px-2 text-fg"
                    >
                      {EDITOR_FONT_PRESETS.map((font) => (
                        <option key={font} value={font}>
                          {font}
                        </option>
                      ))}
                      <option value="__custom__">Custom font...</option>
                    </select>
                  </label>

                  {customFontMode && (
                    <label className="col-span-2 flex flex-col gap-1">
                      <span className="text-fg-muted">Custom Font Name</span>
                      <input
                        type="text"
                        value={draft.fontFamily}
                        placeholder="e.g. Cascadia Mono, D2Coding"
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, fontFamily: e.target.value }))
                        }
                        className="h-8 rounded-md border border-border bg-bg px-2 font-mono text-fg placeholder:text-fg-faint"
                      />
                    </label>
                  )}

                  <div className="col-span-2 rounded-md border border-border bg-bg px-3 py-2 text-fg">
                    <div className="mb-1 text-[10px] text-fg-faint">Font Preview</div>
                    <div
                      style={{
                        fontFamily: buildEditorFontStack(draft.fontFamily),
                        fontSize: `${draft.fontSize}px`,
                      }}
                      className="truncate"
                    >
                      int main() &#123; vector&lt;int&gt; v; return 0; &#125; // 0O 1lI != &lt;= -&gt;
                    </div>
                  </div>
                </div>
              </section>

              <section className="space-y-2.5 py-3.5 text-xs">
                <h2 className="text-xs font-medium text-fg-muted">
                  Workflow & Submission Copy
                </h2>
                <label className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-fg">Vim keybindings</div>
                    <div className="text-[11px] text-fg-faint">
                      CodeMirror Vim 모드를 활성화합니다.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.vimMode}
                    onChange={(e) => setDraft((p) => ({ ...p, vimMode: e.target.checked }))}
                  />
                </label>

                <label className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-fg">Format C++ code on Save</div>
                    <div className="text-[11px] text-fg-faint">
                      파일 저장 시 clangd 포매터를 자동 실행합니다 (기본: 수동 Shift+Alt+F).
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.formatOnSave}
                    onChange={(e) => setDraft((p) => ({ ...p, formatOnSave: e.target.checked }))}
                  />
                </label>

                <label className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-fg">Strip local debug blocks on Copy</div>
                    <div className="text-[11px] text-fg-faint">
                      #ifdef LOCAL 및 @local-start ~ @local-end 구간을 자동 제거합니다.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.stripLocalOnCopy}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, stripLocalOnCopy: e.target.checked }))
                    }
                  />
                </label>

                <label className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-fg">Normalize Java public class to Main</div>
                    <div className="text-[11px] text-fg-faint">
                      제출 복사 시 package 선언을 제거하고 public class 이름을 Main으로 보정합니다.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.javaForceMainOnCopy}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, javaForceMainOnCopy: e.target.checked }))
                    }
                  />
                </label>
              </section>
            </div>
          )}

          {activeTab === "toolchains" && (
            <div className="divide-y divide-border">
              <section className="py-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <h2 className="text-xs font-medium text-fg-muted">
                    Compilers & Runtimes
                  </h2>
                  <button
                    type="button"
                    onClick={handleAutoDetect}
                    disabled={detecting}
                    className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border px-2.5 text-xs leading-none text-fg-muted hover:bg-muted hover:text-fg disabled:opacity-50"
                  >
                    <RefreshCw className={`size-3 shrink-0 ${detecting ? "animate-spin" : ""}`} />
                    <span>Auto-Detect</span>
                  </button>
                </div>

                <div className="space-y-3">
                  {LANGUAGES.map((lang) => {
                    const profile = draft.profiles[lang];
                    const candidates =
                      lang === "cpp"
                        ? detectedToolchains?.cpp
                        : lang === "python"
                          ? detectedToolchains?.python
                          : detectedToolchains?.javac;
                    return (
                      <div
                        key={lang}
                        className="rounded-md border border-border bg-bg p-3 text-xs"
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="shrink-0 font-mono font-semibold uppercase text-fg">
                            {lang}
                          </span>
                          {candidates && candidates.length > 0 && (
                            <span
                              className="min-w-0 truncate font-mono text-[11px] text-fg-faint"
                              title={candidates.join(", ")}
                            >
                              Detected: {candidates.join(", ")}
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] text-fg-muted">
                              {lang === "python" ? "Interpreter Path" : "Compiler Path"}
                            </span>
                            <input
                              type="text"
                              value={profile.compilerPath}
                              onChange={(e) =>
                                updateProfileField(lang, "compilerPath", e.target.value)
                              }
                              className="h-7 rounded border border-border bg-subtle px-2 font-mono text-xs text-fg"
                            />
                          </label>

                          {lang !== "cpp" ? (
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] text-fg-muted">Runtime Path</span>
                              <input
                                type="text"
                                value={profile.runtimePath ?? ""}
                                onChange={(e) =>
                                  updateProfileField(lang, "runtimePath", e.target.value)
                                }
                                className="h-7 rounded border border-border bg-subtle px-2 font-mono text-xs text-fg"
                              />
                            </label>
                          ) : (
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] text-fg-muted">Compile Flags</span>
                              <input
                                type="text"
                                value={profile.compileFlags.join(" ")}
                                onChange={(e) =>
                                  updateProfileField(lang, "compileFlags", e.target.value)
                                }
                                className="h-7 rounded border border-border bg-subtle px-2 font-mono text-xs text-fg"
                              />
                            </label>
                          )}

                          {lang === "java" && (
                            <label className="col-span-2 flex flex-col gap-1">
                              <span className="text-[11px] text-fg-muted">Compile Flags</span>
                              <input
                                type="text"
                                value={profile.compileFlags.join(" ")}
                                onChange={(e) =>
                                  updateProfileField(lang, "compileFlags", e.target.value)
                                }
                                className="h-7 rounded border border-border bg-subtle px-2 font-mono text-xs text-fg"
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="space-y-2.5 py-3.5 text-xs">
                <h2 className="text-xs font-medium text-fg-muted">
                  Build Cache & C++ Precompiled Header
                </h2>

                <label className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-fg">BLAKE3 binary caching</div>
                    <div className="font-mono text-[11px] tabular-nums text-fg-faint">
                      {cacheStats.entryCount} cached builds · {formatBytes(cacheStats.totalBytes)}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void onClearCache()}
                      className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border px-2.5 text-xs leading-none text-fg-muted hover:bg-muted hover:text-wa"
                    >
                      <Trash2 className="size-3 shrink-0" />
                      <span>Clear Cache</span>
                    </button>
                    <input
                      type="checkbox"
                      checked={draft.binaryCacheEnabled}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, binaryCacheEnabled: e.target.checked }))
                      }
                    />
                  </div>
                </label>

                <label className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-fg">Auto C++ PCH (&lt;bits/stdc++.h&gt;)</div>
                    <div className="text-[11px] text-fg-faint">
                      {pchStatus ? `[${pchStatus.state}] ${pchStatus.detail}` : "Checking..."}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.cppPchEnabled}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, cppPchEnabled: e.target.checked }))
                    }
                  />
                </label>
              </section>

              <section className="space-y-2.5 py-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-medium text-fg-muted">
                    C++ IntelliSense (Managed clangd LSP)
                  </h2>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void onInstallClangd()}
                      disabled={lspStatus.state === "downloading"}
                      className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border px-2.5 text-xs leading-none text-fg-muted hover:bg-muted hover:text-fg disabled:opacity-50"
                    >
                      <Download className="size-3 shrink-0" />
                      <span>
                        {lspStatus.state === "downloading"
                          ? `${lspStatus.progressPercent ?? 0}%`
                          : lspStatus.managedInstalled
                            ? "Reinstall"
                            : "Install Managed"}
                      </span>
                    </button>
                    {lspStatus.managedInstalled && (
                      <button
                        type="button"
                        onClick={() => void onUninstallClangd()}
                        disabled={lspStatus.state === "downloading"}
                        className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border px-2.5 text-xs leading-none text-fg-muted hover:bg-muted hover:text-wa disabled:opacity-50"
                      >
                        <Trash2 className="size-3 shrink-0" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>

                <label className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-fg">Enable C++ IntelliSense &amp; Live Diagnostics</div>
                    <div className="font-mono text-[11px] text-fg-faint">
                      [{lspStatus.state}] {lspStatus.detail}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.cppLspEnabled}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, cppLspEnabled: e.target.checked }))
                    }
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-fg-muted">
                    Custom clangd Path (optional — leave blank to use managed app-local clangd)
                  </span>
                  <input
                    type="text"
                    value={draft.clangdPath ?? ""}
                    placeholder="Auto (app data tools/clangd or system PATH)"
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        clangdPath: e.target.value.trim() ? e.target.value : null,
                      }))
                    }
                    className="h-7 rounded border border-border bg-bg px-2 font-mono text-xs text-fg placeholder:text-fg-faint"
                  />
                </label>
              </section>
            </div>
          )}

          {activeTab === "templates" && (
            <TemplatesTab
              templates={draft.templates}
              onChange={(lang, content) =>
                setDraft((p) => ({
                  ...p,
                  templates: { ...p.templates, [lang]: content },
                }))
              }
            />
          )}

          {activeTab === "snippets" && (
            <SnippetsTab
              snippets={snippets}
              rawFiles={snippetRawFiles}
              onSaveFile={onSaveSnippetFile}
              onImportFile={onImportSnippetFile}
            />
          )}
        </div>

        <div className="mt-auto flex shrink-0 items-center justify-end gap-2 border-t border-border bg-subtle px-4 py-2.5">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-border px-3 text-xs leading-none text-fg-muted hover:bg-muted hover:text-fg"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-md bg-accent px-3.5 text-xs font-medium leading-none text-accent-fg hover:opacity-90"
          >
            Save Settings
          </button>
        </div>
      </form>
    </dialog>
  );
}
