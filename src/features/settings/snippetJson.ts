export interface EditableSnippet {
  id: string;
  name: string;
  prefixes: string[];
  description: string;
  body: string;
  scope?: string;
}

/**
 * Strips JSONC comments (// and /* *\/) and trailing commas while preserving strings.
 * Mirrors the Rust backend parser in `src-tauri/src/storage/snippets.rs`.
 */
export function stripJsonc(input: string): string {
  let noComments = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inString) {
      noComments += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      noComments += ch;
      continue;
    }

    if (ch === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n") {
        i += 1;
      }
      if (i < input.length) noComments += "\n";
      continue;
    }

    if (ch === "/" && input[i + 1] === "*") {
      i += 2;
      while (i + 1 < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        i += 1;
      }
      i += 1;
      continue;
    }

    noComments += ch;
  }

  let out = "";
  inString = false;
  escaped = false;
  for (let i = 0; i < noComments.length; i += 1) {
    const ch = noComments[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < noComments.length && /\s/.test(noComments[j])) {
        j += 1;
      }
      if (noComments[j] === "}" || noComments[j] === "]") {
        continue;
      }
    }
    out += ch;
  }

  return out;
}

export function parseSnippetFile(rawJsonc: string): {
  items: EditableSnippet[];
  error: string | null;
} {
  const cleaned = stripJsonc(rawJsonc).trim();
  if (!cleaned) return { items: [], error: null };

  try {
    const parsed = JSON.parse(cleaned) as Record<
      string,
      {
        prefix?: string | string[];
        body?: string | string[];
        description?: string;
        scope?: string;
      }
    >;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { items: [], error: "스니펫 JSON 루트는 객체({})여야 합니다." };
    }

    const items: EditableSnippet[] = [];
    let idx = 0;
    for (const [name, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== "object") continue;
      const rawPrefix = entry.prefix;
      const prefixes = (Array.isArray(rawPrefix) ? rawPrefix : [rawPrefix ?? ""])
        .map((p) => String(p).trim())
        .filter(Boolean);
      const rawBody = entry.body;
      const body = Array.isArray(rawBody)
        ? rawBody.map(String).join("\n")
        : String(rawBody ?? "");

      items.push({
        id: `snip-${idx++}-${name}`,
        name,
        prefixes,
        description: typeof entry.description === "string" ? entry.description : "",
        body,
        scope: typeof entry.scope === "string" ? entry.scope : undefined,
      });
    }

    return { items, error: null };
  } catch (err) {
    return { items: [], error: String(err) };
  }
}

export function serializeSnippetFile(items: EditableSnippet[]): string {
  const out: Record<
    string,
    {
      prefix: string | string[];
      body: string[];
      description?: string;
      scope?: string;
    }
  > = {};

  for (const item of items) {
    const baseName = item.name.trim() || item.prefixes[0] || "Untitled Snippet";
    let key = baseName;
    let suffix = 2;
    while (key in out) {
      key = `${baseName} (${suffix++})`;
    }

    const prefixes = item.prefixes.map((p) => p.trim()).filter(Boolean);
    if (prefixes.length === 0) continue;

    const lines = item.body.replace(/\r\n/g, "\n").split("\n");
    const entry: {
      prefix: string | string[];
      body: string[];
      description?: string;
      scope?: string;
    } = {
      prefix: prefixes.length === 1 ? prefixes[0] : prefixes,
      body: lines,
    };

    if (item.description.trim()) {
      entry.description = item.description.trim();
    }
    if (item.scope?.trim()) {
      entry.scope = item.scope.trim();
    }

    out[key] = entry;
  }

  return `${JSON.stringify(out, null, 2)}\n`;
}
