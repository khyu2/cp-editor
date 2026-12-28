import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  convertVsCodeSnippetToCm,
  createCpCompletionSource,
} from "@/features/editor/completion/snippetSource";
import type { CodeSnippet } from "@/types/ipc";

function runCompletion(
  doc: string,
  pos: number,
  language: "cpp" | "python" | "java",
  snippets: CodeSnippet[] = [],
  explicit = false,
) {
  const state = EditorState.create({ doc });
  const ctx = new CompletionContext(state, pos, explicit);
  const source = createCpCompletionSource(language, snippets);
  return source(ctx);
}

describe("convertVsCodeSnippetToCm", () => {
  it("converts tabstops, defaults, choices, final cursor, and escaped dollars", () => {
    const raw = 'for (int ${1:i} = 0; $1 < ${2|n,m|}; ++$1) { printf("$$%d", $1); $0 }';
    const cm = convertVsCodeSnippetToCm(raw);
    expect(cm).toBe(
      'for (int ${1:i} = 0; ${1} < ${2:n}; ++${1}) { printf("$$%d", ${1}); ${} }',
    );
  });
});

describe("createCpCompletionSource", () => {
  it("suggests printf when typing prin in C++", () => {
    const doc = "int main() {\n    prin";
    const res = runCompletion(doc, doc.length, "cpp");
    expect(res).not.toBeNull();
    const labels = res!.options.map((o) => o.label);
    expect(labels).toContain("printf");
  });

  it("suggests STL member methods after dot or arrow in C++", () => {
    const doc = "vector<int> v;\nv.pu";
    const res = runCompletion(doc, doc.length, "cpp");
    expect(res).not.toBeNull();
    const labels = res!.options.map((o) => o.label);
    expect(labels).toContain("push_back");
    expect(labels).not.toContain("printf");
  });

  it("includes document-local identifiers and user VS Code snippets", () => {
    const userSnippets: CodeSnippet[] = [
      {
        name: "DSU",
        prefixes: ["dsu"],
        body: "struct DSU { $0 };",
        description: "Union-Find",
        scope: ["cpp"],
      },
    ];
    const doc = "int dijkstra_dist = 0;\ndij";
    const res = runCompletion(doc, doc.length, "cpp", userSnippets);
    expect(res).not.toBeNull();
    const labels = res!.options.map((o) => o.label);
    expect(labels).toContain("dijkstra_dist");
    expect(labels).toContain("dsu");
  });

  it("suggests Java standard classes like BufferedReader", () => {
    const doc = "Buff";
    const res = runCompletion(doc, doc.length, "java");
    expect(res).not.toBeNull();
    expect(res!.options.map((o) => o.label)).toContain("BufferedReader");
  });

  it("does not auto-trigger on a single identifier character unless explicit", () => {
    const doc = "int main() {\n    n";
    expect(runCompletion(doc, doc.length, "cpp", [], false)).toBeNull();
    expect(runCompletion(doc, doc.length, "cpp", [], true)).not.toBeNull();
  });
});
