import type {
  CompanionProblemPayload,
  Language,
  TabAiSession,
  TabSession,
  TestCaseInput,
} from "@/types/ipc";

export function createEmptyAiSession(): TabAiSession {
  return {
    messages: [],
    hintLevel: 0,
    solutionUnlocked: false,
  };
}

export function normalizeTabSession(tab: TabSession): TabSession {
  return {
    ...tab,
    problemStatement: tab.problemStatement ?? null,
    aiSession: tab.aiSession
      ? {
          messages: tab.aiSession.messages ?? [],
          hintLevel: tab.aiSession.hintLevel ?? 0,
          solutionUnlocked: Boolean(tab.aiSession.solutionUnlocked),
        }
      : createEmptyAiSession(),
  };
}

export function generateId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createTestCase(input = "", expected = ""): TestCaseInput {
  return {
    id: generateId("tc"),
    input,
    expected,
  };
}

export function createScratchTab(
  language: Language,
  templates: Record<Language, string>,
  existingCount: number,
): TabSession {
  const ext = language === "cpp" ? "cpp" : language === "python" ? "py" : "java";
  return {
    id: generateId("tab"),
    title: `scratch-${existingCount + 1}.${ext}`,
    language,
    code: templates[language] ?? "",
    filePath: null,
    dirty: false,
    problem: null,
    checker: { type: "tokenIgnoreWhitespace" },
    testCases: [createTestCase("", "")],
    problemStatement: null,
    aiSession: createEmptyAiSession(),
  };
}

export interface CompanionMergeResult {
  tabs: TabSession[];
  activeTabId: string;
  focusedExisting: boolean;
}

/**
 * Merges an incoming Competitive Companion payload:
 * - If a tab with the exact same problem URL already exists, focuses it without losing user code.
 * - Otherwise creates a new tab tagged with batchId/group metadata for Contest grouping.
 */
export function mergeCompanionProblem(
  tabs: TabSession[],
  payload: CompanionProblemPayload,
  defaultLanguage: Language,
  templates: Record<Language, string>,
): CompanionMergeResult {
  const normalizedUrl = payload.url.trim();
  if (normalizedUrl.length > 0) {
    const existing = tabs.find(
      (t) => t.problem?.url && t.problem.url.trim() === normalizedUrl,
    );
    if (existing) {
      return {
        tabs,
        activeTabId: existing.id,
        focusedExisting: true,
      };
    }
  }

  const testCases: TestCaseInput[] =
    payload.tests.length > 0
      ? payload.tests.map((t) => createTestCase(t.input, t.output))
      : [createTestCase("", "")];

  const newTab: TabSession = {
    id: generateId("tab"),
    title: payload.name,
    language: defaultLanguage,
    code: templates[defaultLanguage] ?? "",
    filePath: null,
    dirty: false,
    problem: {
      name: payload.name,
      group: payload.group.trim() || null,
      url: normalizedUrl || null,
      timeLimitMs: payload.timeLimitMs,
      memoryLimitMb: payload.memoryLimitMb,
      batchId: payload.batchId,
      batchSize: payload.batchSize,
    },
    checker: { type: "tokenIgnoreWhitespace" },
    testCases,
    problemStatement: null,
    aiSession: createEmptyAiSession(),
  };

  return {
    tabs: [...tabs, newTab],
    activeTabId: newTab.id,
    focusedExisting: false,
  };
}

export interface TabGroupSegment {
  key: string;
  label: string | null;
  tabs: TabSession[];
}

/**
 * Groups tabs belonging to the same Competitive Companion contest (shared batchId or shared group with 2+ tabs)
 * while keeping single scratchpads/standalone problems flat.
 */
export function groupTabsForBar(tabs: TabSession[]): TabGroupSegment[] {
  const groupCounts = new Map<string, number>();

  for (const tab of tabs) {
    const gKey = contestKeyOf(tab);
    if (gKey) {
      groupCounts.set(gKey, (groupCounts.get(gKey) ?? 0) + 1);
    }
  }

  const segments: TabGroupSegment[] = [];
  const placedGroup = new Map<string, TabGroupSegment>();

  for (const tab of tabs) {
    const gKey = contestKeyOf(tab);
    const isMultiContest = gKey !== null && (groupCounts.get(gKey) ?? 0) > 1;
    const isBatchContest =
      tab.problem?.batchSize !== null &&
      tab.problem?.batchSize !== undefined &&
      tab.problem.batchSize > 1;

    if (gKey && (isMultiContest || isBatchContest)) {
      const existing = placedGroup.get(gKey);
      if (existing) {
        existing.tabs.push(tab);
      } else {
        const segment: TabGroupSegment = {
          key: gKey,
          label: shortenGroupLabel(tab.problem?.group ?? "Contest"),
          tabs: [tab],
        };
        placedGroup.set(gKey, segment);
        segments.push(segment);
      }
    } else {
      segments.push({
        key: tab.id,
        label: null,
        tabs: [tab],
      });
    }
  }

  return segments;
}

function contestKeyOf(tab: TabSession): string | null {
  if (!tab.problem) return null;
  if (tab.problem.batchId) return `batch:${tab.problem.batchId}`;
  if (tab.problem.group) return `group:${tab.problem.group}`;
  return null;
}

function shortenGroupLabel(group: string): string {
  const parts = group.split(" - ");
  const candidate = parts.length > 1 ? parts[parts.length - 1] : group;
  return candidate.length > 22 ? `${candidate.slice(0, 21)}…` : candidate;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatMemoryKb(kb: number): string {
  if (kb < 1024) return `${kb} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function languageLabel(lang: Language): string {
  switch (lang) {
    case "cpp":
      return "C++";
    case "python":
      return "Python";
    case "java":
      return "Java";
  }
}
