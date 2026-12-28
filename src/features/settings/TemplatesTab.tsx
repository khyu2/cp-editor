import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { DEFAULT_TEMPLATES } from "@/lib/ipc";
import type { Language } from "@/types/ipc";

interface TemplatesTabProps {
  templates: Record<Language, string>;
  onChange: (lang: Language, content: string) => void;
}

const LANGS: { key: Language; label: string }[] = [
  { key: "cpp", label: "C++" },
  { key: "python", label: "Python" },
  { key: "java", label: "Java" },
];

export function TemplatesTab({ templates, onChange }: TemplatesTabProps) {
  const [activeLang, setActiveLang] = useState<Language>("cpp");

  return (
    <div className="space-y-3 py-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {LANGS.map((l) => (
            <button
              key={l.key}
              type="button"
              onClick={() => setActiveLang(l.key)}
              className={`inline-flex h-7 shrink-0 items-center justify-center whitespace-nowrap rounded-md border px-2.5 text-xs font-medium leading-none transition-colors ${
                activeLang === l.key
                  ? "border-border-strong bg-muted text-fg"
                  : "border-border bg-transparent text-fg-muted hover:text-fg"
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => onChange(activeLang, DEFAULT_TEMPLATES[activeLang])}
          className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border px-2.5 text-xs leading-none text-fg-muted hover:bg-muted hover:text-fg"
        >
          <RotateCcw className="size-3 shrink-0" />
          <span>Reset Default</span>
        </button>
      </div>

      <textarea
        value={templates[activeLang] ?? ""}
        onChange={(e) => onChange(activeLang, e.target.value)}
        rows={14}
        spellCheck={false}
        className="cp-scroll w-full resize-y rounded-md border border-border bg-bg p-2.5 font-mono text-xs leading-relaxed text-fg focus:border-border-strong focus:outline-none"
      />
      <p className="text-[11px] text-fg-faint">
        새 스크래치패드 탭 생성 또는 Competitive Companion 문제 수신 시 자동으로 채워집니다.
      </p>
    </div>
  );
}
