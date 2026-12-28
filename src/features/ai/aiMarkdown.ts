export interface CounterexampleBlock {
  type: "testcase";
  input: string;
  expected: string;
  reason: string;
}

export interface CodeBlock {
  type: "code";
  language: string;
  code: string;
}

export interface HeadingBlock {
  type: "heading";
  level: number;
  text: string;
}

export interface ListBlock {
  type: "list";
  ordered: boolean;
  items: string[];
}

export interface ParagraphBlock {
  type: "paragraph";
  text: string;
}

export type MarkdownBlock =
  | CounterexampleBlock
  | CodeBlock
  | HeadingBlock
  | ListBlock
  | ParagraphBlock;

export type InlineToken =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "code"; text: string }
  | { type: "lineRef"; label: string; line: number };

export function parseCounterexampleBlock(raw: string): CounterexampleBlock {
  const inputMarker = "---input---";
  const expectedMarker = "---expected---";
  const reasonMarker = "---reason---";

  const idxInput = raw.indexOf(inputMarker);
  const idxExpected = raw.indexOf(expectedMarker);
  const idxReason = raw.indexOf(reasonMarker);

  if (idxInput === -1) {
    return {
      type: "testcase",
      input: raw.trim(),
      expected: "",
      reason: "",
    };
  }

  const inputStart = idxInput + inputMarker.length;
  const inputEnd =
    idxExpected !== -1 ? idxExpected : idxReason !== -1 ? idxReason : raw.length;
  const input = raw.slice(inputStart, inputEnd).replace(/^\r?\n/, "").replace(/\r?\n$/, "");

  let expected = "";
  if (idxExpected !== -1) {
    const expStart = idxExpected + expectedMarker.length;
    const expEnd = idxReason !== -1 && idxReason > idxExpected ? idxReason : raw.length;
    expected = raw.slice(expStart, expEnd).replace(/^\r?\n/, "").replace(/\r?\n$/, "");
  }

  let reason = "";
  if (idxReason !== -1) {
    reason = raw.slice(idxReason + reasonMarker.length).trim();
  }

  return { type: "testcase", input, expected, reason };
}

export function parseAiMarkdown(markdown: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block (including custom cp-testcase block)
    const fenceMatch = line.match(/^```([\w-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1].toLowerCase();
      const bodyLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].match(/^```\s*$/)) {
        bodyLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence

      const body = bodyLines.join("\n");
      if (lang === "cp-testcase") {
        blocks.push(parseCounterexampleBlock(body));
      } else {
        blocks.push({ type: "code", language: lang, code: body });
      }
      continue;
    }

    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Unordered list
    if (line.match(/^\s*[-*•]\s+/)) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*[-*•]\s+(.*)$/);
        if (!m) break;
        items.push(m[1].trim());
        i += 1;
      }
      blocks.push({ type: "list", ordered: false, items });
      continue;
    }

    // Ordered list
    if (line.match(/^\s*\d+\.\s+/)) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*\d+\.\s+(.*)$/);
        if (!m) break;
        items.push(m[1].trim());
        i += 1;
      }
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }

    // Paragraph (accumulate until blank line or structural marker)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].match(/^```/) &&
      !lines[i].match(/^#{1,4}\s+/) &&
      !lines[i].match(/^\s*[-*•]\s+/) &&
      !lines[i].match(/^\s*\d+\.\s+/)
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", text: paraLines.join("\n") });
    }
  }

  return blocks;
}

/**
 * Tokenizes inline markdown (`code`, **bold**, and clickable Line N references).
 */
export function tokenizeInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern =
    /(`[^`\n]+`|\*\*[^*\n]+\*\*|\bLine\s+(\d+)(?::\d+)?\b)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null = pattern.exec(text);

  while (match !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", text: text.slice(lastIndex, match.index) });
    }

    const full = match[0];
    if (full.startsWith("`") && full.endsWith("`")) {
      const inner = full.slice(1, -1);
      const lineInsideCode = inner.match(/^Line\s+(\d+)(?::\d+)?$/i);
      if (lineInsideCode) {
        tokens.push({
          type: "lineRef",
          label: inner,
          line: Number(lineInsideCode[1]),
        });
      } else {
        tokens.push({ type: "code", text: inner });
      }
    } else if (full.startsWith("**") && full.endsWith("**")) {
      tokens.push({ type: "bold", text: full.slice(2, -2) });
    } else if (match[2]) {
      tokens.push({
        type: "lineRef",
        label: full,
        line: Number(match[2]),
      });
    } else {
      tokens.push({ type: "text", text: full });
    }

    lastIndex = pattern.lastIndex;
    match = pattern.exec(text);
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", text: text.slice(lastIndex) });
  }

  return tokens;
}
