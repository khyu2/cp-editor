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

export function createEditorTheme(resolvedTheme: "dark" | "light", fontSize: number): Extension {
  const isDark = resolvedTheme === "dark";
  const base = EditorView.theme(
    {
      "&": {
        backgroundColor: "var(--surface-bg)",
        color: "var(--text-primary)",
        fontSize: `${fontSize}px`,
      },
      ".cm-content": {
        caretColor: "var(--text-primary)",
        padding: "10px 0",
        lineHeight: "1.6",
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
    const to = Math.max(from, line.to);

    results.push({
      from,
      to,
      severity: d.severity,
      message: d.message,
      source: "compiler",
    });
  }
  return results;
}
