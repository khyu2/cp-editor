import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Diagnostic as CmDiagnostic } from "@codemirror/lint";
import type { Extension, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import type { Diagnostic } from "@/types/ipc";

const darkHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword], color: "#c084fc" },
  { tag: [tags.typeName, tags.className, tags.standard(tags.typeName)], color: "#67e8f9" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "#93c5fd" },
  { tag: [tags.string, tags.special(tags.string)], color: "#86efac" },
  { tag: [tags.number, tags.bool, tags.atom], color: "#fcd34d" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "#64748b", fontStyle: "italic" },
  { tag: [tags.meta, tags.processingInstruction], color: "#f9a8d4" },
  { tag: [tags.operator, tags.punctuation], color: "#94a3b8" },
]);

const lightHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword], color: "#7c3aed" },
  { tag: [tags.typeName, tags.className, tags.standard(tags.typeName)], color: "#0e7490" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "#1d4ed8" },
  { tag: [tags.string, tags.special(tags.string)], color: "#15803d" },
  { tag: [tags.number, tags.bool, tags.atom], color: "#b45309" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "#64748b", fontStyle: "italic" },
  { tag: [tags.meta, tags.processingInstruction], color: "#be185d" },
  { tag: [tags.operator, tags.punctuation], color: "#475569" },
]);

export const EDITOR_FONT_PRESETS = [
  "Cascadia Mono",
  "Cascadia Code",
  "Consolas",
  "IBM Plex Mono",
  "JetBrains Mono",
  "Fira Code",
  "D2Coding",
  "SF Mono",
  "Menlo",
] as const;

export function buildEditorFontStack(fontFamily: string): string {
  const trimmed = fontFamily.trim();
  const fallback = '"Cascadia Mono", "Consolas", "D2Coding", ui-monospace, monospace';
  if (!trimmed) return fallback;
  if (trimmed.includes(",")) {
    return `${trimmed}, ui-monospace, monospace`;
  }
  const primary = trimmed.includes(" ") && !trimmed.startsWith('"') && !trimmed.startsWith("'")
    ? `"${trimmed}"`
    : trimmed;
  return `${primary}, ${fallback}`;
}

export function createEditorTheme(
  resolvedTheme: "dark" | "light",
  fontSize: number,
  fontFamily = "Cascadia Mono",
): Extension {
  const isDark = resolvedTheme === "dark";
  const fontStack = buildEditorFontStack(fontFamily);
  const base = EditorView.theme(
    {
      "&": {
        backgroundColor: "var(--surface-bg)",
        color: "var(--text-primary)",
        fontSize: `${fontSize}px`,
      },
      ".cm-scroller": {
        fontFamily: fontStack,
      },
      ".cm-content": {
        caretColor: "var(--text-primary)",
        padding: "10px 0",
        lineHeight: "1.6",
        fontFamily: fontStack,
      },
      ".cm-gutters": {
        backgroundColor: "var(--surface-bg)",
        color: "var(--text-tertiary)",
        borderRight: "1px solid var(--line-border)",
        minWidth: "44px",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "var(--surface-subtle)",
        color: "var(--text-primary)",
      },
      ".cm-activeLine": {
        backgroundColor: isDark ? "rgb(255 255 255 / 0.03)" : "rgb(17 19 24 / 0.03)",
      },
      "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
        backgroundColor: isDark ? "rgb(147 197 253 / 0.18)" : "rgb(37 99 235 / 0.14)",
      },
      ".cm-cursor": {
        borderLeftColor: "var(--text-primary)",
      },
      ".cm-lintRange-error": {
        backgroundImage: "none",
        textDecoration: "underline wavy var(--status-wa)",
      },
      ".cm-lintRange-warning": {
        backgroundImage: "none",
        textDecoration: "underline wavy var(--status-tle)",
      },
      ".cm-tooltip": {
        backgroundColor: "var(--surface-elevated)",
        border: "1px solid var(--line-border-strong)",
        color: "var(--text-primary)",
        fontSize: "12px",
        borderRadius: "6px",
        boxShadow: isDark
          ? "0 8px 24px rgb(0 0 0 / 0.45)"
          : "0 8px 20px rgb(15 23 42 / 0.12)",
      },
      ".cm-tooltip-autocomplete": {
        padding: "4px 0",
      },
      ".cm-tooltip-autocomplete > ul": {
        fontFamily: "var(--font-mono)",
        fontSize: "12px",
        maxHeight: "260px",
      },
      ".cm-tooltip-autocomplete > ul > li": {
        padding: "3px 10px",
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: isDark ? "rgb(147 197 253 / 0.18)" : "rgb(37 99 235 / 0.12)",
        color: "var(--text-primary)",
      },
      ".cm-completionDetail": {
        color: "var(--text-tertiary)",
        marginLeft: "10px",
        fontStyle: "normal",
      },
      ".cm-foldGutter .cm-gutterElement": {
        padding: "0 3px",
        cursor: "pointer",
        color: "var(--text-tertiary)",
      },
      ".cm-foldGutter .cm-gutterElement:hover": {
        color: "var(--text-primary)",
      },
      ".cm-indent-guide": {
        boxShadow: isDark
          ? "inset 1px 0 0 rgb(255 255 255 / 0.08)"
          : "inset 1px 0 0 rgb(17 19 24 / 0.09)",
      },
      ".cm-bracket-depth-0": {
        color: isDark ? "#fcd34d" : "#b45309",
      },
      ".cm-bracket-depth-1": {
        color: isDark ? "#c084fc" : "#7c3aed",
      },
      ".cm-bracket-depth-2": {
        color: isDark ? "#67e8f9" : "#0e7490",
      },
      ".cm-matchingBracket": {
        backgroundColor: isDark ? "rgb(147 197 253 / 0.22)" : "rgb(37 99 235 / 0.16)",
        outline: isDark
          ? "1px solid rgb(147 197 253 / 0.45)"
          : "1px solid rgb(37 99 235 / 0.38)",
        borderRadius: "2px",
      },
      ".cp-lsp-hover": {
        maxWidth: "520px",
        maxHeight: "280px",
        overflow: "auto",
        padding: "8px 10px",
        fontFamily: "var(--font-sans)",
        fontSize: "12px",
        lineHeight: "1.45",
      },
      ".cp-lsp-hover-code": {
        margin: "0 0 6px 0",
        padding: "6px 8px",
        borderRadius: "4px",
        backgroundColor: "var(--surface-subtle)",
        border: "1px solid var(--line-border)",
        fontFamily: "var(--font-mono)",
        fontSize: "11.5px",
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
        color: "var(--text-primary)",
      },
      ".cp-lsp-hover-code:last-child": {
        marginBottom: "0",
      },
      ".cp-lsp-hover-doc": {
        color: "var(--text-secondary)",
        whiteSpace: "pre-wrap",
        marginBottom: "4px",
      },
      ".cp-lsp-hover-doc:last-child": {
        marginBottom: "0",
      },
      ".cp-lsp-sig": {
        maxWidth: "560px",
        padding: "6px 10px",
        fontFamily: "var(--font-mono)",
        fontSize: "11.5px",
        lineHeight: "1.45",
      },
      ".cp-lsp-sig-label": {
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
        color: "var(--text-secondary)",
      },
      ".cp-lsp-sig-active-param": {
        color: isDark ? "#93c5fd" : "#1d4ed8",
        fontWeight: "600",
        textDecoration: "underline",
        textUnderlineOffset: "2px",
      },
      ".cp-lsp-sig-doc": {
        marginTop: "4px",
        fontFamily: "var(--font-sans)",
        fontSize: "11px",
        color: "var(--text-tertiary)",
      },
    },
    { dark: isDark },
  );

  return [base, syntaxHighlighting(isDark ? darkHighlight : lightHighlight)];
}

/**
 * Pure adapter converting compiler (and future LSP) diagnostics into CodeMirror lint ranges.
 */
export function diagnosticsToCmLint(diagnostics: Diagnostic[], doc: Text): CmDiagnostic[] {
  const results: CmDiagnostic[] = [];
  for (const d of diagnostics) {
    const lineNum = Math.max(1, Math.min(doc.lines, d.line));
    const line = doc.line(lineNum);
    const colOffset = d.column ? Math.max(0, Math.min(line.length, d.column - 1)) : 0;
    const from = line.from + colOffset;

    let to = Math.max(from, line.to);
    if (d.endLine && d.endColumn) {
      const endLineNum = Math.max(1, Math.min(doc.lines, d.endLine));
      const endLine = doc.line(endLineNum);
      const endOffset = Math.max(0, Math.min(endLine.length, d.endColumn - 1));
      const candidateTo = endLine.from + endOffset;
      to = candidateTo > from ? candidateTo : Math.min(line.to, from + 1);
    }

    results.push({
      from,
      to,
      severity: d.severity,
      message: d.message,
      source: "cpp",
    });
  }
  return results;
}
