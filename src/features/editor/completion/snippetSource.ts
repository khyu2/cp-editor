import {
  type Completion,
  type CompletionContext,
  type CompletionResult,
  snippetCompletion,
} from "@codemirror/autocomplete";
import { CP_CATALOGS, type CpCompletionEntry } from "@/features/editor/completion/cpCatalog";
import type { CodeSnippet, Language } from "@/types/ipc";

const LITERAL_DOLLAR_SENTINEL = "__CP_LITERAL_DOLLAR__";

/**
 * Converts VS Code snippet syntax ($1, ${1:default}, ${1|a,b|}, $0, $$)
 * into CodeMirror 6 snippet() syntax (${1}, ${1:default}, ${}, $$).
 */
export function convertVsCodeSnippetToCm(body: string): string {
  let out = body.replace(/\$\$/g, LITERAL_DOLLAR_SENTINEL);

  // Choice placeholder: ${1|a,b,c|} -> ${1:a}
  out = out.replace(/\$\{(\d+)\|([^,|}]*)[^}]*\|\}/g, (_m, idx: string, first: string) => {
    return `\${${idx}:${first}}`;
  });

  // Final cursor tabstop: ${0} or $0 -> ${}
  out = out.replace(/\$\{0\}/g, "${}");
  out = out.replace(/\$0\b/g, "${}");

  // Shorthand numbered tabstops: $1, $2 -> ${1}, ${2}
  out = out.replace(/\$(\d+)\b/g, (_m, idx: string) => `\${${idx}}`);

  // Restore literal dollar signs escaped for CodeMirror snippet syntax
  out = out.replaceAll(LITERAL_DOLLAR_SENTINEL, () => "$$");
  return out;
}

function entryToCompletion(entry: CpCompletionEntry, boost: number): Completion {
  if (entry.template) {
    return snippetCompletion(entry.template, {
      label: entry.label,
      type: entry.type,
      detail: entry.detail,
      boost,
    });
  }
  return {
    label: entry.label,
    type: entry.type,
    detail: entry.detail,
    boost,
  };
}

export function userSnippetsToCompletions(
  snippets: CodeSnippet[],
  language: Language,
  boost = 4,
): Completion[] {
  const result: Completion[] = [];
  for (const snip of snippets) {
    if (!snip.scope.includes(language)) continue;
    const cmTemplate = convertVsCodeSnippetToCm(snip.body);
    for (const prefix of snip.prefixes) {
      result.push(
        snippetCompletion(cmTemplate, {
          label: prefix,
          type: "snippet",
          detail: snip.description ?? snip.name,
          boost,
        }),
      );
    }
  }
  return result;
}

function collectDocumentIdentifiers(
  docText: string,
  excludeWord: string,
  existingLabels: Set<string>,
): Completion[] {
  const found = new Set<string>();
  const re = /\b[A-Za-z_][A-Za-z0-9_]{1,48}\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(docText)) !== null) {
    const word = match[0];
    if (word === excludeWord || existingLabels.has(word) || found.has(word)) continue;
    found.add(word);
    if (found.size >= 160) break;
  }

  return Array.from(found, (label) => ({
    label,
    type: "variable",
    detail: "local",
    boost: 0,
  }));
}

/**
 * Lightweight zero-latency CP completion source combining:
 * 1) User VS Code .code-snippets
 * 2) Built-in language standard library & keyword catalog (e.g. prin -> printf)
 * 3) Member method suggestions after '.', '->', or '::'
 * 4) Identifiers declared in the current document
 */
export function createCpCompletionSource(
  language: Language,
  userSnippets: CodeSnippet[],
): (context: CompletionContext) => CompletionResult | null {
  const catalog = CP_CATALOGS[language];
  const snippetOptions = userSnippetsToCompletions(userSnippets, language);
  const globalOptions = catalog.globals.map((e) => entryToCompletion(e, 2));
  const memberOptions = catalog.members.map((e) => entryToCompletion(e, 3));

  const baseGlobals = [...snippetOptions, ...globalOptions];
  const baseLabelSet = new Set(baseGlobals.map((o) => o.label));

  return (context: CompletionContext): CompletionResult | null => {
    const memberMatch = context.matchBefore(/(?:\.|->|::)[A-Za-z_]\w*$/);
    if (memberMatch) {
      const sepLen = memberMatch.text.startsWith("->") || memberMatch.text.startsWith("::") ? 2 : 1;
      const from = memberMatch.from + sepLen;
      return {
        from,
        options: memberOptions,
        validFor: /^\w*$/,
      };
    }

    const bareSep = context.matchBefore(/(?:\.|->|::)$/);
    if (bareSep) {
      return {
        from: context.pos,
        options: memberOptions,
        validFor: /^\w*$/,
      };
    }

    const word = context.matchBefore(/#?[A-Za-z_][\w.]*$/);
    if (!word && !context.explicit) return null;

    const from = word ? word.from : context.pos;
    const typed = word ? word.text : "";
    const minLen = typed.startsWith("#") ? 1 : 2;
    if (!context.explicit && typed.length < minLen) return null;

    const docWords = collectDocumentIdentifiers(
      context.state.doc.toString(),
      typed,
      baseLabelSet,
    );

    return {
      from,
      options: [...baseGlobals, ...docWords],
      validFor: /^#?[A-Za-z_][\w.]*$/,
    };
  };
}
