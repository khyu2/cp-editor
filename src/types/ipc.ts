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
