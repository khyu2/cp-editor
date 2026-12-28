import type { DiffLine, DiffViewMode } from "@/types/ipc";

interface DiffViewerProps {
  lines: DiffLine[];
  mode: DiffViewMode;
}

interface SideRow {
  leftNum: number | null;
  leftText: string | null;
  leftType: "equal" | "delete" | "empty";
  rightNum: number | null;
  rightText: string | null;
  rightType: "equal" | "insert" | "empty";
}

function pairSideBySide(lines: DiffLine[]): SideRow[] {
  const rows: SideRow[] = [];
  let i = 0;

  while (i < lines.length) {
    const cur = lines[i];
    if (cur.op === "equal") {
      rows.push({
        leftNum: cur.oldLine,
        leftText: cur.content,
        leftType: "equal",
        rightNum: cur.newLine,
        rightText: cur.content,
        rightType: "equal",
      });
      i += 1;
      continue;
    }

    const deletes: DiffLine[] = [];
    const inserts: DiffLine[] = [];
    while (i < lines.length && lines[i].op !== "equal") {
      if (lines[i].op === "delete") deletes.push(lines[i]);
      else inserts.push(lines[i]);
      i += 1;
    }

    const maxLen = Math.max(deletes.length, inserts.length);
    for (let k = 0; k < maxLen; k += 1) {
      const del = deletes[k];
      const ins = inserts[k];
      rows.push({
        leftNum: del?.oldLine ?? null,
        leftText: del?.content ?? null,
        leftType: del ? "delete" : "empty",
        rightNum: ins?.newLine ?? null,
        rightText: ins?.content ?? null,
        rightType: ins ? "insert" : "empty",
      });
    }
  }

  return rows;
}

export function DiffViewer({ lines, mode }: DiffViewerProps) {
  if (lines.length === 0) return null;

  if (mode === "unified") {
    return (
      <div className="cp-scroll max-h-52 overflow-auto rounded-md border border-border bg-bg font-mono text-xs">
        {lines.map((line, idx) => (
          <div
            key={idx}
            className={`grid grid-cols-[36px_36px_16px_1fr] border-b border-border/40 last:border-b-0 ${
              line.op === "delete"
                ? "bg-wa/10 text-wa"
                : line.op === "insert"
                  ? "bg-ac/10 text-ac"
                  : "text-fg-muted"
            }`}
          >
            <span className="select-none px-1.5 py-0.5 text-right text-[11px] tabular-nums text-fg-faint">
              {line.oldLine ?? ""}
            </span>
            <span className="select-none px-1.5 py-0.5 text-right text-[11px] tabular-nums text-fg-faint">
              {line.newLine ?? ""}
            </span>
            <span className="select-none py-0.5 text-center">
              {line.op === "delete" ? "-" : line.op === "insert" ? "+" : " "}
            </span>
            <pre className="m-0 whitespace-pre-wrap break-all px-1.5 py-0.5">
              {line.content}
            </pre>
          </div>
        ))}
      </div>
    );
  }

  const rows = pairSideBySide(lines);
  return (
    <div className="cp-scroll max-h-52 overflow-auto rounded-md border border-border bg-bg font-mono text-xs">
      <div className="grid grid-cols-2 border-b border-border bg-subtle text-[11px] text-fg-faint">
        <div className="border-r border-border px-2 py-1">Expected</div>
        <div className="px-2 py-1">Actual</div>
      </div>
      {rows.map((row, idx) => (
        <div
          key={idx}
          className="grid grid-cols-2 border-b border-border/40 last:border-b-0"
        >
          <div
            className={`grid min-w-0 grid-cols-[32px_1fr] border-r border-border ${
              row.leftType === "delete" ? "bg-wa/10 text-wa" : "text-fg-muted"
            }`}
          >
            <span className="select-none px-1.5 py-0.5 text-right text-[11px] tabular-nums text-fg-faint">
              {row.leftNum ?? ""}
            </span>
            <pre className="m-0 min-w-0 whitespace-pre-wrap break-all px-1.5 py-0.5">
              {row.leftText ?? ""}
            </pre>
          </div>
          <div
            className={`grid min-w-0 grid-cols-[32px_1fr] ${
              row.rightType === "insert" ? "bg-ac/10 text-ac" : "text-fg-muted"
            }`}
          >
            <span className="select-none px-1.5 py-0.5 text-right text-[11px] tabular-nums text-fg-faint">
              {row.rightNum ?? ""}
            </span>
            <pre className="m-0 min-w-0 whitespace-pre-wrap break-all px-1.5 py-0.5">
              {row.rightText ?? ""}
            </pre>
          </div>
        </div>
      ))}
    </div>
  );
}
