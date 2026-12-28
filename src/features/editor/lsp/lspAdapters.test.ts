import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  applyLspTextEditsToString,
  evaluateCompletionTrigger,
  lspEditsToCmChanges,
  lspItemToCmCompletion,
  mergeTabDiagnostics,
} from "@/features/editor/lsp/lspAdapters";

describe("evaluateCompletionTrigger", () => {
  it("suppresses automatic completion for 1-char normal identifiers unless explicit", () => {
    const auto = evaluateCompletionTrigger("    i", 0, 5, false);
    expect(auto.trigger).toBe(false);

    const explicit = evaluateCompletionTrigger("    i", 0, 5, true);
    expect(explicit.trigger).toBe(true);
    expect(explicit.from).toBe(4);
  });

  it("triggers automatically at 2+ characters and on member separators", () => {
    const twoChars = evaluateCompletionTrigger("    ve", 0, 6, false);
    expect(twoChars.trigger).toBe(true);
    expect(twoChars.from).toBe(4);
    expect(twoChars.isMemberAccess).toBe(false);

    const dot = evaluateCompletionTrigger("    v.", 0, 6, false);
    expect(dot.trigger).toBe(true);
    expect(dot.from).toBe(6);
    expect(dot.isMemberAccess).toBe(true);
    expect(dot.triggerChar).toBe(".");

    const arrow = evaluateCompletionTrigger("    p->x", 0, 8, false);
    expect(arrow.trigger).toBe(true);
    expect(arrow.from).toBe(7);
    expect(arrow.isMemberAccess).toBe(true);
    expect(arrow.triggerChar).toBeNull();

    const directive = evaluateCompletionTrigger("#", 0, 1, false);
    expect(directive.trigger).toBe(true);
    expect(directive.triggerChar).toBe("#");
  });
});

describe("lspEdits and applyLspTextEditsToString", () => {
  it("applies multiple LSP text edits accurately to strings and CodeMirror Text", () => {
    const src = "int main(){\nint x=1;\nreturn 0;\n}\n";
    const edits = [
      { startLine: 0, startCol: 10, endLine: 0, endCol: 11, newText: " {" },
      { startLine: 1, startCol: 0, endLine: 1, endCol: 8, newText: "    int x = 1;" },
      { startLine: 2, startCol: 0, endLine: 2, endCol: 9, newText: "    return 0;" },
    ];

    const formatted = applyLspTextEditsToString(src, edits);
    expect(formatted).toBe("int main() {\n    int x = 1;\n    return 0;\n}\n");

    const cmDoc = Text.of(src.split("\n"));
    const changes = lspEditsToCmChanges(cmDoc, edits);
    expect(changes).toHaveLength(3);
    expect(changes[0]).toEqual({ from: 10, to: 11, insert: " {" });
  });
});

describe("lspItemToCmCompletion and mergeTabDiagnostics", () => {
  it("maps snippet and plain LSP completion items cleanly", () => {
    const snippetItem = lspItemToCmCompletion(
      {
        label: "push_back(const int &x)",
        kind: "method",
        detail: "void",
        documentation: "Appends an element",
        insertText: "push_back(${1:x})$0",
        isSnippet: true,
        filterText: "push_back",
        sortText: "0001",
      },
      0,
    );
    expect(snippetItem.label).toBe("push_back");
    expect(snippetItem.displayLabel).toBe("push_back(const int &x)");
    expect(typeof snippetItem.apply).toBe("function");

    const plainItem = lspItemToCmCompletion(
      {
        label: "size_t",
        kind: "type",
        detail: "unsigned long long",
        documentation: null,
        insertText: "size_t",
        isSnippet: false,
        filterText: null,
        sortText: null,
      },
      5,
    );
    expect(plainItem.apply).toBe("size_t");
  });

  it("prefers live diagnostics once compile diagnostics become stale after editing", () => {
    const live = [{ line: 3, column: 5, severity: "error" as const, message: "live err" }];
    const compile = [{ line: 8, column: 1, severity: "error" as const, message: "old err" }];

    expect(mergeTabDiagnostics(live, compile, true)).toEqual(live);
    expect(mergeTabDiagnostics(live, compile, false)).toHaveLength(2);
  });
});
