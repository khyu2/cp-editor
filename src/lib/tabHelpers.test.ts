import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES } from "@/lib/ipc";
import {
  createScratchTab,
  formatMemoryKb,
  groupTabsForBar,
  mergeCompanionProblem,
} from "@/lib/tabHelpers";
import type { CompanionProblemPayload } from "@/types/ipc";

const samplePayload = (
  overrides: Partial<CompanionProblemPayload> = {},
): CompanionProblemPayload => ({
  name: "A. Watermelon",
  group: "Codeforces - Round 4",
  url: "https://codeforces.com/problemset/problem/4/A",
  timeLimitMs: 1000,
  memoryLimitMb: 64,
  batchId: "b-1",
  batchSize: 2,
  tests: [{ input: "8\n", output: "YES\n" }],
  ...overrides,
});

describe("mergeCompanionProblem", () => {
  it("focuses existing tab when receiving duplicate problem URL", () => {
    const initial = [createScratchTab("cpp", DEFAULT_TEMPLATES, 0)];
    const first = mergeCompanionProblem(
      initial,
      samplePayload(),
      "cpp",
      DEFAULT_TEMPLATES,
    );
    expect(first.focusedExisting).toBe(false);
    expect(first.tabs).toHaveLength(2);

    const second = mergeCompanionProblem(
      first.tabs,
      samplePayload({ tests: [{ input: "4\n", output: "YES\n" }] }),
      "cpp",
      DEFAULT_TEMPLATES,
    );
    expect(second.focusedExisting).toBe(true);
    expect(second.activeTabId).toBe(first.activeTabId);
    expect(second.tabs).toHaveLength(2);
  });

  it("groups multi-problem contest tabs under a shared batch segment", () => {
    const t0 = createScratchTab("cpp", DEFAULT_TEMPLATES, 0);
    const r1 = mergeCompanionProblem([t0], samplePayload(), "cpp", DEFAULT_TEMPLATES);
    const r2 = mergeCompanionProblem(
      r1.tabs,
      samplePayload({
        name: "B. Before an Exam",
        url: "https://codeforces.com/problemset/problem/4/B",
      }),
      "cpp",
      DEFAULT_TEMPLATES,
    );

    const groups = groupTabsForBar(r2.tabs);
    expect(groups).toHaveLength(2);
    expect(groups[0].label).toBeNull();
    expect(groups[1].label).toBe("Round 4");
    expect(groups[1].tabs).toHaveLength(2);
  });
});

describe("formatMemoryKb", () => {
  it("formats KB under 1MB and MB at or above 1MB", () => {
    expect(formatMemoryKb(512)).toBe("512 KB");
    expect(formatMemoryKb(1024)).toBe("1.0 MB");
    expect(formatMemoryKb(12800)).toBe("12.5 MB");
  });
});
