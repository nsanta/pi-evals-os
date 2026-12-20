// Shared vocabulary for the eval loop. Everything that runs an example goes through
// the one `Check` interface pinned in the design record.

export type VerdictKind = "pass" | "fail";

export interface Verdict {
  verdict: VerdictKind;
  evidence: string;
}

export type MessageRole = "system" | "user" | "assistant" | "tool" | "other";

export interface Message {
  role: MessageRole;
  content: string;
  at?: string;
  name?: string;
  toolCalls?: string[];
  /** Which run-N segment of a resumed child session this message came from. */
  segment?: string;
}

export type Outcome = Record<string, unknown> & {
  stage?: string;
  decision?: string;
  ended?: string;
};

export type TraceSource = "factory" | "pi" | "jsonl";

export interface TraceRecord {
  id: string;
  source: TraceSource;
  imported_at: string;
  source_path?: string;
  project?: string;
  job_id?: string;
  role?: string;
  run_id?: string;
  session_path?: string;
  messages: Message[];
  files: Record<string, string>;
  outcome: Outcome;
  segments?: string[];
  text_sha256: string;
}

export type JobJson = Record<string, unknown>;

export interface TraceExample {
  kind: "trace";
  id: string;
  messages: Message[];
  files: Record<string, string>;
  outcome: Outcome;
}

export interface JobExample {
  kind: "job";
  id: string;
  dir: string;
  job: JobJson;
  files: Record<string, string>;
}

export interface TrialRecord {
  id: string;
  task: string;
  output?: string;
  exit_code?: number;
  sandboxed?: boolean;
  degraded?: boolean;
  fail_to_pass?: string[];
  pass_to_pass?: string[];
  [key: string]: unknown;
}

export interface TaskExample {
  kind: "task";
  id: string;
  trial: TrialRecord;
}

export type Example = TraceExample | JobExample | TaskExample;

export interface EvalsConfig {
  version: 1;
  project: string;
  sources: {
    factory?: { enabled?: boolean; jobs_dir?: string; command?: string };
    pi?: { enabled?: boolean; sessions_dir?: string; project?: string };
    jsonl?: { enabled?: boolean };
  };
  models: {
    default_judge?: string;
    judges?: Record<string, string>;
  };
  budget: {
    max_usd?: number | null;
    max_tokens?: number | null;
  };
  trials: number;
  suites: Record<string, SuiteRef>;
  annotations?: {
    min_labels?: number;
    min_per_class?: number;
    stale_days?: number;
  };
}

export interface SuiteExampleRef {
  kind: "trace" | "job" | "task";
  id: string;
  dir?: string;
  trial?: TrialRecord;
}

export interface SuiteRef {
  description?: string;
  file?: string;
  checks?: string[];
  examples?: SuiteExampleRef[];
  trials?: number;
}

export interface SuiteDefinition {
  name: string;
  description?: string;
  checks: string[];
  examples: SuiteExampleRef[];
  trials?: number;
}

export interface LabelRecord {
  id: string;
  trace: string;
  check: string;
  verdict: VerdictKind;
  split: "train" | "dev" | "test";
  annotator: string;
  at: string;
  text_sha256: string;
  note?: string;
}

export interface ManifestRecord {
  id: string;
  check: string;
  verdict: VerdictKind;
  split: "train" | "dev" | "test";
  annotator: string;
  at: string;
  text_sha256: string;
}

export interface OpenNote {
  trace: string;
  note: string;
  annotator: string;
  at: string;
}

/** Agent or code-check output for a human to review; never a label or manifest row. */
export interface SuggestionRecord {
  id: string;
  trace: string;
  check: string;
  verdict: VerdictKind;
  evidence: string;
  source: string;
  at: string;
}

export interface CheckCtx {
  root: string;
  config: EvalsConfig;
  now: string;
  predictions?: Record<string, VerdictKind>;
}

export type Check = (example: Example, ctx: CheckCtx) => Verdict | Promise<Verdict>;

export interface JudgeRecord {
  name: string;
  check: string;
  prompt: string;
  prompt_sha256: string;
  model: string;
  date: string;
  split_hash: string;
  tpr: number;
  tnr: number;
  threshold?: number;
  counts: {
    total: number;
    train: number;
    dev: number;
    test: number;
    dev_pass: number;
    dev_fail: number;
    test_pass: number;
    test_fail: number;
    tp: number;
    tn: number;
    fp: number;
    fn: number;
  };
  revalidate_by?: string;
}

export interface ValidationRecordInput {
  judge: string;
  check: string;
  prompt: string;
  model: string;
  date: string;
  threshold?: number;
}

export interface RunResultRow {
  example_id: string;
  check: string;
  trial: number;
  verdict: VerdictKind;
  evidence: string;
  ms: number;
  error?: boolean;
}

export interface RunSummary {
  suite: string;
  started: string;
  ended: string;
  trials: number;
  commit_sha: string | null;
  pi_evals_version: string;
  config: EvalsConfig;
  model_routing: Record<string, string>;
  judge_versions: Record<string, { prompt_sha256: string; model: string; date: string } | null>;
  exp_version?: string | null;
  budget: { max_usd: number | null; max_tokens: number | null; spent_usd: number; spent_tokens: number };
  pass_all: { passed: number; total: number; rate: number };
  pass_at_1?: number;
  pass_at_k?: number;
  checks: Record<string, { passed: number; total: number; rate: number; saturated: boolean }>;
  examples: Array<{ example_id: string; trial: number; passed: boolean; failed_checks: string[] }>;
  degraded: boolean;
  scored: boolean;
}

export interface ModelRequest {
  model: string;
  prompt: string;
  input: string;
}

export interface ModelResponse {
  text: string;
  cost_usd?: number;
  tokens?: number;
}

export type ModelComplete = (req: ModelRequest) => Promise<ModelResponse>;

export class Refused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Refused";
  }
}

export function die(message: string): never {
  console.error(message);
  process.exit(1);
}
