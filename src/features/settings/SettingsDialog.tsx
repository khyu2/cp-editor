import { RefreshCw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AppSettings, DetectedToolchains, Language, ThemeMode } from "@/types/ipc";

interface SettingsDialogProps {
  open: boolean;
  settings: AppSettings;
  detectedToolchains: DetectedToolchains | null;
  onClose: () => void;
  onSave: (next: AppSettings) => Promise<void>;
  onAutoDetect: () => Promise<DetectedToolchains>;
}

const LANGUAGES: Language[] = ["cpp", "python", "java"];

export function SettingsDialog({
  open,
  settings,
  detectedToolchains,
  onClose,
  onSave,
  onAutoDetect,
}: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [detecting, setDetecting] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(settings);
    }
  }, [open, settings]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Progressive fallback for browsers lacking <dialog closedby="any"> light-dismiss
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
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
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
      className="cp-dialog m-auto max-h-[85vh] w-[640px] max-w-[92vw] rounded-lg border border-border-strong bg-elevated p-0 text-fg shadow-md"
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
        <h1 id="settings-dialog-title" className="text-sm font-semibold tracking-tight">
          Settings
        </h1>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Close settings"
          className="flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-muted hover:text-fg"
        >
          <X className="size-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="cp-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="divide-y divide-border px-4">
          <section className="py-3.5">
            <h2 className="mb-2.5 text-xs font-medium text-fg-muted">General & Runner</h2>
            <div className="grid grid-cols-2 gap-3 text-xs">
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
            </div>
          </section>

          <section className="py-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <h2 className="text-xs font-medium text-fg-muted">
                Toolchains (C++ / Python / Java)
              </h2>
              <button
                type="button"
                onClick={handleAutoDetect}
                disabled={detecting}
                className="flex h-7 items-center gap-1.5 rounded-md border border-border px-2 text-xs text-fg-muted hover:bg-muted hover:text-fg disabled:opacity-50"
              >
                <RefreshCw className={`size-3 ${detecting ? "animate-spin" : ""}`} />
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
                    <div className="mb-2 flex items-center justify-between">
                      <span className="font-mono font-semibold uppercase text-fg">
                        {lang}
                      </span>
                      {candidates && candidates.length > 0 && (
                        <span className="truncate font-mono text-[11px] text-fg-faint">
                          Detected: {candidates.join(", ")}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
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
        </div>

        <div className="mt-auto flex shrink-0 items-center justify-end gap-2 border-t border-border bg-subtle px-4 py-2.5">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="h-8 rounded-md border border-border px-3 text-xs text-fg-muted hover:bg-muted hover:text-fg"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="h-8 rounded-md bg-accent px-3.5 text-xs font-medium text-accent-fg hover:opacity-90"
          >
            Save Settings
          </button>
        </div>
      </form>
    </dialog>
  );
}
