import { describe, expect, it } from "vitest";
import {
  parseSnippetFile,
  serializeSnippetFile,
} from "@/features/settings/snippetJson";

describe("snippetJson helpers", () => {
  it("parses JSONC with comments, URLs inside strings, and trailing commas", () => {
    const raw = `{
      // starter comment
      "Fast I/O": {
        "prefix": ["fastio", "fio",],
        "body": [
          "// https://example.com",
          "ios::sync_with_stdio(false);",
          "$0",
        ],
        "description": "빠른 입출력",
      },
    }`;

    const res = parseSnippetFile(raw);
    expect(res.error).toBeNull();
    expect(res.items).toHaveLength(1);
    expect(res.items[0].name).toBe("Fast I/O");
    expect(res.items[0].prefixes).toEqual(["fastio", "fio"]);
    expect(res.items[0].body).toContain("// https://example.com");
    expect(res.items[0].description).toBe("빠른 입출력");
  });

  it("round-trips form items to valid VS Code snippets JSON", () => {
    const json = serializeSnippetFile([
      {
        id: "1",
        name: "For Loop",
        prefixes: ["fori"],
        description: "0..n 반복문",
        body: "for (int ${1:i} = 0; ${1:i} < ${2:n}; ++${1:i}) {\n    $0\n}",
      },
    ]);

    const reparsed = parseSnippetFile(json);
    expect(reparsed.error).toBeNull();
    expect(reparsed.items).toHaveLength(1);
    expect(reparsed.items[0].prefixes).toEqual(["fori"]);
    expect(reparsed.items[0].body).toContain("for (int ${1:i}");
  });
});
