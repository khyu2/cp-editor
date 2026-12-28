import { describe, expect, it } from "vitest";
import { parseAiMarkdown, tokenizeInline } from "@/features/ai/aiMarkdown";

describe("parseAiMarkdown", () => {
  it("extracts cp-testcase counterexample blocks cleanly", () => {
    const md = [
      "### 반례 분석",
      "Line 12에서 음수 입력을 처리하지 못합니다.",
      "```cp-testcase",
      "---input---",
      "3",
      "-5 -2 -8",
      "---expected---",
      "-2",
      "---reason---",
      "모든 수가 음수일 때 초기값 0이 남는 반례",
      "```",
    ].join("\n");

    const blocks = parseAiMarkdown(md);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toEqual({ type: "heading", level: 3, text: "반례 분석" });
    expect(blocks[2]).toEqual({
      type: "testcase",
      input: "3\n-5 -2 -8",
      expected: "-2",
      reason: "모든 수가 음수일 때 초기값 0이 남는 반례",
    });
  });

  it("parses inline Line N references inside plain text and backticks", () => {
    const tokens = tokenizeInline("`Line 14`와 Line 20:5에서 **오버플로** 발생");
    expect(tokens).toEqual([
      { type: "lineRef", label: "Line 14", line: 14 },
      { type: "text", text: "와 " },
      { type: "lineRef", label: "Line 20:5", line: 20 },
      { type: "text", text: "에서 " },
      { type: "bold", text: "오버플로" },
      { type: "text", text: " 발생" },
    ]);
  });
});
