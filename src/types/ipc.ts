export type Language = "cpp" | "python" | "java";
export type ThemeMode = "dark" | "light" | "system";
export type DiagnosticSeverity = "error" | "warning" | "info";
export type Verdict =
  | "PENDING"
  | "RUNNING"
  | "AC"
  | "WA"
  | "TLE"
  | "MLE"
  | "RE"
  | "OLE"
  | "CE"
  | "KILLED";

export type DiffOp = "equal" | "delete" | "insert";
export type DiffViewMode = "side-by-side" | "unified";
export type OutputStreamKind = "stdout" | "stderr";

export interface Diagnostic {
  line: number;
  column: number | null;
  endLine?: number | null;
  endColumn?: number | null;
  severity: DiagnosticSeverity;
  message: string;
}

export type CheckerMode =
  | { type: "tokenIgnoreWhitespace" }
  | { type: "floatingPoint"; epsilon: number }
  | { type: "exact" };

export interface PreviewText {
  text: string;
  truncated: boolean;
  totalBytes: number;
}

export interface DiffLine {
  op: DiffOp;
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

export interface CompileOutcome {
  success: boolean;
  elapsedMs: number;
  stderr: string;
  diagnostics: Diagnostic[];
  cacheHit: boolean;
  pchUsed: boolean;
}

export interface CaseRunResult {
  caseId: string;
  verdict: Verdict;
  timeMs: number;
  memoryKb: number | null;
  exitCode: number | null;
  stdout: PreviewText;
  stderr: PreviewText;
  diff: DiffLine[];
  message: string | null;
  outputRefId: string | null;
}

export interface TestCaseInput {
  id: string;
  input: string;
  expected: string;
}

export interface LanguageProfile {
  label: string;
  compilerPath: string;
  runtimePath: string | null;
  compileFlags: string[];
  runFlags: string[];
}

export interface RunRequest {
  runId: string;
  tabId: string;
  language: Language;
  code: string;
  cases: TestCaseInput[];
  timeLimitMs: number;
  memoryLimitMb: number;
  checker: CheckerMode;
  oleLimitBytes?: number;
  maxConcurrency?: number;
}

export interface RunCompileEvent {
  runId: string;
  tabId: string;
  outcome: CompileOutcome;
}

export interface RunCaseStartEvent {
  runId: string;
  tabId: string;
  caseId: string;
}

export interface RunCaseFinishEvent {
  runId: string;
  tabId: string;
  result: CaseRunResult;
}

export interface RunCompletedEvent {
  runId: string;
  tabId: string;
  cancelled: boolean;
}

export interface ProblemMeta {
  name: string;
  group: string | null;
  url: string | null;
  timeLimitMs: number;
  memoryLimitMb: number;
  batchId: string | null;
  batchSize: number | null;
}

export interface TabSession {
  id: string;
  title: string;
  language: Language;
  code: string;
  filePath: string | null;
  dirty: boolean;
  problem: ProblemMeta | null;
  checker: CheckerMode;
  testCases: TestCaseInput[];
  problemStatement?: ProblemStatementCache | null;
  aiSession?: TabAiSession;
  problemId?: string | null;
  platform?: ProblemPlatform | null;
  problemStatus?: ProblemStatus | null;
  problemDifficulty?: string | null;
  problemTags?: string[];
  codeByLanguage?: Partial<Record<Language, string>>;
  solutionVerdicts?: Partial<Record<Language, Verdict>>;
  noteMarkdown?: string | null;
}

export interface HotExitSession {
  activeTabId: string | null;
  tabs: TabSession[];
}

export interface AppSettings {
  theme: ThemeMode;
  companionPort: number;
  defaultTimeLimitMs: number;
  defaultMemoryLimitMb: number;
  oleLimitKb: number;
  maxConcurrency: number;
  fontSize: number;
  fontFamily: string;
  vimMode: boolean;
  binaryCacheEnabled: boolean;
  cppPchEnabled: boolean;
  cppLspEnabled: boolean;
  clangdPath: string | null;
  formatOnSave: boolean;
  stripLocalOnCopy: boolean;
  javaForceMainOnCopy: boolean;
  profiles: Record<Language, LanguageProfile>;
  templates: Record<Language, string>;
  ai: AiSettings;
}

export interface DetectedToolchains {
  cpp: string[];
  python: string[];
  javac: string[];
  java: string[];
  recommended: Record<Language, LanguageProfile>;
}

export interface CompanionTest {
  input: string;
  output: string;
}

export interface CompanionProblemPayload {
  name: string;
  group: string;
  url: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  batchId: string | null;
  batchSize: number | null;
  tests: CompanionTest[];
}

export interface SidecarData {
  version: number;
  language: Language;
  problem: ProblemMeta | null;
  checker: CheckerMode;
  testCases: TestCaseInput[];
  problemStatement?: ProblemStatementCache | null;
}

export interface LoadedSourceFile {
  filePath: string;
  title: string;
  language: Language;
  code: string;
  sidecar: SidecarData | null;
}

export interface CompanionStatus {
  running: boolean;
  port: number;
  error: string | null;
}

export interface OutputChunk {
  text: string;
  offsetBytes: number;
  nextOffsetBytes: number;
  totalBytes: number;
  hasMore: boolean;
}

export interface PchStatusInfo {
  state: "ready" | "available" | "unsupported" | "disabled";
  detail: string;
}

export interface BuildCacheStats {
  entryCount: number;
  totalBytes: number;
}

export interface SubmissionCopyResult {
  code: string;
  strippedBlocks: number;
  renamedJavaClass: string | null;
  javaConstructorWarning: boolean;
  charCount: number;
}

export interface CodeSnippet {
  name: string;
  prefixes: string[];
  body: string;
  description: string | null;
  scope: Language[];
}

export interface SnippetBundle {
  snippets: CodeSnippet[];
  rawFiles: Record<string, string>;
}

export type LspStatusState =
  | "idle"
  | "downloading"
  | "starting"
  | "ready"
  | "fallback"
  | "disabled";

export interface LspStatusInfo {
  state: LspStatusState;
  source: "custom" | "managed" | "system" | null;
  binaryPath: string | null;
  managedInstalled: boolean;
  progressPercent: number | null;
  detail: string;
}

export interface LspDiagnosticsEvent {
  tabId: string;
  version: number;
  source: "clangd" | "fallback";
  diagnostics: Diagnostic[];
}

export interface LspCompletionItem {
  label: string;
  kind: string;
  detail: string | null;
  documentation: string | null;
  insertText: string;
  isSnippet: boolean;
  filterText: string | null;
  sortText: string | null;
}

export interface LspHoverResult {
  contents: string;
  startLine: number | null;
  startCol: number | null;
  endLine: number | null;
  endCol: number | null;
}

export interface LspSignatureParam {
  label: string;
}

export interface LspSignatureInfo {
  label: string;
  documentation: string | null;
  parameters: LspSignatureParam[];
  activeParameter: number | null;
}

export interface LspSignatureHelpResult {
  signatures: LspSignatureInfo[];
  activeSignature: number;
  activeParameter: number | null;
}

export interface LspTextEdit {
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
  newText: string;
}

export type AiProviderId =
  | "agy_cli"
  | "claude_cli"
  | "codex_cli"
  | "ollama"
  | "gemini_api"
  | "openrouter"
  | "openai_api"
  | "anthropic_api";

export type AiProviderKind = "cli" | "local" | "api";
export type AiSelectionMode = "auto" | "manual";

export interface AiModelOption {
  id: string;
  label: string;
}

export interface AiSettings {
  selectionMode: AiSelectionMode;
  selectedProviderId: AiProviderId | null;
  selectedModel: string | null;
  preferredModels: Partial<Record<AiProviderId, string>>;
  autoExplainOnError: boolean;
  ollamaBaseUrl: string;
  customCliPaths: Partial<Record<AiProviderId, string>>;
}

export type AiProviderStatusKind =
  | "ready"
  | "needs_login"
  | "needs_key"
  | "no_models"
  | "not_installed"
  | "unavailable";

export type AiKeySource = "keychain" | "env";

export interface AiProviderInfo {
  id: AiProviderId;
  kind: AiProviderKind;
  label: string;
  status: AiProviderStatusKind;
  detail: string;
  binaryPath: string | null;
  availableModels: string[];
  modelOptions: AiModelOption[];
  defaultModel: string;
  keySource: AiKeySource | null;
  hasStoredKey: boolean;
  loginCommand: string | null;
}

export interface AiDetectionSnapshot {
  providers: AiProviderInfo[];
  activeProviderId: AiProviderId | null;
  activeProviderLabel: string | null;
  activeModel: string | null;
  selectionMode: AiSelectionMode;
  keyringAvailable: boolean;
  checkedAt: number;
}

export interface ProblemStatementCache {
  text: string;
  source: "fetched" | "manual";
  status: "ready" | "manual_required" | "empty";
  sourceUrl: string | null;
  updatedAt: number;
}

export interface ProblemStatementFetchResult {
  status: "ready" | "manual_required" | "error";
  text: string | null;
  message: string;
  sourceUrl: string;
}

export type AiActionKind =
  | "explain_syntax_error"
  | "problem_hint"
  | "debug_failure"
  | "review_code"
  | "reveal_solution"
  | "summarize_note"
  | "free_chat";

export interface AiChatMessage {
  id: string;
  role: "user" | "assistant";
  action: AiActionKind;
  content: string;
  hintLevel?: number | null;
  providerLabel?: string | null;
  createdAt: number;
}

export interface TabAiSession {
  messages: AiChatMessage[];
  hintLevel: number;
  solutionUnlocked: boolean;
}

export interface AiSelectedRange {
  startLine: number;
  endLine: number;
  code: string;
}

export interface AiCaseContext {
  index: number;
  caseId: string;
  input: string;
  expected: string;
  verdict?: Verdict | null;
  timeMs?: number | null;
  memoryKb?: number | null;
  stdout?: string | null;
  stderr?: string | null;
  message?: string | null;
}

export interface AiChatRequest {
  requestId: string;
  tabId: string;
  action: AiActionKind;
  userMessage: string;
  language: Language;
  code: string;
  selection?: AiSelectedRange | null;
  problem?: ProblemMeta | null;
  problemStatement?: string | null;
  diagnostics: Diagnostic[];
  compileStderr?: string | null;
  cases: AiCaseContext[];
  focusCaseId?: string | null;
  hintLevel: number;
  solutionUnlocked: boolean;
  history: AiChatMessage[];
}

export interface AiChunkEvent {
  requestId: string;
  tabId: string;
  delta: string;
}

export interface AiDoneEvent {
  requestId: string;
  tabId: string;
  providerId: AiProviderId;
  providerLabel: string;
  model: string;
}

export interface AiErrorEvent {
  requestId: string;
  tabId: string;
  message: string;
}

export type ProblemStatus = "todo" | "solving" | "solved" | "review";
export type ProblemPlatform =
  | "boj"
  | "codeforces"
  | "atcoder"
  | "programmers"
  | "leetcode"
  | "custom";

export interface ProblemSolutionRecord {
  language: Language;
  code: string;
  lastVerdict?: Verdict | null;
  updatedAt: number;
}

export interface ProblemSummary {
  id: string;
  title: string;
  platform: ProblemPlatform;
  groupName: string | null;
  url: string | null;
  status: ProblemStatus;
  difficulty: string | null;
  activeLanguage: Language;
  tags: string[];
  languages: Language[];
  solutionVerdicts: Partial<Record<Language, Verdict>>;
  hasNote: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProblemRecord {
  id: string;
  title: string;
  platform: ProblemPlatform;
  groupName: string | null;
  url: string | null;
  status: ProblemStatus;
  difficulty: string | null;
  timeLimitMs: number;
  memoryLimitMb: number;
  checker: CheckerMode;
  activeLanguage: Language;
  problemStatement: ProblemStatementCache | null;
  noteMarkdown: string;
  tags: string[];
  solutions: Partial<Record<Language, ProblemSolutionRecord>>;
  testCases: TestCaseInput[];
  aiSession: TabAiSession;
  createdAt: number;
  updatedAt: number;
}

export interface ProblemListFilter {
  query?: string | null;
  status?: ProblemStatus | null;
  platform?: ProblemPlatform | null;
  tag?: string | null;
  language?: Language | null;
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface CreateProblemInput {
  title: string;
  url?: string | null;
  groupName?: string | null;
  difficulty?: string | null;
  status?: ProblemStatus | null;
  tags: string[];
  language: Language;
  code: string;
  codeByLanguage?: Partial<Record<Language, string>> | null;
  noteMarkdown?: string | null;
  timeLimitMs: number;
  memoryLimitMb: number;
  checker: CheckerMode;
  testCases: TestCaseInput[];
  problemStatement?: ProblemStatementCache | null;
  aiSession?: TabAiSession | null;
}

export interface UpsertCompanionResult {
  record: ProblemRecord;
  created: boolean;
}

export interface ExportProblemsResult {
  exportedCount: number;
  targetDir: string;
  paths: string[];
}
