import {
  BookmarkPlus,
  Database,
  Edit3,
  Eye,
  FileText,
  FolderOutput,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { parseAiMarkdown, tokenizeInline } from "@/features/ai/aiMarkdown";
import type {
  Language,
  ProblemStatus,
  TabSession,
  TagCount,
} from "@/types/ipc";

interface ProblemNotePanelProps {
  tab: TabSession;
  allTags: TagCount[];
  aiStreaming: boolean;
  onUpdateMeta: (patch: {
    title?: string;
    status?: ProblemStatus;
    difficulty?: string | null;
    tags?: string[];
    noteMarkdown?: string;
  }) => void;
  onPromoteScratchpad: (title?: string) => Promise<void>;
  onSwitchLanguage: (lang: Language) => void;
  onSummarizeWithAi: () => void;
  onExportCurrent: () => void;
  onJumpToLine: (line: number) => void;
}

const NOTE_TEMPLATE = `## 접근 아이디어
- 

## 시간·공간 복잡도
- 시간: O()
- 공간: O()

## 실수 및 배운 점
- 
`;

const STATUS_OPTIONS: { value: ProblemStatus; label: string }[] = [
  { value: "todo", label: "미해결" },
  { value: "solving", label: "풀이 중" },
  { value: "solved", label: "해결" },
  { value: "review", label: "복습 필요" },
];

const LANG_ITEMS: { key: Language; label: string }[] = [
  { key: "cpp", label: "C++" },
  { key: "python", label: "Python" },
  { key: "java", label: "Java" },
];

function NotePreview({
  markdown,
  onJumpToLine,
}: {
  markdown: string;
  onJumpToLine: (line: number) => void;
}) {
  if (!markdown.trim()) {
    return (
      <div className="py-8 text-center text-xs text-fg-faint">
        작성된 마크다운 노트가 없습니다. ‘편집’ 모드에서 접근법이나 배운 점을 기록해 보세요.
      </div>
    );
  }

  const blocks = parseAiMarkdown(markdown);
  const renderInline = (text: string) =>
    tokenizeInline(text).map((tok, i) => {
      if (tok.type === "bold") {
        return (
          <strong key={i} className="font-semibold text-fg">
            {tok.text}
          </strong>
        );
      }
      if (tok.type === "code") {
        return (
          <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-fg">
            {tok.text}
          </code>
        );
      }
      if (tok.type === "lineRef") {
        return (
          <button
            key={i}
            type="button"
            onClick={() => onJumpToLine(tok.line)}
            className="mx-0.5 inline-flex items-center rounded border border-border-strong bg-muted px-1 py-0.5 font-mono text-[11px] leading-none text-fg hover:bg-elevated"
          >
            {tok.label}
          </button>
        );
      }
      return <span key={i}>{tok.text}</span>;
    });

  return (
    <div className="space-y-2.5 text-xs leading-relaxed text-fg">
      {blocks.map((block, idx) => {
        if (block.type === "heading") {
          return (
            <h3
              key={idx}
              className={`font-semibold tracking-tight text-fg ${
                block.level <= 2 ? "border-b border-border pb-1 pt-1 text-[13px]" : "pt-1 text-xs"
              }`}
            >
              {renderInline(block.text)}
            </h3>
          );
        }
        if (block.type === "list") {
          const TagEl = block.ordered ? "ol" : "ul";
          return (
            <TagEl
              key={idx}
              className={`space-y-1 pl-4 ${block.ordered ? "list-decimal" : "list-disc"}`}
            >
              {block.items.map((item, j) => (
                <li key={j} className="break-words">
                  {renderInline(item)}
                </li>
              ))}
            </TagEl>
          );
        }
        if (block.type === "code") {
          return (
            <pre
              key={idx}
              className="cp-scroll overflow-auto rounded-md border border-border bg-subtle p-2.5 font-mono text-[11px] text-fg"
            >
              {block.code}
            </pre>
          );
        }
        if (block.type === "testcase") {
          return (
            <div
              key={idx}
              className="rounded-md border border-border bg-subtle p-2 font-mono text-[11px]"
            >
              <div className="text-fg-faint">Input: {block.input}</div>
              <div className="text-fg-faint">Expected: {block.expected}</div>
            </div>
          );
        }
        return (
          <p key={idx} className="whitespace-pre-wrap break-words">
            {renderInline(block.text)}
          </p>
        );
      })}
    </div>
  );
}

export function ProblemNotePanel({
  tab,
  allTags,
  aiStreaming,
  onUpdateMeta,
  onPromoteScratchpad,
  onSwitchLanguage,
  onSummarizeWithAi,
  onExportCurrent,
  onJumpToLine,
}: ProblemNotePanelProps) {
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [tagDraft, setTagDraft] = useState("");
  const [promoteTitle, setPromoteTitle] = useState(tab.title);
  const [promoting, setPromoting] = useState(false);

  useEffect(() => {
    setPromoteTitle(tab.title);
  }, [tab.id, tab.title]);

  const tags = tab.problemTags ?? [];
  const noteText = tab.noteMarkdown ?? "";
  const status = tab.problemStatus ?? "todo";
  const isSavedProblem = Boolean(tab.problemId);

  const addTag = (raw: string) => {
    const cleaned = raw.trim().replace(/^#+/, "").trim();
    if (!cleaned) return;
    if (tags.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
      setTagDraft("");
      return;
    }
    onUpdateMeta({ tags: [...tags, cleaned] });
    setTagDraft("");
  };

  const removeTag = (target: string) => {
    onUpdateMeta({ tags: tags.filter((t) => t !== target) });
  };

  const handleInsertTemplate = () => {
    const trimmed = noteText.trimEnd();
    const next = trimmed ? `${trimmed}\n\n${NOTE_TEMPLATE}` : NOTE_TEMPLATE;
    onUpdateMeta({ noteMarkdown: next });
    setMode("edit");
  };

  const handlePromote = async () => {
    setPromoting(true);
    try {
      await onPromoteScratchpad(promoteTitle);
    } finally {
      setPromoting(false);
    }
  };

  const suggestedTags = allTags
    .map((t) => t.tag)
    .filter((t) => !tags.some((ex) => ex.toLowerCase() === t.toLowerCase()))
    .slice(0, 6);

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      {/* Promote scratchpad banner when not yet stored in SQLite */}
      {!isSavedProblem && (
        <div className="shrink-0 border-b border-border bg-subtle/60 px-3 py-2 text-xs">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-fg">
            <Database className="size-3.5 shrink-0 text-fg-muted" />
            <span>임시 스크래치패드 — SQLite 문제 노트에 저장하면 멀티언어·검색·내보내기가 활성화됩니다.</span>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={promoteTitle}
              onChange={(e) => setPromoteTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handlePromote();
                }
              }}
              placeholder="문제 제목 입력 (예: BOJ 1920 수 찾기)"
              className="h-7 flex-1 rounded border border-border bg-bg px-2 text-xs text-fg focus:border-border-strong focus:outline-none"
            />
            <button
              type="button"
              disabled={promoting}
              onClick={() => void handlePromote()}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded bg-accent px-2.5 text-[11px] font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
            >
              <BookmarkPlus className="size-3 shrink-0" />
              <span>{promoting ? "저장 중..." : "노트에 저장"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Problem metadata header (status, difficulty, languages, tags) */}
      <div className="shrink-0 space-y-2 border-b border-border bg-subtle/30 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {isSavedProblem && (
            <input
              type="text"
              aria-label="문제 제목"
              value={tab.title}
              onChange={(e) => onUpdateMeta({ title: e.target.value })}
              className="h-7 min-w-[140px] flex-1 rounded border border-transparent bg-transparent px-1.5 text-xs font-medium text-fg hover:border-border focus:border-border-strong focus:bg-bg focus:outline-none"
            />
          )}

          <select
            aria-label="풀이 상태"
            value={status}
            onChange={(e) => onUpdateMeta({ status: e.target.value as ProblemStatus })}
            className="h-7 rounded border border-border bg-bg px-2 text-[11px] text-fg focus:border-border-strong focus:outline-none"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <input
            type="text"
            aria-label="난이도"
            value={tab.problemDifficulty ?? ""}
            onChange={(e) =>
              onUpdateMeta({ difficulty: e.target.value.trim() ? e.target.value : null })
            }
            placeholder="난이도 (예: Silver I)"
            className="h-7 w-28 rounded border border-border bg-bg px-2 text-[11px] text-fg placeholder:text-fg-faint focus:border-border-strong focus:outline-none"
          />
        </div>

        {/* Multi-language solution switcher pills */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {LANG_ITEMS.map((item) => {
              const isCurrent = tab.language === item.key;
              const hasCode = Boolean(
                tab.codeByLanguage?.[item.key]?.trim().length,
              );
              const verdict = tab.solutionVerdicts?.[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSwitchLanguage(item.key)}
                  title={`${item.label} 풀이로 전환`}
                  className={`inline-flex h-6 items-center gap-1 rounded border px-2 font-mono text-[10px] transition-colors ${
                    isCurrent
                      ? "border-border-strong bg-muted font-semibold text-fg"
                      : hasCode
                        ? "border-border bg-bg text-fg-muted hover:text-fg"
                        : "border-transparent bg-transparent text-fg-faint hover:border-border hover:text-fg-muted"
                  }`}
                >
                  <span
                    className={`size-1.5 rounded-full ${
                      verdict === "AC"
                        ? "bg-ac"
                        : verdict
                          ? "bg-wa"
                          : hasCode
                            ? "bg-fg-muted"
                            : "bg-border-strong"
                    }`}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {isSavedProblem && (
            <button
              type="button"
              onClick={onExportCurrent}
              title="이 문제의 소스 파일들과 note.md를 폴더로 내보내기"
              className="inline-flex h-6 items-center gap-1 rounded border border-border bg-bg px-2 text-[11px] text-fg-muted hover:bg-muted hover:text-fg"
            >
              <FolderOutput className="size-3 shrink-0" />
              <span>폴더 내보내기</span>
            </button>
          )}
        </div>

        {/* Tags editor */}
        <div className="flex flex-wrap items-center gap-1">
          <Tag className="size-3 shrink-0 text-fg-faint" />
          {tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex h-5 items-center gap-1 rounded border border-border bg-bg px-1.5 text-[10px] text-fg"
            >
              <span>#{tag}</span>
              <button
                type="button"
                onClick={() => removeTag(tag)}
                aria-label={`Remove tag ${tag}`}
                className="text-fg-faint hover:text-wa"
              >
                <X className="size-2.5" />
              </button>
            </span>
          ))}
          <input
            type="text"
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                addTag(tagDraft);
              }
            }}
            onBlur={() => {
              if (tagDraft.trim()) addTag(tagDraft);
            }}
            placeholder="+ 태그 입력 후 Enter"
            className="h-5 w-28 bg-transparent px-1 text-[11px] text-fg placeholder:text-fg-faint focus:outline-none"
          />
          {suggestedTags.length > 0 && tagDraft.trim() === "" && tags.length < 4 && (
            <div className="flex flex-wrap items-center gap-1">
              {suggestedTags.slice(0, 3).map((sug) => (
                <button
                  key={sug}
                  type="button"
                  onClick={() => addTag(sug)}
                  className="h-5 rounded border border-dashed border-border px-1.5 text-[10px] text-fg-faint hover:border-border-strong hover:text-fg-muted"
                >
                  +{sug}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Note toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-subtle/60 px-3 py-1.5 text-[11px]">
        <div className="inline-flex overflow-hidden rounded border border-border bg-bg">
          <button
            type="button"
            onClick={() => setMode("edit")}
            className={`inline-flex h-6 items-center gap-1 px-2 text-[11px] transition-colors ${
              mode === "edit"
                ? "bg-muted font-medium text-fg"
                : "text-fg-muted hover:text-fg"
            }`}
          >
            <Edit3 className="size-3 shrink-0" />
            <span>편집</span>
          </button>
          <button
            type="button"
            onClick={() => setMode("preview")}
            className={`inline-flex h-6 items-center gap-1 border-l border-border px-2 text-[11px] transition-colors ${
              mode === "preview"
                ? "bg-muted font-medium text-fg"
                : "text-fg-muted hover:text-fg"
            }`}
          >
            <Eye className="size-3 shrink-0" />
            <span>미리보기</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleInsertTemplate}
            title="접근 아이디어 · 복잡도 · 실수 기본 마크다운 골격 삽입"
            className="inline-flex h-6 items-center gap-1 rounded border border-border bg-bg px-2 text-[11px] text-fg-muted hover:bg-muted hover:text-fg"
          >
            <FileText className="size-3 shrink-0" />
            <span>기본 템플릿</span>
          </button>

          <button
            type="button"
            disabled={aiStreaming}
            onClick={onSummarizeWithAi}
            title="현재 풀이·대화를 AI로 간결히 요약해 노트에 추가"
            className="inline-flex h-6 items-center gap-1 rounded border border-border bg-bg px-2 text-[11px] text-fg-muted hover:bg-muted hover:text-fg disabled:opacity-40"
          >
            <Sparkles className="size-3 shrink-0 text-tle" />
            <span>{aiStreaming ? "요약 중..." : "AI 요약 초안"}</span>
          </button>
        </div>
      </div>

      {/* Markdown editor / preview body */}
      <div className="cp-scroll min-h-0 flex-1 overflow-y-auto p-3">
        {mode === "edit" ? (
          <textarea
            value={noteText}
            onChange={(e) => onUpdateMeta({ noteMarkdown: e.target.value })}
            placeholder={`마크다운으로 풀이 접근법·복잡도·실수한 점을 자유롭게 정리하세요.\n\`Line 14\`처럼 줄 번호를 적으면 미리보기에서 클릭해 해당 줄로 바로 이동할 수 있습니다.`}
            spellCheck={false}
            className="cp-scroll h-full min-h-[260px] w-full resize-none bg-transparent font-mono text-xs leading-relaxed text-fg placeholder:text-fg-faint focus:outline-none"
          />
        ) : (
          <NotePreview markdown={noteText} onJumpToLine={onJumpToLine} />
        )}
      </div>
    </div>
  );
}
