import type {
  CompanionProblemPayload,
  Language,
  ProblemPlatform,
  ProblemRecord,
  ProblemSolutionRecord,
  ProblemStatus,
  TabAiSession,
  TabSession,
  TestCaseInput,
  Verdict,
} from "@/types/ipc";

export function createEmptyAiSession(): TabAiSession {
  return {
    messages: [],
    hintLevel: 0,
    solutionUnlocked: false,
  };
}

export function inferPlatformFromUrl(
  url?: string | null,
  group?: string | null,
): ProblemPlatform {
  const combined = `${url ?? ""} ${group ?? ""}`.toLowerCase();
  if (combined.includes("acmicpc.net") || combined.includes("baekjoon") || combined.includes("boj")) {
    return "boj";
  }
  if (combined.includes("codeforces")) return "codeforces";
  if (combined.includes("atcoder")) return "atcoder";
  if (combined.includes("programmers")) return "programmers";
  if (combined.includes("leetcode")) return "leetcode";
  return "custom";
}

export function normalizeTabSession(tab: TabSession): TabSession {
  const codeByLanguage: Partial<Record<Language, string>> = {
    ...(tab.codeByLanguage ?? {}),
    [tab.language]: tab.code,
  };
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
    problemId: tab.problemId ?? null,
    platform:
      tab.platform ??
      (tab.problem ? inferPlatformFromUrl(tab.problem.url, tab.problem.group) : null),
    problemStatus: tab.problemStatus ?? null,
    problemDifficulty: tab.problemDifficulty ?? null,
    problemTags: tab.problemTags ?? [],
    codeByLanguage,
    solutionVerdicts: tab.solutionVerdicts ?? {},
    noteMarkdown: tab.noteMarkdown ?? "",
  };
}

export function problemRecordToTab(
  record: ProblemRecord,
  templates: Record<Language, string>,
): TabSession {
  const codeByLanguage: Partial<Record<Language, string>> = {};
  const solutionVerdicts: Partial<Record<Language, Verdict>> = {};

  for (const lang of ["cpp", "python", "java"] as const) {
    const sol = record.solutions[lang];
    if (sol) {
      codeByLanguage[lang] = sol.code;
      if (sol.lastVerdict) {
        solutionVerdicts[lang] = sol.lastVerdict;
      }
    }
  }

  const activeLang = record.activeLanguage;
  const activeCode = codeByLanguage[activeLang] ?? templates[activeLang] ?? "";
  codeByLanguage[activeLang] = activeCode;

  return {
    id: generateId("tab"),
    title: record.title,
    language: activeLang,
    code: activeCode,
    filePath: null,
    dirty: false,
    problem: {
      name: record.title,
      group: record.groupName,
      url: record.url,
      timeLimitMs: record.timeLimitMs,
      memoryLimitMb: record.memoryLimitMb,
      batchId: null,
      batchSize: null,
    },
    checker: record.checker,
    testCases:
      record.testCases.length > 0 ? record.testCases : [createTestCase("", "")],
    problemStatement: record.problemStatement ?? null,
    aiSession: record.aiSession ?? createEmptyAiSession(),
    problemId: record.id,
    platform: record.platform,
    problemStatus: record.status,
    problemDifficulty: record.difficulty,
    problemTags: record.tags ?? [],
    codeByLanguage,
    solutionVerdicts,
    noteMarkdown: record.noteMarkdown ?? "",
  };
}

export function tabToProblemRecord(
  tab: TabSession,
  defaultTimeLimitMs: number,
  defaultMemoryLimitMb: number,
): ProblemRecord | null {
  if (!tab.problemId) return null;

  const now = Date.now();
  const mergedCodes: Partial<Record<Language, string>> = {
    ...(tab.codeByLanguage ?? {}),
    [tab.language]: tab.code,
  };

  const solutions: Partial<Record<Language, ProblemSolutionRecord>> = {};
  for (const lang of ["cpp", "python", "java"] as const) {
    const code = mergedCodes[lang];
    if (code !== undefined) {
      solutions[lang] = {
        language: lang,
        code,
        lastVerdict: tab.solutionVerdicts?.[lang] ?? null,
        updatedAt: now,
      };
    }
  }

  return {
    id: tab.problemId,
    title: tab.problem?.name ?? tab.title,
    platform:
      tab.platform ?? inferPlatformFromUrl(tab.problem?.url, tab.problem?.group),
    groupName: tab.problem?.group ?? null,
    url: tab.problem?.url ?? null,
    status: (tab.problemStatus ?? "todo") as ProblemStatus,
    difficulty: tab.problemDifficulty ?? null,
    timeLimitMs: tab.problem?.timeLimitMs ?? defaultTimeLimitMs,
    memoryLimitMb: tab.problem?.memoryLimitMb ?? defaultMemoryLimitMb,
    checker: tab.checker,
    activeLanguage: tab.language,
    problemStatement: tab.problemStatement ?? null,
    noteMarkdown: tab.noteMarkdown ?? "",
    tags: tab.problemTags ?? [],
    solutions,
    testCases: tab.testCases,
    aiSession: tab.aiSession ?? createEmptyAiSession(),
    createdAt: now,
    updatedAt: now,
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
    problemId: null,
    platform: null,
    problemStatus: null,
    problemDifficulty: null,
    problemTags: [],
    codeByLanguage: { [language]: templates[language] ?? "" },
    solutionVerdicts: {},
    noteMarkdown: "",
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
    problemId: null,
    platform: inferPlatformFromUrl(normalizedUrl || null, payload.group.trim() || null),
    problemStatus: "todo",
    problemDifficulty: null,
    problemTags: [],
    codeByLanguage: { [defaultLanguage]: templates[defaultLanguage] ?? "" },
    solutionVerdicts: {},
    noteMarkdown: "",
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
