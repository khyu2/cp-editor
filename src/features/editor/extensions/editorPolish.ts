import { RangeSetBuilder, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

const INDENT_STEP = 4;
const indentGuideMark = Decoration.mark({ class: "cm-indent-guide" });

function buildIndentGuides(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;

  for (const { from, to } of view.visibleRanges) {
    let lineNum = doc.lineAt(from).number;
    const endLine = doc.lineAt(to).number;

    while (lineNum <= endLine) {
      const line = doc.line(lineNum);
      const text = line.text;
      let leadingSpaces = 0;
      while (leadingSpaces < text.length && text.charCodeAt(leadingSpaces) === 32) {
        leadingSpaces += 1;
      }

      if (leadingSpaces >= INDENT_STEP && leadingSpaces < text.length) {
        for (let col = INDENT_STEP; col < leadingSpaces; col += INDENT_STEP) {
          const pos = line.from + col;
          builder.add(pos, pos + 1, indentGuideMark);
        }
      }
      lineNum += 1;
    }
  }

  return builder.finish();
}

export const indentGuidesExtension: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildIndentGuides(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildIndentGuides(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

const bracketMarks = [
  Decoration.mark({ class: "cm-bracket-depth-0" }),
  Decoration.mark({ class: "cm-bracket-depth-1" }),
  Decoration.mark({ class: "cm-bracket-depth-2" }),
];

function buildBracketColors(view: EditorView): DecorationSet {
  const doc = view.state.doc;
  // Cap full-doc scan for very huge pasted files to keep typing 60fps.
  if (doc.length > 200_000) {
    return Decoration.none;
  }

  const text = doc.toString();
  const ranges = view.visibleRanges;
  if (ranges.length === 0) return Decoration.none;
  const minVis = ranges[0].from;
  const maxVis = ranges[ranges.length - 1].to;

  const builder = new RangeSetBuilder<Decoration>();
  let depth = 0;
  let inLineComment = false;
  let inBlockComment = false;
  let quote: string | null = null;
  let escaped = false;

  for (let i = 0; i < text.length && i <= maxVis; i += 1) {
    const ch = text[i];
    const next = i + 1 < text.length ? text[i + 1] : "";

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote || ch === "\n") {
        quote = null;
      }
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (ch === "(" || ch === "[" || ch === "{") {
      if (i >= minVis && i < maxVis) {
        builder.add(i, i + 1, bracketMarks[depth % bracketMarks.length]);
      }
      depth += 1;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
      if (i >= minVis && i < maxVis) {
        builder.add(i, i + 1, bracketMarks[depth % bracketMarks.length]);
      }
    }
  }

  return builder.finish();
}

export const bracketPairColorizationExtension: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildBracketColors(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildBracketColors(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);
