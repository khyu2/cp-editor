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
import { useEffect, useRef } from "react";
import { createEditorTheme, diagnosticsToCmLint } from "@/features/editor/editorTheme";
import type { Diagnostic, Language } from "@/types/ipc";

interface CodeEditorProps {
  tabId: string;
  value: string;
  language: Language;
  resolvedTheme: "dark" | "light";
  fontSize: number;
  diagnostics: Diagnostic[];
  jumpRequest: { line: number; nonce: number } | null;
  onChange: (nextCode: string) => void;
  onCursorChange: (pos: { line: number; col: number }) => void;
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

export function CodeEditor({
  tabId,
  value,
  language,
  resolvedTheme,
  fontSize,
  diagnostics,
  jumpRequest,
  onChange,
  onCursorChange,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const statesByTabRef = useRef<Map<string, EditorState>>(new Map());
  const currentTabIdRef = useRef(tabId);
  const langCompartment = useRef(new Compartment());
  const themeCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onCursorRef = useRef(onCursorChange);

  onChangeRef.current = onChange;
  onCursorRef.current = onCursorChange;

  const createState = (
    doc: string,
    lang: Language,
    theme: "dark" | "light",
    size: number,
  ): EditorState =>
    EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        indentOnInput(),
        indentUnit.of("    "),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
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
        }),
      ],
    });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const initialState = createState(value, language, resolvedTheme, fontSize);
    const view = new EditorView({ state: initialState, parent: host });
    viewRef.current = view;
    currentTabIdRef.current = tabId;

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
      // Persist previous tab's isolated undo history & selection before switching.
      statesByTabRef.current.set(currentTabIdRef.current, view.state);
      currentTabIdRef.current = tabId;

      const cached = statesByTabRef.current.get(tabId);
      const nextState =
        cached && cached.doc.toString() === value
          ? cached
          : createState(value, language, resolvedTheme, fontSize);

      view.setState(nextState);
      view.dispatch({
        effects: [
          langCompartment.current.reconfigure(languageExtension(language)),
          themeCompartment.current.reconfigure(
            createEditorTheme(resolvedTheme, fontSize),
          ),
        ],
      });
      return;
    }

    const currentDoc = view.state.doc.toString();
    if (currentDoc !== value) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
      });
    }
  }, [tabId, value, language, resolvedTheme, fontSize]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langCompartment.current.reconfigure(languageExtension(language)),
    });
  }, [language]);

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
