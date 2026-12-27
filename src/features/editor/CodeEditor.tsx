import { autocompletion, closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { python } from "@codemirror/lang-python";
import { bracketMatching, indentOnInput, indentUnit } from "@codemirror/language";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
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
import { createCpCompletionSource } from "@/features/editor/completion/snippetSource";
import { createEditorTheme, diagnosticsToCmLint } from "@/features/editor/editorTheme";
import type { CodeSnippet, Diagnostic, Language } from "@/types/ipc";

interface CodeEditorProps {
  tabId: string;
  value: string;
  language: Language;
  resolvedTheme: "dark" | "light";
  fontSize: number;
  vimMode: boolean;
  snippets: CodeSnippet[];
  diagnostics: Diagnostic[];
  jumpRequest: { line: number; nonce: number } | null;
  onChange: (nextCode: string) => void;
  onCursorChange: (pos: { line: number; col: number }) => void;
  onVimStatusChange: (mode: string | null) => void;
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

function completionExtension(language: Language, snippets: CodeSnippet[]): Extension {
  return autocompletion({
    override: [createCpCompletionSource(language, snippets)],
    activateOnTyping: true,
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

export function CodeEditor({
  tabId,
  value,
  language,
  resolvedTheme,
  fontSize,
  vimMode,
  snippets,
  diagnostics,
  jumpRequest,
  onChange,
  onCursorChange,
  onVimStatusChange,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const statesByTabRef = useRef<Map<string, EditorState>>(new Map());
  const currentTabIdRef = useRef(tabId);
  const langCompartment = useRef(new Compartment());
  const themeCompartment = useRef(new Compartment());
  const vimCompartment = useRef(new Compartment());
  const completionCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onCursorRef = useRef(onCursorChange);
  const onVimStatusRef = useRef(onVimStatusChange);
  const vimEnabledRef = useRef(vimMode);

  onChangeRef.current = onChange;
  onCursorRef.current = onCursorChange;
  onVimStatusRef.current = onVimStatusChange;
  vimEnabledRef.current = vimMode;

  const createState = (
    doc: string,
    lang: Language,
    theme: "dark" | "light",
    size: number,
    isVim: boolean,
    userSnippets: CodeSnippet[],
  ): EditorState =>
    EditorState.create({
      doc,
      extensions: [
        vimCompartment.current.of(isVim ? vim() : []),
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        indentOnInput(),
        indentUnit.of("    "),
        bracketMatching(),
        closeBrackets(),
        completionCompartment.current.of(completionExtension(lang, userSnippets)),
        highlightSelectionMatches(),
        lintGutter(),
        langCompartment.current.of(languageExtension(lang)),
        themeCompartment.current.of(createEditorTheme(theme, size)),
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head;
            const line = update.state.doc.lineAt(head);
            onCursorRef.current({ line: line.number, col: head - line.from + 1 });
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
      vimMode,
      snippets,
    );
    const view = new EditorView({ state: initialState, parent: host });
    viewRef.current = view;
    currentTabIdRef.current = tabId;
    onVimStatusRef.current(vimMode ? readVimModeLabel(view) : null);

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount once; tab swaps and compartment updates are handled by dedicated effects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    if (currentTabIdRef.current !== tabId) {
      statesByTabRef.current.set(currentTabIdRef.current, view.state);
      currentTabIdRef.current = tabId;

      const cached = statesByTabRef.current.get(tabId);
      const nextState =
        cached && cached.doc.toString() === value
          ? cached
          : createState(value, language, resolvedTheme, fontSize, vimMode, snippets);

      view.setState(nextState);
      view.dispatch({
        effects: [
          langCompartment.current.reconfigure(languageExtension(language)),
          themeCompartment.current.reconfigure(createEditorTheme(resolvedTheme, fontSize)),
          vimCompartment.current.reconfigure(vimMode ? vim() : []),
          completionCompartment.current.reconfigure(completionExtension(language, snippets)),
        ],
      });
      onVimStatusRef.current(vimMode ? readVimModeLabel(view) : null);
      return;
    }

    const currentDoc = view.state.doc.toString();
    if (currentDoc !== value) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
      });
    }
  }, [tabId, value, language, resolvedTheme, fontSize, vimMode, snippets]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        langCompartment.current.reconfigure(languageExtension(language)),
        completionCompartment.current.reconfigure(completionExtension(language, snippets)),
      ],
    });
  }, [language, snippets]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartment.current.reconfigure(
        createEditorTheme(resolvedTheme, fontSize),
      ),
    });
  }, [resolvedTheme, fontSize]);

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

  return <div ref={hostRef} className="h-full w-full min-h-0 overflow-hidden" />;
}
