import { Code2, Plus, Save, Trash2, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import {
  type EditableSnippet,
  parseSnippetFile,
  serializeSnippetFile,
} from "@/features/settings/snippetJson";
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
  { key: "global", label: "공통" },
] as const;

export function SnippetsTab({
  rawFiles,
  onSaveFile,
  onImportFile,
}: SnippetsTabProps) {
  const [bucket, setBucket] = useState<string>("cpp");
  const [items, setItems] = useState<EditableSnippet[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [prefixInput, setPrefixInput] = useState<string>("");
  const [jsonMode, setJsonMode] = useState(false);
  const [rawDraft, setRawDraft] = useState<string>("{\n}\n");
  const [parseError, setParseError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const raw = rawFiles[bucket] ?? "{\n}\n";
    setRawDraft(raw);
    const parsed = parseSnippetFile(raw);
    setItems(parsed.items);
    setParseError(parsed.error);
    setSelectedId(parsed.items[0]?.id ?? null);
    setDirty(false);
    if (parsed.error) {
      setJsonMode(true);
    }
  }, [bucket, rawFiles]);

  const selected = items.find((item) => item.id === selectedId) ?? null;

  useEffect(() => {
    setPrefixInput(selected ? selected.prefixes.join(", ") : "");
  }, [selected?.id]);

  const updateSelected = (patch: Partial<EditableSnippet>) => {
    if (!selected) return;
    setItems((prev) =>
      prev.map((it) => (it.id === selected.id ? { ...it, ...patch } : it)),
    );
    setDirty(true);
  };

  const handleAddSnippet = () => {
    const next: EditableSnippet = {
      id: `snip-new-${Date.now()}`,
      name: "새 스니펫",
      prefixes: ["mysnip"],
      description: "",
      body: "$0",
    };
    setItems((prev) => [...prev, next]);
    setSelectedId(next.id);
    setJsonMode(false);
    setDirty(true);
  };

  const handleDeleteSnippet = (id: string) => {
    setItems((prev) => {
      const next = prev.filter((it) => it.id !== id);
      if (selectedId === id) {
        setSelectedId(next[0]?.id ?? null);
      }
      return next;
    });
    setDirty(true);
  };

  const handleToggleJsonMode = () => {
    if (!jsonMode) {
      setRawDraft(serializeSnippetFile(items));
      setJsonMode(true);
    } else {
      const parsed = parseSnippetFile(rawDraft);
      if (parsed.error) {
        setParseError(parsed.error);
        return;
      }
      setParseError(null);
      setItems(parsed.items);
      setSelectedId(parsed.items[0]?.id ?? null);
      setJsonMode(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = jsonMode ? rawDraft : serializeSnippetFile(items);
      const ok = await onSaveFile(bucket, payload);
      if (ok) {
        setDirty(false);
        setParseError(null);
      }
    } finally {
      setSaving(false);
    }
  };

  const canSaveForm =
    jsonMode ||
    items.every((it) => it.prefixes.some((p) => p.trim().length > 0));

  return (
    <div className="space-y-3 py-3.5 text-xs">
      {/* Top bucket switcher & actions */}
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
          {!jsonMode && (
            <button
              type="button"
              onClick={handleAddSnippet}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border-strong bg-bg px-2.5 text-xs font-medium text-fg hover:bg-muted"
            >
              <Plus className="size-3.5 shrink-0" />
              <span>추가</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void onImportFile(bucket)}
            title="VS Code .code-snippets 파일 가져오기"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] text-fg-muted hover:bg-muted hover:text-fg"
          >
            <Upload className="size-3 shrink-0" />
            <span>가져오기</span>
          </button>
          <button
            type="button"
            onClick={handleToggleJsonMode}
            title="고급 사용자용 JSON 직접 편집 전환"
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] transition-colors ${
              jsonMode
                ? "border-border-strong bg-muted text-fg"
                : "border-border text-fg-faint hover:bg-muted hover:text-fg"
            }`}
          >
            <Code2 className="size-3 shrink-0" />
            <span>{jsonMode ? "폼으로 보기" : "JSON"}</span>
          </button>
          <button
            type="button"
            disabled={saving || !canSaveForm || !dirty}
            onClick={() => void handleSave()}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-accent px-2.5 text-xs font-medium text-accent-fg hover:opacity-90 disabled:opacity-40"
          >
            <Save className="size-3 shrink-0" />
            <span>{saving ? "저장 중..." : "스니펫 저장"}</span>
          </button>
        </div>
      </div>

      {parseError && (
        <div className="rounded-md border border-wa/50 bg-wa/10 px-2.5 py-1.5 text-[11px] text-wa">
          JSON 구문 오류: {parseError}
        </div>
      )}

      {jsonMode ? (
        <textarea
          value={rawDraft}
          onChange={(e) => {
            setRawDraft(e.target.value);
            setDirty(true);
          }}
          rows={13}
          spellCheck={false}
          className="cp-scroll w-full resize-y rounded-md border border-border bg-bg p-2.5 font-mono text-xs leading-relaxed text-fg focus:border-border-strong focus:outline-none"
        />
      ) : (
        <div className="grid min-h-[300px] grid-cols-1 gap-3 sm:grid-cols-[190px_1fr]">
          {/* Left: Snippet list */}
          <div className="cp-scroll flex max-h-[340px] flex-col gap-1 overflow-y-auto rounded-md border border-border bg-subtle/40 p-1.5">
            {items.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 py-8 text-center text-[11px] text-fg-faint">
                <span>등록된 스니펫이 없습니다</span>
                <button
                  type="button"
                  onClick={handleAddSnippet}
                  className="inline-flex h-6 items-center gap-1 rounded border border-border bg-bg px-2 text-fg hover:bg-muted"
                >
                  <Plus className="size-3" />
                  <span>첫 스니펫 만들기</span>
                </button>
              </div>
            ) : (
              items.map((item) => {
                const isSelected = item.id === selected?.id;
                return (
                  <div
                    key={item.id}
                    onClick={() => setSelectedId(item.id)}
                    className={`group flex cursor-pointer items-center justify-between gap-1.5 rounded px-2 py-1.5 transition-colors ${
                      isSelected
                        ? "bg-muted text-fg"
                        : "text-fg-muted hover:bg-bg/70 hover:text-fg"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-[11px] font-medium text-fg">
                        {item.prefixes[0] || "(단축어 없음)"}
                      </div>
                      <div className="truncate text-[10px] text-fg-faint">
                        {item.name || "이름 없음"}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteSnippet(item.id);
                      }}
                      title="스니펫 삭제"
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-faint opacity-0 transition-opacity hover:bg-bg hover:text-wa group-hover:opacity-100"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Right: Visual editor form */}
          <div className="rounded-md border border-border bg-bg p-3">
            {!selected ? (
              <div className="flex h-full items-center justify-center text-[11px] text-fg-faint">
                좌측에서 스니펫을 선택하거나 ‘추가’ 버튼을 눌러 새 스니펫을 만드세요.
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-fg-muted">스니펫 이름</span>
                    <input
                      type="text"
                      value={selected.name}
                      onChange={(e) => updateSelected({ name: e.target.value })}
                      placeholder="예: Fast I/O"
                      className="h-7 rounded border border-border bg-subtle px-2 text-xs text-fg focus:border-border-strong focus:outline-none"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-fg-muted">
                      단축어 (쉼표로 여러 개 가능)
                    </span>
                    <input
                      type="text"
                      value={prefixInput}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setPrefixInput(raw);
                        updateSelected({
                          prefixes: raw
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        });
                      }}
                      placeholder="예: fastio, fio"
                      className="h-7 rounded border border-border bg-subtle px-2 font-mono text-xs text-fg focus:border-border-strong focus:outline-none"
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-fg-muted">설명 (선택)</span>
                  <input
                    type="text"
                    value={selected.description}
                    onChange={(e) => updateSelected({ description: e.target.value })}
                    placeholder="자동완성 목록에 함께 표시되는 간단한 설명"
                    className="h-7 rounded border border-border bg-subtle px-2 text-xs text-fg placeholder:text-fg-faint focus:border-border-strong focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-fg-muted">코드 본문</span>
                    <span className="font-mono text-[10px] text-fg-faint">
                      $1, $2 탭 이동 · $0 최종 커서
                    </span>
                  </div>
                  <textarea
                    value={selected.body}
                    onChange={(e) => updateSelected({ body: e.target.value })}
                    rows={8}
                    spellCheck={false}
                    placeholder="에디터에 삽입될 코드를 그대로 입력하세요..."
                    className="cp-scroll w-full resize-y rounded border border-border bg-subtle p-2 font-mono text-xs leading-relaxed text-fg placeholder:text-fg-faint focus:border-border-strong focus:outline-none"
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
