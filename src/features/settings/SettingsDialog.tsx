import { ChevronDown, Download, RefreshCw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  buildEditorFontStack,
  EDITOR_FONT_PRESETS,
} from "@/features/editor/editorTheme";
import { AiSettingsTab } from "@/features/settings/AiSettingsTab";
import { SnippetsTab } from "@/features/settings/SnippetsTab";
import { TemplatesTab } from "@/features/settings/TemplatesTab";
import { formatBytes } from "@/lib/tabHelpers";
import type {
  AiDetectionSnapshot,
  AiProviderId,
  AppSettings,
  BuildCacheStats,
  CodeSnippet,
  DetectedToolchains,
  Language,
  LspStatusInfo,
  PchStatusInfo,
  ThemeMode,
} from "@/types/ipc";

export type SettingsTabKey = "general" | "toolchains" | "templates" | "snippets" | "ai";

interface SettingsDialogProps {
  open: boolean;
  initialTab?: SettingsTabKey;
  settings: AppSettings;
  detectedToolchains: DetectedToolchains | null;
  cacheStats: BuildCacheStats;
  pchStatus: PchStatusInfo | null;
  lspStatus: LspStatusInfo;
  aiStatus: AiDetectionSnapshot;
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
  onRefreshAiProviders: () => Promise<AiDetectionSnapshot>;
  onRefreshAiModels: (providerId: AiProviderId) => Promise<AiDetectionSnapshot>;
  onLaunchAiCliLogin: (providerId: AiProviderId) => Promise<void>;
  onSetAiApiKey: (providerId: AiProviderId, apiKey: string) => Promise<void>;
  onDeleteAiApiKey: (providerId: AiProviderId) => Promise<void>;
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
  aiStatus,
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
  onRefreshAiProviders,
  onRefreshAiModels,
  onLaunchAiCliLogin,
  onSetAiApiKey,
  onDeleteAiApiKey,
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
          설정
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
            { key: "general", label: "일반" },
            { key: "ai", label: "AI" },
            { key: "toolchains", label: "컴파일러" },
            { key: "templates", label: "템플릿" },
            { key: "snippets", label: "스니펫" },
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
            <div className="divide-y divide-border text-xs">
              <section className="py-3.5">
                <h2 className="mb-2.5 text-xs font-medium text-fg">화면 & 에디터</h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">테마</span>
                    <select
                      autoFocus
                      value={draft.theme}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, theme: e.target.value as ThemeMode }))
                      }
                      className="h-8 rounded-md border border-border bg-bg px-2 text-fg"
                    >
                      <option value="dark">다크</option>
                      <option value="light">라이트</option>
                      <option value="system">시스템 따름</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">글꼴 크기 (px)</span>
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
                    <span className="text-fg-muted">글꼴</span>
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
                      <option value="__custom__">직접 입력...</option>
                    </select>
                  </label>

                  {customFontMode && (
                    <label className="sm:col-span-3 flex flex-col gap-1">
                      <span className="text-fg-muted">직접 입력 글꼴명</span>
                      <input
                        type="text"
                        value={draft.fontFamily}
                        placeholder="예: Cascadia Mono, D2Coding"
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, fontFamily: e.target.value }))
                        }
                        className="h-8 rounded-md border border-border bg-bg px-2 font-mono text-fg placeholder:text-fg-faint"
                      />
                    </label>
                  )}

                  <div className="sm:col-span-3 rounded-md border border-border bg-bg px-3 py-2 text-fg">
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

              <section className="space-y-2.5 py-3.5">
                <h2 className="text-xs font-medium text-fg">코딩 & 제출 복사</h2>
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <div className="text-fg">Vim 모드</div>
                    <div className="text-[11px] text-fg-faint">에디터에 Vim 키바인딩을 적용합니다.</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.vimMode}
                    onChange={(e) => setDraft((p) => ({ ...p, vimMode: e.target.checked }))}
                    className="size-4 accent-fg"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <div className="text-fg">저장 시 C++ 자동 정렬</div>
                    <div className="text-[11px] text-fg-faint">
                      파일 저장 시 clangd 포매터를 자동 실행합니다.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.formatOnSave}
                    onChange={(e) => setDraft((p) => ({ ...p, formatOnSave: e.target.checked }))}
                    className="size-4 accent-fg"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <div className="text-fg">제출 복사 시 로컬 디버그 코드 제거</div>
                    <div className="text-[11px] text-fg-faint">
                      #ifdef LOCAL 및 @local-start ~ @local-end 구간을 자동으로 뺍니다.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.stripLocalOnCopy}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, stripLocalOnCopy: e.target.checked }))
                    }
                    className="size-4 accent-fg"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <div className="text-fg">Java 제출 시 클래스명 Main으로 보정</div>
                    <div className="text-[11px] text-fg-faint">
                      package 선언을 제거하고 public class 이름을 Main으로 맞춥니다.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.javaForceMainOnCopy}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, javaForceMainOnCopy: e.target.checked }))
                    }
                    className="size-4 accent-fg"
                  />
                </label>
              </section>

              <section className="py-3">
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center justify-between py-1 text-xs font-medium text-fg-muted hover:text-fg">
                    <span>고급 실행 설정 (제한 시간 · 포트 · 워커)</span>
                    <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
                  </summary>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1">
                      <span className="text-fg-muted">기본 시간 제한 (ms)</span>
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
                      <span className="text-fg-muted">기본 메모리 제한 (MB)</span>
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
                      <span className="text-fg-muted">Competitive Companion 포트</span>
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
                      <span className="text-fg-muted">병렬 실행 워커 수</span>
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
                      <span className="text-fg-muted">출력 초과(OLE) 상한 (KB)</span>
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
                  </div>
                </details>
              </section>
            </div>
          )}

          {activeTab === "toolchains" && (
            <div className="divide-y divide-border text-xs">
              <section className="py-3.5">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-xs font-medium text-fg">언어별 컴파일러 · 인터프리터</h2>
                    <p className="mt-0.5 text-[11px] text-fg-faint">
                      대부분 ‘자동 탐색’ 한 번으로 바로 설정됩니다.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAutoDetect}
                    disabled={detecting}
                    className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-bg px-2.5 text-xs leading-none text-fg hover:bg-muted disabled:opacity-50"
                  >
                    <RefreshCw className={`size-3 shrink-0 ${detecting ? "animate-spin" : ""}`} />
                    <span>자동 탐색</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {LANGUAGES.map((lang) => {
                    const profile = draft.profiles[lang];
                    const candidates =
                      lang === "cpp"
                        ? detectedToolchains?.cpp
                        : lang === "python"
                          ? detectedToolchains?.python
                          : detectedToolchains?.javac;
                    const detectedOk = Boolean(candidates && candidates.length > 0);
                    return (
                      <div
                        key={lang}
                        className="flex flex-col gap-1.5 rounded-md border border-border bg-subtle/40 px-3 py-2 sm:flex-row sm:items-center"
                      >
                        <div className="flex w-20 shrink-0 items-center gap-1.5">
                          <span
                            className={`size-1.5 shrink-0 rounded-full ${
                              detectedOk ? "bg-ac" : "bg-fg-faint"
                            }`}
                          />
                          <span className="font-mono font-semibold uppercase text-fg">{lang}</span>
                        </div>
                        <input
                          type="text"
                          aria-label={`${lang} compiler path`}
                          value={profile.compilerPath}
                          onChange={(e) =>
                            updateProfileField(lang, "compilerPath", e.target.value)
                          }
                          placeholder={lang === "python" ? "python3" : lang === "java" ? "javac" : "g++"}
                          className="h-7 flex-1 rounded border border-border bg-bg px-2 font-mono text-xs text-fg"
                        />
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="space-y-2.5 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-xs font-medium text-fg">C++ 자동 완성 및 실시간 진단 (clangd)</h2>
                    <div className="mt-0.5 text-[11px] text-fg-faint">
                      상태: <span className="font-mono text-fg-muted">{lspStatus.state}</span> ·{" "}
                      {lspStatus.detail}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void onInstallClangd()}
                      disabled={lspStatus.state === "downloading"}
                      className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-bg px-2.5 text-xs leading-none text-fg-muted hover:bg-muted hover:text-fg disabled:opacity-50"
                    >
                      <Download className="size-3 shrink-0" />
                      <span>
                        {lspStatus.state === "downloading"
                          ? `${lspStatus.progressPercent ?? 0}%`
                          : lspStatus.managedInstalled
                            ? "재설치"
                            : "자동 설치"}
                      </span>
                    </button>
                    {lspStatus.managedInstalled && (
                      <button
                        type="button"
                        onClick={() => void onUninstallClangd()}
                        disabled={lspStatus.state === "downloading"}
                        className="inline-flex h-7 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md border border-border px-2 text-xs leading-none text-fg-muted hover:bg-muted hover:text-wa disabled:opacity-50"
                      >
                        <Trash2 className="size-3 shrink-0" />
                        <span>제거</span>
                      </button>
                    )}
                    <input
                      type="checkbox"
                      aria-label="Enable C++ LSP"
                      checked={draft.cppLspEnabled}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, cppLspEnabled: e.target.checked }))
                      }
                      className="ml-1 size-4 accent-fg"
                    />
                  </div>
                </div>
              </section>

              <section className="py-3">
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center justify-between py-1 text-xs font-medium text-fg-muted hover:text-fg">
                    <span>고급 설정 (컴파일 플래그 · 빌드 캐시 · PCH · 커스텀 경로)</span>
                    <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
                  </summary>
                  <div className="mt-3 space-y-3">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-fg-muted">C++ 컴파일 플래그</span>
                        <input
                          type="text"
                          value={draft.profiles.cpp.compileFlags.join(" ")}
                          onChange={(e) =>
                            updateProfileField("cpp", "compileFlags", e.target.value)
                          }
                          className="h-7 rounded border border-border bg-bg px-2 font-mono text-xs text-fg"
                        />
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-fg-muted">Java 컴파일 플래그</span>
                        <input
                          type="text"
                          value={draft.profiles.java.compileFlags.join(" ")}
                          onChange={(e) =>
                            updateProfileField("java", "compileFlags", e.target.value)
                          }
                          className="h-7 rounded border border-border bg-bg px-2 font-mono text-xs text-fg"
                        />
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-fg-muted">Python 런타임 경로</span>
                        <input
                          type="text"
                          value={draft.profiles.python.runtimePath ?? ""}
                          onChange={(e) =>
                            updateProfileField("python", "runtimePath", e.target.value)
                          }
                          className="h-7 rounded border border-border bg-bg px-2 font-mono text-xs text-fg"
                        />
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-fg-muted">Java 런타임 경로</span>
                        <input
                          type="text"
                          value={draft.profiles.java.runtimePath ?? ""}
                          onChange={(e) =>
                            updateProfileField("java", "runtimePath", e.target.value)
                          }
                          className="h-7 rounded border border-border bg-bg px-2 font-mono text-xs text-fg"
                        />
                      </label>
                    </div>

                    <div className="space-y-2 border-t border-border pt-2.5">
                      <label className="flex items-center justify-between gap-3">
                        <div>
                          <div className="text-fg">빌드 바이너리 캐시</div>
                          <div className="font-mono text-[11px] tabular-nums text-fg-faint">
                            {cacheStats.entryCount}개 · {formatBytes(cacheStats.totalBytes)}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void onClearCache()}
                            className="inline-flex h-6 items-center gap-1 rounded border border-border px-2 text-[11px] text-fg-muted hover:bg-muted hover:text-wa"
                          >
                            <Trash2 className="size-3 shrink-0" />
                            <span>캐시 비우기</span>
                          </button>
                          <input
                            type="checkbox"
                            checked={draft.binaryCacheEnabled}
                            onChange={(e) =>
                              setDraft((p) => ({
                                ...p,
                                binaryCacheEnabled: e.target.checked,
                              }))
                            }
                            className="size-4 accent-fg"
                          />
                        </div>
                      </label>

                      <label className="flex items-center justify-between gap-3">
                        <div>
                          <div className="text-fg">C++ 프리컴파일 헤더 (PCH)</div>
                          <div className="text-[11px] text-fg-faint">
                            {pchStatus ? pchStatus.detail : "확인 중..."}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={draft.cppPchEnabled}
                          onChange={(e) =>
                            setDraft((p) => ({ ...p, cppPchEnabled: e.target.checked }))
                          }
                          className="size-4 accent-fg"
                        />
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-fg-muted">
                          커스텀 clangd 경로 (비워두면 자동)
                        </span>
                        <input
                          type="text"
                          value={draft.clangdPath ?? ""}
                          placeholder="자동 탐색"
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              clangdPath: e.target.value.trim() ? e.target.value : null,
                            }))
                          }
                          className="h-7 rounded border border-border bg-bg px-2 font-mono text-xs text-fg placeholder:text-fg-faint"
                        />
                      </label>
                    </div>
                  </div>
                </details>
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

          {activeTab === "ai" && (
            <AiSettingsTab
              aiSettings={draft.ai}
              aiStatus={aiStatus}
              onChangeSettings={(nextAi) => setDraft((p) => ({ ...p, ai: nextAi }))}
              onRefreshProviders={onRefreshAiProviders}
              onRefreshModels={onRefreshAiModels}
              onLaunchCliLogin={onLaunchAiCliLogin}
              onSetApiKey={onSetAiApiKey}
              onDeleteApiKey={onDeleteAiApiKey}
            />
          )}
        </div>

        <div className="mt-auto flex shrink-0 items-center justify-end gap-2 border-t border-border bg-subtle px-4 py-2.5">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-border px-3 text-xs leading-none text-fg-muted hover:bg-muted hover:text-fg"
          >
            취소
          </button>
          <button
            type="submit"
            className="inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-md bg-accent px-3.5 text-xs font-medium leading-none text-accent-fg hover:opacity-90"
          >
            설정 저장
          </button>
        </div>
      </form>
    </dialog>
  );
}
