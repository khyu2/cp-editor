import {
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  EditorView,
  hoverTooltip,
  showTooltip,
  type Tooltip,
} from "@codemirror/view";
import {
  createCpCompletionSource,
  userSnippetsToCompletions,
} from "@/features/editor/completion/snippetSource";
import {
  evaluateCompletionTrigger,
  lspItemToCmCompletion,
} from "@/features/editor/lsp/lspAdapters";
import { ipc } from "@/lib/ipc";
import type { CodeSnippet, Language, LspSignatureHelpResult } from "@/types/ipc";

export interface LspEditorContext {
  getTabId: () => string;
  getLanguage: () => Language;
  isLspReady: () => boolean;
}

export function createHybridCompletionSource(
  language: Language,
  userSnippets: CodeSnippet[],
  ctx: LspEditorContext,
): (context: CompletionContext) => Promise<CompletionResult | null> | CompletionResult | null {
  const fallbackSource = createCpCompletionSource(language, userSnippets);
  const snippetOptions = userSnippetsToCompletions(userSnippets, language, 50);

  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const line = context.state.doc.lineAt(context.pos);
    const beforeCursor = line.text.slice(0, context.pos - line.from);
    const decision = evaluateCompletionTrigger(
      beforeCursor,
      line.from,
      context.pos,
      context.explicit,
    );

    if (!decision.trigger) return null;

    if (language === "cpp" && ctx.isLspReady()) {
      const tabId = ctx.getTabId();
      const line0 = line.number - 1;
      const col0 = context.pos - line.from;
      const docText = context.state.doc.toString();

      try {
        const items = await ipc.lspComplete(
          tabId,
          docText,
          line0,
          col0,
          decision.triggerChar,
        );
        if (context.aborted) return null;

        const lspOptions = items.map((item, idx) => lspItemToCmCompletion(item, idx));
        const options = decision.isMemberAccess
          ? lspOptions
          : [...snippetOptions, ...lspOptions];

        if (options.length > 0) {
          return {
            from: decision.from,
            options,
            validFor: decision.isMemberAccess ? /^\w*$/ : /^#?[A-Za-z_]\w*$/,
          };
        }
      } catch {
        // Fall through to local catalog on transient LSP failure.
      }
    }

    return fallbackSource(context);
  };
}

function renderHoverDom(contents: string): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "cp-lsp-hover";

  const blocks = contents.split(/```[a-zA-Z0-9_+-]*\n([\s\S]*?)```/g);
  for (let i = 0; i < blocks.length; i += 1) {
    const part = blocks[i].trim();
    if (!part) continue;
    if (i % 2 === 1) {
      const pre = document.createElement("pre");
      pre.className = "cp-lsp-hover-code";
      pre.textContent = part;
      wrap.appendChild(pre);
    } else {
      const p = document.createElement("div");
      p.className = "cp-lsp-hover-doc";
      p.textContent = part;
      wrap.appendChild(p);
    }
  }

  return wrap;
}

export function createCppHoverExtension(ctx: LspEditorContext): Extension {
  return hoverTooltip(
    async (view, pos) => {
      if (ctx.getLanguage() !== "cpp" || !ctx.isLspReady()) return null;

      const line = view.state.doc.lineAt(pos);
      const line0 = line.number - 1;
      const col0 = pos - line.from;
      const word = view.state.wordAt(pos);
      if (!word) return null;

      try {
        const res = await ipc.lspHover(ctx.getTabId(), line0, col0);
        if (!res || !res.contents.trim()) return null;

        let from = word.from;
        let to = word.to;
        if (
          res.startLine !== null &&
          res.startCol !== null &&
          res.endLine !== null &&
          res.endCol !== null
        ) {
          const sLine = view.state.doc.line(
            Math.max(1, Math.min(view.state.doc.lines, res.startLine + 1)),
          );
          const eLine = view.state.doc.line(
            Math.max(1, Math.min(view.state.doc.lines, res.endLine + 1)),
          );
          from = sLine.from + Math.max(0, Math.min(sLine.length, res.startCol));
          to = eLine.from + Math.max(0, Math.min(eLine.length, res.endCol));
        }

        return {
          pos: from,
          end: to,
          above: true,
          create: () => ({ dom: renderHoverDom(res.contents) }),
        };
      } catch {
        return null;
      }
    },
    { hoverTime: 300 },
  );
}

interface SignaturePayload {
  pos: number;
  result: LspSignatureHelpResult;
}

const setSignatureHelpEffect = StateEffect.define<SignaturePayload | null>();

function buildSignatureTooltip(payload: SignaturePayload): Tooltip {
  const { result, pos } = payload;
  const sig =
    result.signatures[result.activeSignature] ?? result.signatures[0];
  const activeParamIdx = sig.activeParameter ?? result.activeParameter ?? 0;

  return {
    pos,
    above: true,
    strictSide: false,
    create: () => {
      const dom = document.createElement("div");
      dom.className = "cp-lsp-sig";

      const labelEl = document.createElement("div");
      labelEl.className = "cp-lsp-sig-label";

      const activeParam = sig.parameters[activeParamIdx];
      if (activeParam && activeParam.label) {
        const idx = sig.label.indexOf(activeParam.label);
        if (idx >= 0) {
          labelEl.append(document.createTextNode(sig.label.slice(0, idx)));
          const strong = document.createElement("span");
          strong.className = "cp-lsp-sig-active-param";
          strong.textContent = activeParam.label;
          labelEl.append(strong);
          labelEl.append(
            document.createTextNode(sig.label.slice(idx + activeParam.label.length)),
          );
        } else {
          labelEl.textContent = sig.label;
        }
      } else {
        labelEl.textContent = sig.label;
      }
      dom.appendChild(labelEl);

      if (sig.documentation) {
        const docEl = document.createElement("div");
        docEl.className = "cp-lsp-sig-doc";
        docEl.textContent = sig.documentation.slice(0, 220);
        dom.appendChild(docEl);
      }

      return { dom };
    },
  };
}

const signatureHelpField = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setSignatureHelpEffect)) {
        return effect.value ? buildSignatureTooltip(effect.value) : null;
      }
    }
    if (value && (tr.docChanged || tr.selection)) {
      const head = tr.state.selection.main.head;
      const line = tr.state.doc.lineAt(head);
      const before = line.text.slice(0, head - line.from);
      // Keep open while cursor stays inside an unclosed '(' on the current line.
      const opens = (before.match(/\(/g) ?? []).length;
      const closes = (before.match(/\)/g) ?? []).length;
      if (opens <= closes) return null;
      return { ...value, pos: head };
    }
    return value;
  },
  provide: (f) => showTooltip.from(f),
});

export function dismissSignatureHelp(view: EditorView): boolean {
  if (!view.state.field(signatureHelpField, false)) return false;
  view.dispatch({ effects: setSignatureHelpEffect.of(null) });
  return true;
}

export function createCppSignatureHelpExtension(ctx: LspEditorContext): Extension {
  let reqCounter = 0;

  const listener = EditorView.updateListener.of((update) => {
    if (!update.docChanged) return;
    if (ctx.getLanguage() !== "cpp" || !ctx.isLspReady()) return;

    const head = update.state.selection.main.head;
    const line = update.state.doc.lineAt(head);
    const col = head - line.from;
    const prevChar = col > 0 ? line.text[col - 1] : "";

    if (prevChar === ")" || prevChar === ";") {
      if (update.state.field(signatureHelpField, false)) {
        update.view.dispatch({ effects: setSignatureHelpEffect.of(null) });
      }
      return;
    }

    const isTrigger = prevChar === "(" || prevChar === ",";
    const isCurrentlyOpen = Boolean(update.state.field(signatureHelpField, false));
    if (!isTrigger && !isCurrentlyOpen) return;

    const token = ++reqCounter;
    const tabId = ctx.getTabId();
    const docText = update.state.doc.toString();
    const line0 = line.number - 1;
    const triggerChar = isTrigger ? prevChar : null;

    void ipc
      .lspSignatureHelp(tabId, docText, line0, col, triggerChar)
      .then((res) => {
        if (token !== reqCounter) return;
        if (!res || res.signatures.length === 0) {
          if (update.view.state.field(signatureHelpField, false)) {
            update.view.dispatch({ effects: setSignatureHelpEffect.of(null) });
          }
          return;
        }
        update.view.dispatch({
          effects: setSignatureHelpEffect.of({
            pos: update.view.state.selection.main.head,
            result: res,
          }),
        });
      })
      .catch(() => {});
  });

  return [signatureHelpField, listener];
}
