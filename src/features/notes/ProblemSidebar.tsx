import {
  FileText,
  FolderOutput,
  PanelLeftClose,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import type {
  Language,
  ProblemListFilter,
  ProblemPlatform,
  ProblemStatus,
  ProblemSummary,
  TagCount,
} from "@/types/ipc";

interface ProblemSidebarProps {
  problems: ProblemSummary[];
  allTags: TagCount[];
  filter: ProblemListFilter;
  loading: boolean;
  activeProblemId: string | null;
  onFilterChange: (patch: Partial<ProblemListFilter>) => void;
  onOpenProblem: (problemId: string) => void;
  onCreateProblem: (input: { title: string; url?: string }) => Promise<void>;
  onDeleteProblem: (problemId: string) => Promise<void>;
  onExportProblems: (problemIds?: string[]) => Promise<void>;
  onClose: () => void;
}

const STATUS_FILTERS: { value: ProblemStatus | null; label: string }[] = [
  { value: null, label: "전체" },
  { value: "todo", label: "미해결" },
  { value: "solving", label: "풀이중" },
  { value: "solved", label: "해결" },
  { value: "review", label: "복습" },
];

function statusDotClass(status: ProblemStatus): string {
  switch (status) {
    case "solved":
      return "bg-ac";
    case "review":
      return "bg-tle";
    case "solving":
      return "bg-fg-muted";
    default:
      return "bg-border-strong";
  }
}

function platformShort(platform: ProblemPlatform): string {
  switch (platform) {
    case "boj":
      return "BOJ";
    case "codeforces":
      return "CF";
    case "atcoder":
      return "ATC";
    case "programmers":
      return "PGS";
    case "leetcode":
      return "LC";
    default:
      return "NOTE";
  }
}

function langShort(lang: Language): string {
  switch (lang) {
    case "cpp":
      return "C++";
    case "python":
      return "Py";
    case "java":
      return "Java";
  }
}

export function ProblemSidebar({
  problems,
  allTags,
  filter,
  loading,
  activeProblemId,
  onFilterChange,
  onOpenProblem,
  onCreateProblem,
  onDeleteProblem,
  onExportProblems,
  onClose,
}: ProblemSidebarProps) {
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const handleCreate = async () => {
    const title = newTitle.trim();
    if (!title) return;
    await onCreateProblem({ title, url: newUrl.trim() || undefined });
    setNewTitle("");
    setNewUrl("");
    setCreating(false);
  };

  return (
    <aside className="flex h-full w-[256px] shrink-0 flex-col border-r border-border bg-subtle/40 text-xs">
      {/* Sidebar header */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-1 border-b border-border bg-subtle px-2.5">
        <div className="flex items-center gap-1.5 font-medium text-fg">
          <span>문제 노트</span>
          <span className="font-mono text-[10px] tabular-nums text-fg-faint">
            {problems.length}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            title="새 문제 노트 추가"
            className="inline-flex h-6 items-center gap-1 rounded border border-border bg-bg px-1.5 text-[11px] text-fg hover:bg-muted"
          >
            <Plus className="size-3 shrink-0" />
            <span>새 문제</span>
          </button>
          <button
            type="button"
            disabled={problems.length === 0}
            onClick={() => void onExportProblems()}
            title="현재 목록의 모든 문제 노트를 폴더로 일괄 내보내기"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-muted hover:text-fg disabled:opacity-40"
          >
            <FolderOutput className="size-3.5 shrink-0" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="사이드바 접기 (Ctrl+B)"
            aria-label="사이드바 접기"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-muted hover:text-fg"
          >
            <PanelLeftClose className="size-3.5 shrink-0" />
          </button>
        </div>
      </div>

      {/* Inline New Problem creation form */}
      {creating && (
        <div className="shrink-0 space-y-1.5 border-b border-border bg-bg p-2.5">
          <input
            type="text"
            autoFocus
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleCreate();
              } else if (e.key === "Escape") {
                setCreating(false);
              }
            }}
            placeholder="문제 제목 (예: BOJ 1920 수 찾기)"
            className="h-7 w-full rounded border border-border bg-subtle px-2 text-xs text-fg placeholder:text-fg-faint focus:border-border-strong focus:outline-none"
          />
          <input
            type="text"
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleCreate();
              }
            }}
            placeholder="문제 URL (선택)"
            className="h-7 w-full rounded border border-border bg-subtle px-2 font-mono text-[11px] text-fg placeholder:text-fg-faint focus:border-border-strong focus:outline-none"
          />
          <div className="flex justify-end gap-1">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="h-6 rounded border border-border px-2 text-[11px] text-fg-muted hover:text-fg"
            >
              취소
            </button>
            <button
              type="button"
              disabled={!newTitle.trim()}
              onClick={() => void handleCreate()}
              className="h-6 rounded bg-accent px-2.5 text-[11px] font-medium text-accent-fg hover:opacity-90 disabled:opacity-40"
            >
              생성
            </button>
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <div className="shrink-0 space-y-2 border-b border-border p-2">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2 size-3 text-fg-faint" />
          <input
            type="text"
            value={filter.query ?? ""}
            onChange={(e) => onFilterChange({ query: e.target.value || null })}
            placeholder="제목 · 태그 · 노트 · 코드 검색..."
            className="h-7 w-full rounded border border-border bg-bg pl-7 pr-6 text-[11px] text-fg placeholder:text-fg-faint focus:border-border-strong focus:outline-none"
          />
          {filter.query && (
            <button
              type="button"
              onClick={() => onFilterChange({ query: null })}
              aria-label="검색어 지우기"
              className="absolute right-1.5 text-fg-faint hover:text-fg"
            >
              <X className="size-3" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1">
          {STATUS_FILTERS.map((sf) => {
            const active = (filter.status ?? null) === sf.value;
            return (
              <button
                key={sf.label}
                type="button"
                onClick={() => onFilterChange({ status: sf.value })}
                className={`h-5 rounded border px-1.5 text-[10px] transition-colors ${
                  active
                    ? "border-border-strong bg-muted font-medium text-fg"
                    : "border-transparent text-fg-muted hover:border-border hover:text-fg"
                }`}
              >
                {sf.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {allTags.length > 0 && (
            <select
              aria-label="태그 필터"
              value={filter.tag ?? ""}
              onChange={(e) => onFilterChange({ tag: e.target.value || null })}
              className="h-6 min-w-0 flex-1 rounded border border-border bg-bg px-1.5 text-[10px] text-fg-muted focus:border-border-strong focus:outline-none"
            >
              <option value="">모든 태그</option>
              {allTags.map((t) => (
                <option key={t.tag} value={t.tag}>
                  #{t.tag} ({t.count})
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="언어 필터"
            value={filter.language ?? ""}
            onChange={(e) =>
              onFilterChange({ language: (e.target.value || null) as Language | null })
            }
            className="h-6 rounded border border-border bg-bg px-1.5 font-mono text-[10px] text-fg-muted focus:border-border-strong focus:outline-none"
          >
            <option value="">언어 전체</option>
            <option value="cpp">C++</option>
            <option value="python">Python</option>
            <option value="java">Java</option>
          </select>
        </div>
      </div>

      {/* Problem list */}
      <div className="cp-scroll min-h-0 flex-1 divide-y divide-border/70 overflow-y-auto">
        {loading && problems.length === 0 ? (
          <div className="p-4 text-center text-[11px] text-fg-faint">불러오는 중...</div>
        ) : problems.length === 0 ? (
          <div className="space-y-2 p-4 text-center text-[11px] leading-relaxed text-fg-faint">
            <p>저장된 문제 노트가 없습니다.</p>
            <p>Competitive Companion으로 문제를 받거나 ‘새 문제’를 만들어 시작하세요.</p>
          </div>
        ) : (
          problems.map((p) => {
            const isActive = p.id === activeProblemId;
            const confirming = confirmDeleteId === p.id;
            return (
              <div
                key={p.id}
                onClick={() => onOpenProblem(p.id)}
                className={`group cursor-pointer px-2.5 py-2 transition-colors ${
                  isActive ? "bg-muted/80" : "hover:bg-bg/70"
                }`}
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={`mt-0.5 size-1.5 shrink-0 rounded-full ${statusDotClass(
                        p.status,
                      )}`}
                    />
                    <span
                      className={`truncate text-xs ${
                        isActive ? "font-semibold text-fg" : "font-medium text-fg"
                      }`}
                      title={p.title}
                    >
                      {p.title}
                    </span>
                  </div>

                  {!confirming ? (
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onExportProblems([p.id]);
                        }}
                        title="폴더로 내보내기"
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-fg-faint hover:bg-muted hover:text-fg"
                      >
                        <FolderOutput className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteId(p.id);
                        }}
                        title="문제 노트 삭제"
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-fg-faint hover:bg-muted hover:text-wa"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  ) : (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex shrink-0 items-center gap-1"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          void onDeleteProblem(p.id);
                        }}
                        className="rounded bg-wa/20 px-1.5 py-0.5 text-[10px] font-medium text-wa hover:bg-wa/30"
                      >
                        삭제
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded px-1 py-0.5 text-[10px] text-fg-muted hover:text-fg"
                      >
                        취소
                      </button>
                    </div>
                  )}
                </div>

                {/* Metadata row: platform, difficulty, languages, note badge */}
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-fg-faint">
                  <span className="font-mono uppercase">{platformShort(p.platform)}</span>
                  {p.difficulty && <span className="truncate">{p.difficulty}</span>}
                  {p.languages.length > 0 && (
                    <span className="inline-flex items-center gap-1 font-mono">
                      {p.languages.map((lang) => (
                        <span
                          key={lang}
                          className={`rounded border px-1 leading-tight ${
                            p.solutionVerdicts[lang] === "AC"
                              ? "border-ac/40 bg-ac/10 text-ac"
                              : "border-border bg-bg text-fg-muted"
                          }`}
                        >
                          {langShort(lang)}
                        </span>
                      ))}
                    </span>
                  )}
                  {p.hasNote && (
                    <span title="마크다운 노트 있음" className="inline-flex items-center text-fg-muted">
                      <FileText className="size-2.5" />
                    </span>
                  )}
                </div>

                {p.tags.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {p.tags.slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        className="rounded bg-bg px-1 py-0.5 text-[10px] leading-none text-fg-muted"
                      >
                        #{tag}
                      </span>
                    ))}
                    {p.tags.length > 3 && (
                      <span className="text-[10px] text-fg-faint">+{p.tags.length - 3}</span>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
