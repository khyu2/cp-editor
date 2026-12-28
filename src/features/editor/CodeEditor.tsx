import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  completionStatus,
  moveCompletionSelection,
  nextSnippetField,
  prevSnippetField,
  selectedCompletion,
  startCompletion,
} from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentLess,
  indentMore,
} from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { python } from "@codemirror/lang-python";
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
} from "@codemirror/language";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import {
  highlightSelectionMatches,
  searchKeymap,
  selectNextOccurrence,
} from "@codemirror/search";
import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { getCM, vim } from "@replit/codemirror-vim";
import { useEffect, useRef } from "react";
import { createEditorTheme, diagnosticsToCmLint } from "@/features/editor/editorTheme";
import {
  bracketPairColorizationExtension,
  indentGuidesExtension,
} from "@/features/editor/extensions/editorPolish";
import { lspEditsToCmChanges } from "@/features/editor/lsp/lspAdapters";
import {
  createCppHoverExtension,
  createCppSignatureHelpExtension,
  createHybridCompletionSource,
  dismissSignatureHelp,
  type LspEditorContext,
} from "@/features/editor/lsp/lspExtensions";
import { ipc } from "@/lib/ipc";
import type { AiSelectedRange, CodeSnippet, Diagnostic, Language } from "@/types/ipc";

interface CodeEditorProps {
  tabId: string;
  value: string;
  language: Language;
  filePath: string | null;
  resolvedTheme: "dark" | "light";
  fontSize: number;
  fontFamily: string;
  vimMode: boolean;
  lspReady: boolean;
  snippets: CodeSnippet[];
  diagnostics: Diagnostic[];
  jumpRequest: { line: number; nonce: number } | null;
  formatRequest: { tabId: string; nonce: number } | null;
  onChange: (nextCode: string) => void;
  onCursorChange: (pos: { line: number; col: number }) => void;
  onSelectionChange?: (selection: AiSelectedRange | null) => void;
  onVimStatusChange: (mode: string | null) => void;
  onRequestFormat: () => void;
  onToast: (message: string, tone?: "info" | "error") => void;
}

function languageExtension(language: Language): Extension {
  switch (language) {
    case "cpp":
      return cpp();
    case "python":
      return python();
    case "java":
      return java();
  }
}

function completionExtension(
  language: Language,
  snippets: CodeSnippet[],
  lspCtx: LspEditorContext,
): Extension {
  return autocompletion({
    override: [createHybridCompletionSource(language, snippets, lspCtx)],
    activateOnTyping: true,
    defaultKeymap: false,
    maxRenderedOptions: 40,
  });
}

function readVimModeLabel(view: EditorView): string {
  const cm = getCM(view);
  const vimState = cm?.state?.vim;
  if (!vimState) return "NORMAL";
  if (vimState.insertMode) return "INSERT";
  if (vimState.visualMode) return vimState.visualLine ? "V-LINE" : "VISUAL";
  return "NORMAL";
}

function acceptCompletionOnEnter(view: EditorView): boolean {
  if (completionStatus(view.state) !== "active") return false;
  const selected = selectedCompletion(view.state);
  if (!selected) return false;

  // Avoid hijacking Enter when the user already typed the exact non-snippet word (e.g. `return`).
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  const before = line.text.slice(0, head - line.from);
  const wordMatch = before.match(/[A-Za-z_]\w*$/);
  const typedWord = wordMatch ? wordMatch[0] : "";
  const isPlainExactMatch =
    typedWord.length > 0 &&
    selected.label === typedWord &&
    typeof selected.apply !== "function" &&
    (selected.apply === undefined || selected.apply === typedWord);

  if (isPlainExactMatch) {
    closeCompletion(view);
    return false;
  }

  return acceptCompletion(view);
}

export function CodeEditor({
  tabId,
  value,
  language,
  filePath,
  resolvedTheme,
  fontSize,
  fontFamily,
  vimMode,
  lspReady,
  snippets,
  diagnostics,
  jumpRequest,
  formatRequest,
  onChange,
  onCursorChange,
  onSelectionChange,
  onVimStatusChange,
  onRequestFormat,
  onToast,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const statesByTabRef = useRef<Map<string, EditorState>>(new Map());
  const currentTabIdRef = useRef(tabId);
  const currentStateKeyRef = useRef(`${tabId}:${language}`);
  const currentLanguageRef = useRef(language);
  const currentFilePathRef = useRef(filePath);
  const lspReadyRef = useRef(lspReady);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const langCompartment = useRef(new Compartment());
  const themeCompartment = useRef(new Compartment());
  const vimCompartment = useRef(new Compartment());
  const completionCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onCursorRef = useRef(onCursorChange);
  const onSelectionRef = useRef(onSelectionChange);
  const onVimStatusRef = useRef(onVimStatusChange);
  const onRequestFormatRef = useRef(onRequestFormat);
  const onToastRef = useRef(onToast);
  const vimEnabledRef = useRef(vimMode);

  onChangeRef.current = onChange;
  onCursorRef.current = onCursorChange;
  onSelectionRef.current = onSelectionChange;
  onVimStatusRef.current = onVimStatusChange;
  onRequestFormatRef.current = onRequestFormat;
  onToastRef.current = onToast;
  vimEnabledRef.current = vimMode;
  currentLanguageRef.current = language;
  currentFilePathRef.current = filePath;
  lspReadyRef.current = lspReady;

  const lspCtxRef = useRef<LspEditorContext>({
    getTabId: () => currentTabIdRef.current,
    getLanguage: () => currentLanguageRef.current,
    isLspReady: () => lspReadyRef.current,
  });

  const scheduleLspSync = (targetTabId: string, docText: string, immediate = false) => {
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    if (currentLanguageRef.current !== "cpp") return;
    if (immediate) {
      void ipc.lspSyncDocument(targetTabId, docText).catch(() => {});
      return;
    }
    syncTimerRef.current = setTimeout(() => {
      if (currentLanguageRef.current === "cpp") {
        void ipc.lspSyncDocument(targetTabId, docText).catch(() => {});
      }
    }, 160);
  };

  const createState = (
    doc: string,
    lang: Language,
    theme: "dark" | "light",
    size: number,
    family: string,
    isVim: boolean,
    userSnippets: CodeSnippet[],
  ): EditorState =>
    EditorState.create({
      doc,
      extensions: [
        vimCompartment.current.of(isVim ? vim() : []),
        EditorState.allowMultipleSelections.of(true),
        EditorView.clickAddsSelectionRange.of((event) => event.altKey),
        lineNumbers(),
        foldGutter(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        indentOnInput(),
        indentUnit.of("    "),
        bracketMatching(),
        closeBrackets(),
        indentGuidesExtension,
        bracketPairColorizationExtension,
        completionCompartment.current.of(
          completionExtension(lang, userSnippets, lspCtxRef.current),
        ),
        createCppHoverExtension(lspCtxRef.current),
        createCppSignatureHelpExtension(lspCtxRef.current),
        highlightSelectionMatches(),
        lintGutter(),
        langCompartment.current.of(languageExtension(lang)),
        themeCompartment.current.of(createEditorTheme(theme, size, family)),
        Prec.high(
          keymap.of([
            {
              key: "Tab",
              run: (view) => {
                if (nextSnippetField(view)) return true;
                if (completionStatus(view.state) === "active" && acceptCompletion(view)) {
                  return true;
                }
                return indentMore(view);
              },
            },
            {
              key: "Shift-Tab",
              run: (view) => {
                if (prevSnippetField(view)) return true;
                return indentLess(view);
              },
            },
            {
              key: "Enter",
              run: acceptCompletionOnEnter,
            },
            {
              key: "ArrowDown",
              run: moveCompletionSelection(true),
            },
            {
              key: "ArrowUp",
              run: moveCompletionSelection(false),
            },
            {
              key: "PageDown",
              run: moveCompletionSelection(true, "page"),
            },
            {
              key: "PageUp",
              run: moveCompletionSelection(false, "page"),
            },
            {
              key: "Escape",
              run: (view) => closeCompletion(view) || dismissSignatureHelp(view),
            },
            {
              key: "Ctrl-Space",
              run: startCompletion,
            },
            {
              key: "Mod-d",
              run: selectNextOccurrence,
              preventDefault: true,
            },
            {
              key: "Shift-Alt-f",
              run: () => {
                onRequestFormatRef.current();
                return true;
              },
              preventDefault: true,
            },
          ]),
        ),
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          ...foldKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const nextDoc = update.state.doc.toString();
            onChangeRef.current(nextDoc);
            scheduleLspSync(currentTabIdRef.current, nextDoc, false);
          }
          if (update.selectionSet || update.docChanged) {
            const mainSel = update.state.selection.main;
            const head = mainSel.head;
            const line = update.state.doc.lineAt(head);
            onCursorRef.current({ line: line.number, col: head - line.from + 1 });

            if (onSelectionRef.current) {
              if (mainSel.empty) {
                onSelectionRef.current(null);
              } else {
                const startLine = update.state.doc.lineAt(mainSel.from).number;
                const endLine = update.state.doc.lineAt(mainSel.to).number;
                const selectedCode = update.state.doc
                  .sliceString(mainSel.from, mainSel.to)
                  .slice(0, 4000);
                onSelectionRef.current({
                  startLine,
                  endLine,
                  code: selectedCode,
                });
              }
            }
          }
          if (vimEnabledRef.current) {
            onVimStatusRef.current(readVimModeLabel(update.view));
          }
        }),
      ],
    });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const initialState = createState(
      value,
      language,
      resolvedTheme,
      fontSize,
      fontFamily,
      vimMode,
      snippets,
    );
    const view = new EditorView({ state: initialState, parent: host });
    viewRef.current = view;
    currentTabIdRef.current = tabId;
    currentStateKeyRef.current = `${tabId}:${language}`;
    onVimStatusRef.current(vimMode ? readVimModeLabel(view) : null);
    if (language === "cpp") {
      scheduleLspSync(tabId, value, true);
    }

    return () => {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      view.destroy();
      viewRef.current = null;
    };
    // Mount once; tab swaps and compartment updates are handled by dedicated effects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    const nextKey = `${tabId}:${language}`;
    if (currentStateKeyRef.current !== nextKey) {
      statesByTabRef.current.set(currentStateKeyRef.current, view.state);
      currentStateKeyRef.current = nextKey;
      currentTabIdRef.current = tabId;

      const cached = statesByTabRef.current.get(nextKey);
      const nextState =
        cached && cached.doc.toString() === value
          ? cached
          : createState(value, language, resolvedTheme, fontSize, fontFamily, vimMode, snippets);

      view.setState(nextState);
      view.dispatch({
        effects: [
          langCompartment.current.reconfigure(languageExtension(language)),
          themeCompartment.current.reconfigure(
            createEditorTheme(resolvedTheme, fontSize, fontFamily),
          ),
          vimCompartment.current.reconfigure(vimMode ? vim() : []),
          completionCompartment.current.reconfigure(
            completionExtension(language, snippets, lspCtxRef.current),
          ),
        ],
      });
      onVimStatusRef.current(vimMode ? readVimModeLabel(view) : null);
      if (language === "cpp") {
        scheduleLspSync(tabId, value, true);
      }
      return;
    }

    const currentDoc = view.state.doc.toString();
    if (currentDoc !== value) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
      });
    }
  }, [tabId, value, language, resolvedTheme, fontSize, fontFamily, vimMode, snippets]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        langCompartment.current.reconfigure(languageExtension(language)),
        completionCompartment.current.reconfigure(
          completionExtension(language, snippets, lspCtxRef.current),
        ),
      ],
    });
    if (language === "cpp") {
      scheduleLspSync(currentTabIdRef.current, view.state.doc.toString(), true);
    }
  }, [language, snippets]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartment.current.reconfigure(
        createEditorTheme(resolvedTheme, fontSize, fontFamily),
      ),
    });
  }, [resolvedTheme, fontSize, fontFamily]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: vimCompartment.current.reconfigure(vimMode ? vim() : []),
    });
    onVimStatusRef.current(vimMode ? readVimModeLabel(view) : null);
  }, [vimMode]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const cmDiags = diagnosticsToCmLint(diagnostics, view.state.doc);
    view.dispatch(setDiagnostics(view.state, cmDiags));
  }, [diagnostics, tabId]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !jumpRequest) return;
    const lineNum = Math.max(1, Math.min(view.state.doc.lines, jumpRequest.line));
    const line = view.state.doc.line(lineNum);
    view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: "center" }),
    });
    view.focus();
  }, [jumpRequest]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !formatRequest || formatRequest.tabId !== currentTabIdRef.current) return;

    if (currentLanguageRef.current !== "cpp") {
      onToastRef.current("코드 포매팅은 현재 C++에서 지원됩니다.");
      return;
    }

    const docSnapshot = view.state.doc.toString();
    const targetTabId = currentTabIdRef.current;
    void ipc
      .lspFormatDocument(targetTabId, docSnapshot, currentFilePathRef.current)
      .then((edits) => {
        const latestView = viewRef.current;
        if (!latestView || currentTabIdRef.current !== targetTabId) return;
        if (latestView.state.doc.toString() !== docSnapshot) return;

        if (edits.length === 0) {
          onToastRef.current("이미 포맷이 정렬되어 있습니다.");
          return;
        }
        const changes = lspEditsToCmChanges(latestView.state.doc, edits);
        latestView.dispatch({ changes });
        onToastRef.current("C++ 코드 포매팅 완료");
      })
      .catch((err) => {
        onToastRef.current(`포매팅 불가: ${String(err)}`, "error");
      });
  }, [formatRequest]);

  return <div ref={hostRef} className="h-full w-full min-h-0 overflow-hidden" />;
}
