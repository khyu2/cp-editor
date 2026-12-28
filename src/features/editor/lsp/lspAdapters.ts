import {
  type Completion,
  snippetCompletion,
} from "@codemirror/autocomplete";
import type { Text } from "@codemirror/state";
import { convertVsCodeSnippetToCm } from "@/features/editor/completion/snippetSource";
import type { Diagnostic, LspCompletionItem, LspTextEdit } from "@/types/ipc";

export interface CompletionTriggerDecision {
  trigger: boolean;
  from: number;
  isMemberAccess: boolean;
  triggerChar: string | null;
}

/**
 * Decides whether autocompletion should trigger at the cursor position.
 * - Always triggers on explicit Ctrl+Space.
 * - Triggers immediately on/after '.', '->', '::', or '#' directives.
 * - For normal identifiers, requires at least 2 characters to avoid noisy 1-char popups.
 */
export function evaluateCompletionTrigger(
  lineTextBeforeCursor: string,
  lineStartPos: number,
  cursorPos: number,
  explicit: boolean,
): CompletionTriggerDecision {
  const memberMatch = lineTextBeforeCursor.match(/(?:\.|->|::)([A-Za-z_]\w*)?$/);
  if (memberMatch) {
    const matched = memberMatch[0];
    const wordPart = memberMatch[1] ?? "";
    const sep = matched.startsWith("->")
      ? ">"
      : matched.startsWith("::")
        ? ":"
        : ".";
    return {
      trigger: true,
      from: cursorPos - wordPart.length,
      isMemberAccess: true,
      triggerChar: wordPart.length === 0 ? sep : null,
    };
  }

  const directiveMatch = lineTextBeforeCursor.match(/#[A-Za-z_]*$/);
  if (directiveMatch) {
    const matched = directiveMatch[0];
    return {
      trigger: explicit || matched.length >= 1,
      from: cursorPos - matched.length,
      isMemberAccess: false,
      triggerChar: matched === "#" ? "#" : null,
    };
  }

  const wordMatch = lineTextBeforeCursor.match(/[A-Za-z_]\w*$/);
  if (wordMatch) {
    const word = wordMatch[0];
    return {
      trigger: explicit || word.length >= 2,
      from: cursorPos - word.length,
      isMemberAccess: false,
      triggerChar: null,
    };
  }

  return {
    trigger: explicit,
    from: Math.max(lineStartPos, cursorPos),
    isMemberAccess: false,
    triggerChar: null,
  };
}

export function lspItemToCmCompletion(item: LspCompletionItem, index: number): Completion {
  // Preserve clangd's ranking order while sitting below user snippets (+50).
  const boost = Math.max(-20, 30 - index * 0.4);
  const label = item.filterText || item.label;
  const displayLabel = item.label;
  const infoText = item.documentation ?? undefined;

  if (item.isSnippet) {
    const cmTemplate = convertVsCodeSnippetToCm(item.insertText);
    return snippetCompletion(cmTemplate, {
      label,
      displayLabel,
      type: item.kind,
      detail: item.detail ?? undefined,
      info: infoText,
      boost,
    });
  }

  return {
    label,
    displayLabel,
    type: item.kind,
    detail: item.detail ?? undefined,
    info: infoText,
    apply: item.insertText,
    boost,
  };
}

export function lspEditsToCmChanges(
  doc: Text,
  edits: LspTextEdit[],
): { from: number; to: number; insert: string }[] {
  const clampPos = (line0: number, col0: number): number => {
    const lineNum = Math.max(1, Math.min(doc.lines, line0 + 1));
    const line = doc.line(lineNum);
    return line.from + Math.max(0, Math.min(line.length, col0));
  };

  return edits
    .map((edit) => ({
      from: clampPos(edit.startLine, edit.startCol),
      to: clampPos(edit.endLine, edit.endCol),
      insert: edit.newText,
    }))
    .sort((a, b) => a.from - b.from || a.to - b.to);
}

export function applyLspTextEditsToString(code: string, edits: LspTextEdit[]): string {
  if (edits.length === 0) return code;

  // Build line start offsets (supporting both LF and CRLF).
  const lineStarts: number[] = [0];
  for (let i = 0; i < code.length; i += 1) {
    if (code.charCodeAt(i) === 10) {
      lineStarts.push(i + 1);
    }
  }

  const posToOffset = (line0: number, col0: number): number => {
    const clampedLine = Math.max(0, Math.min(lineStarts.length - 1, line0));
    const start = lineStarts[clampedLine];
    const nextLineStart =
      clampedLine + 1 < lineStarts.length ? lineStarts[clampedLine + 1] : code.length;
    let lineEnd = nextLineStart;
    if (lineEnd > start && code.charCodeAt(lineEnd - 1) === 10) lineEnd -= 1;
    if (lineEnd > start && code.charCodeAt(lineEnd - 1) === 13) lineEnd -= 1;
    return Math.min(lineEnd, start + Math.max(0, col0));
  };

  const resolved = edits
    .map((e) => ({
      from: posToOffset(e.startLine, e.startCol),
      to: posToOffset(e.endLine, e.endCol),
      insert: e.newText,
    }))
    .sort((a, b) => b.from - a.from || b.to - a.to);

  let out = code;
  for (const r of resolved) {
    out = out.slice(0, r.from) + r.insert + out.slice(r.to);
  }
  return out;
}

export function mergeTabDiagnostics(
  liveDiagnostics: Diagnostic[],
  compileDiagnostics: Diagnostic[],
  compileStale: boolean,
): Diagnostic[] {
  if (compileStale || compileDiagnostics.length === 0) {
    return liveDiagnostics;
  }
  if (liveDiagnostics.length === 0) {
    return compileDiagnostics;
  }

  const seen = new Set<string>();
  const merged: Diagnostic[] = [];
  for (const d of [...compileDiagnostics, ...liveDiagnostics]) {
    const key = `${d.line}:${d.column ?? 0}:${d.severity}:${d.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(d);
    }
  }
  return merged;
}
