import { Save, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import type { CodeSnippet } from "@/types/ipc";

interface SnippetsTabProps {
  snippets: CodeSnippet[];
  rawFiles: Record<string, string>;
  onSaveFile: (fileKey: string, rawJsonc: string) => Promise<boolean>;
  onImportFile: (targetKey: string) => Promise<void>;
}

const BUCKETS = [
  { key: "cpp", label: "C++" },
  { key: "python", label: "Python" },
  { key: "java", label: "Java" },
  { key: "global", label: "Global" },
] as const;

export function SnippetsTab({
  snippets,
  rawFiles,
  onSaveFile,
  onImportFile,
}: SnippetsTabProps) {
  const [bucket, setBucket] = useState<string>("cpp");
  const [draft, setDraft] = useState<string>(rawFiles.cpp ?? "{\n}\n");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(rawFiles[bucket] ?? "{\n}\n");
  }, [bucket, rawFiles]);

  const bucketSnippets = snippets.filter((s) =>
    bucket === "global"
      ? s.scope.length === 3
      : s.scope.includes(bucket as "cpp" | "python" | "java"),
  );

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveFile(bucket, draft);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 py-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {BUCKETS.map((b) => (
            <button
              key={b.key}
              type="button"
              onClick={() => setBucket(b.key)}
              className={`inline-flex h-7 shrink-0 items-center justify-center whitespace-nowrap rounded-md border px-2.5 text-xs font-medium leading-none transition-colors ${
                bucket === b.key
                  ? "border-border-strong bg-muted text-fg"
                  : "border-border bg-transparent text-fg-muted hover:text-fg"
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void onImportFile(bucket)}
            className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border px-2.5 text-xs leading-none text-fg-muted hover:bg-muted hover:text-fg"
          >
            <Upload className="size-3 shrink-0" />
            <span>Import .code-snippets</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border-strong bg-muted px-2.5 text-xs font-medium leading-none text-fg hover:bg-subtle disabled:opacity-50"
          >
            <Save className="size-3 shrink-0" />
            <span>Apply JSON</span>
          </button>
        </div>
      </div>

      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={12}
        spellCheck={false}
        className="cp-scroll w-full resize-y rounded-md border border-border bg-bg p-2.5 font-mono text-xs leading-relaxed text-fg focus:border-border-strong focus:outline-none"
      />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-faint">
        <span className="font-mono tabular-nums text-fg-muted">
          Active ({bucketSnippets.length}):
        </span>
        {bucketSnippets.slice(0, 12).map((s) => (
          <span key={`${s.name}-${s.prefixes[0]}`} className="font-mono">
            {s.prefixes[0]}
          </span>
        ))}
        {bucketSnippets.length === 0 && <span>등록된 스니펫 없음</span>}
      </div>
    </div>
  );
}
