import { BookmarkPlus, Check, Copy, Plus, Sparkles } from "lucide-react";
import { useState } from "react";
import {
  type CounterexampleBlock,
  parseAiMarkdown,
  tokenizeInline,
} from "@/features/ai/aiMarkdown";
import type { AiActionKind, AiChatMessage } from "@/types/ipc";

interface AiMessageViewProps {
  message: AiChatMessage;
  isStreaming: boolean;
  onJumpToLine: (line: number) => void;
  onAddTestCase: (input: string, expected: string) => void;
  onAppendToNote?: (content: string) => void;
}

function actionLabel(action: AiActionKind, hintLevel?: number | null): string {
  switch (action) {
    case "explain_syntax_error":
      return "문법/오류 설명";
    case "problem_hint":
      return `힌트 L${hintLevel ?? 1}`;
    case "debug_failure":
      return "실패 디버깅";
    case "review_code":
      return "코드 리뷰";
    case "reveal_solution":
      return "정답 예시";
    case "summarize_note":
      return "노트 요약";
    case "free_chat":
      return "질문";
  }
}

function InlineText({
  text,
  onJumpToLine,
}: {
  text: string;
  onJumpToLine: (line: number) => void;
}) {
  const tokens = tokenizeInline(text);
  return (
    <>
      {tokens.map((tok, idx) => {
        if (tok.type === "bold") {
          return (
            <strong key={idx} className="font-semibold text-fg">
              {tok.text}
            </strong>
          );
        }
        if (tok.type === "code") {
          return (
            <code
              key={idx}
              className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-fg"
            >
              {tok.text}
            </code>
          );
        }
        if (tok.type === "lineRef") {
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onJumpToLine(tok.line)}
              title={`${tok.line}번째 줄로 이동`}
              className="mx-0.5 inline-flex items-center rounded border border-border-strong bg-muted px-1 py-0.5 font-mono text-[11px] leading-none text-fg transition-colors hover:bg-elevated"
            >
              {tok.label}
            </button>
          );
        }
        return <span key={idx}>{tok.text}</span>;
      })}
    </>
  );
}

function CounterexampleCard({
  block,
  onAdd,
}: {
  block: CounterexampleBlock;
  onAdd: (input: string, expected: string) => void;
}) {
  const [added, setAdded] = useState(false);

  return (
    <div className="my-2 rounded-md border border-border-strong bg-subtle">
      <div className="flex items-center justify-between gap-2 border-b border-border px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-fg">
          <Sparkles className="size-3 shrink-0 text-tle" />
          <span>반례 / 엣지 테스트케이스</span>
        </div>
        <button
          type="button"
          onClick={() => {
            onAdd(block.input, block.expected);
            setAdded(true);
          }}
          className={`inline-flex h-6 shrink-0 items-center gap-1 rounded border px-2 text-[11px] font-medium leading-none transition-colors ${
            added
              ? "border-ac/50 bg-ac/10 text-ac"
              : "border-border-strong bg-bg text-fg hover:bg-muted"
          }`}
        >
          {added ? (
            <>
              <Check className="size-3 shrink-0" />
              <span>추가됨</span>
            </>
          ) : (
            <>
              <Plus className="size-3 shrink-0" />
              <span>테스트케이스 추가</span>
            </>
          )}
        </button>
      </div>
      {block.reason && (
        <div className="border-b border-border px-2.5 py-1.5 text-[11px] text-fg-muted">
          {block.reason}
        </div>
      )}
      <div className="grid grid-cols-1 gap-2 p-2.5 sm:grid-cols-2">
        <div className="min-w-0">
          <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-fg-faint">
            Input
          </div>
          <pre className="cp-scroll m-0 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded border border-border bg-bg p-1.5 font-mono text-[11px] text-fg">
            {block.input || "(empty)"}
          </pre>
        </div>
        <div className="min-w-0">
          <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-fg-faint">
            Expected
          </div>
          <pre className="cp-scroll m-0 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded border border-border bg-bg p-1.5 font-mono text-[11px] text-fg">
            {block.expected || "(empty)"}
          </pre>
        </div>
      </div>
    </div>
  );
}

function CodeBlockView({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(code).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      });
    }
  };

  return (
    <div className="my-2 overflow-hidden rounded-md border border-border bg-subtle">
      <div className="flex items-center justify-between border-b border-border px-2.5 py-1 text-[10px] text-fg-faint">
        <span className="font-mono uppercase">{language || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-fg-muted hover:bg-muted hover:text-fg"
        >
          {copied ? <Check className="size-3 text-ac" /> : <Copy className="size-3" />}
          <span>{copied ? "복사됨" : "복사"}</span>
        </button>
      </div>
      <pre className="cp-scroll m-0 max-h-72 overflow-auto p-2.5 font-mono text-[11px] leading-relaxed text-fg">
        {code}
      </pre>
    </div>
  );
}

export function AiMessageView({
  message,
  isStreaming,
  onJumpToLine,
  onAddTestCase,
  onAppendToNote,
}: AiMessageViewProps) {
  const [pinned, setPinned] = useState(false);

  if (message.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1">
        <div className="max-w-[90%] rounded-lg border border-border-strong bg-muted px-3 py-2 text-xs leading-relaxed text-fg">
          <div className="mb-1 flex items-center gap-1.5 text-[10px] font-medium text-fg-faint">
            <span>{actionLabel(message.action, message.hintLevel)}</span>
          </div>
          <div className="whitespace-pre-wrap break-words">{message.content}</div>
        </div>
      </div>
    );
  }

  const blocks = parseAiMarkdown(message.content);

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 text-[10px] text-fg-faint">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="font-medium text-fg-muted">AI Tutor</span>
          {message.providerLabel && (
            <>
              <span>·</span>
              <span className="truncate font-mono">{message.providerLabel}</span>
            </>
          )}
          {isStreaming && (
            <span className="inline-flex items-center gap-1 text-tle">
              <span className="size-1.5 animate-pulse rounded-full bg-tle" />
              <span>응답 생성 중...</span>
            </span>
          )}
        </div>
        {!isStreaming && onAppendToNote && message.content.trim().length > 0 && (
          <button
            type="button"
            onClick={() => {
              onAppendToNote(message.content);
              setPinned(true);
              setTimeout(() => setPinned(false), 1800);
            }}
            title="추가 토큰 없이 이 답변을 문제 노트에 덧붙이기"
            className="inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[10px] text-fg-muted transition-colors hover:bg-muted hover:text-fg"
          >
            {pinned ? (
              <>
                <Check className="size-2.5 text-ac" />
                <span className="text-ac">노트에 추가됨</span>
              </>
            ) : (
              <>
                <BookmarkPlus className="size-2.5" />
                <span>노트에 추가</span>
              </>
            )}
          </button>
        )}
      </div>

      <div className="rounded-lg border border-border bg-bg px-3 py-2.5 text-xs leading-relaxed text-fg">
        {message.content.length === 0 && isStreaming ? (
          <div className="flex items-center gap-2 py-1 text-fg-muted">
            <span className="size-1.5 animate-pulse rounded-full bg-fg-muted" />
            <span>컨텍스트를 분석하고 있습니다...</span>
          </div>
        ) : (
          <div className="space-y-2">
            {blocks.map((block, idx) => {
              if (block.type === "testcase") {
                return (
                  <CounterexampleCard
                    key={idx}
                    block={block}
                    onAdd={onAddTestCase}
                  />
                );
              }
              if (block.type === "code") {
                return (
                  <CodeBlockView
                    key={idx}
                    language={block.language}
                    code={block.code}
                  />
                );
              }
              if (block.type === "heading") {
                return (
                  <h4
                    key={idx}
                    className="pt-1 text-xs font-semibold tracking-tight text-fg"
                  >
                    <InlineText text={block.text} onJumpToLine={onJumpToLine} />
                  </h4>
                );
              }
              if (block.type === "list") {
                const Tag = block.ordered ? "ol" : "ul";
                return (
                  <Tag
                    key={idx}
                    className={`space-y-1 pl-4 ${
                      block.ordered ? "list-decimal" : "list-disc"
                    }`}
                  >
                    {block.items.map((item, j) => (
                      <li key={j} className="break-words">
                        <InlineText text={item} onJumpToLine={onJumpToLine} />
                      </li>
                    ))}
                  </Tag>
                );
              }
              return (
                <p key={idx} className="whitespace-pre-wrap break-words">
                  <InlineText text={block.text} onJumpToLine={onJumpToLine} />
                </p>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
