// The runner: one Check interface over trace/job/task examples, binary pass/fail
// per check plus pass-all, trials, budget enforcement and immutable run records.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { requireBudget } from "./config.ts";
import { checkFile, loadCheckFile } from "./checks.ts";
import { atomicWrite, writeJsonl } from "./jsonl.ts";
import { createJudgeCheck, loadJudge, predictionCheck } from "./judges.ts";
import { getTrace, paths, sha256 } from "./store.ts";
import type {
  Check,
  CheckCtx,
  EvalsConfig,
  Example,
  JobExample,
  JobJson,
  RunResultRow,
  RunSummary,
  SuiteDefinition,
  SuiteExampleRef,
  SuiteRef,
  TrialRecord,
} from "./types.ts";
import { Refused } from "./types.ts";
import { PACKAGE_VERSION } from "./version.ts";

export interface RunOptions {
  root: string;
  config: EvalsConfig;
  suiteName: string;
  trials?: number;
  complete?: (req: { model: string; prompt: string; input: string }) => Promise<{ text: string; cost_usd?: number; tokens?: number }>;
  predictions?: Record<string, "pass" | "fail">;
  expVersion?: string | null;
  now?: Date;
  write?: boolean;
}

export interface RunOutput {
  runDir: string;
  summary: RunSummary;
  rows: RunResultRow[];
}

export class BudgetError extends Refused {}

export class BudgetTracker {
  spentUsd = 0;
  spentTokens = 0;
  readonly maxUsd: number | null;
  readonly maxTokens: number | null;

  constructor(config: EvalsConfig, why: string) {
    const cap = requireBudget(config, why);
    this.maxUsd = cap.max_usd;
    this.maxTokens = cap.max_tokens;
  }

  add(response: { cost_usd?: number; tokens?: number }): void {
    if (response.cost_usd !== undefined) {
      this.spentUsd += response.cost_usd;
      if (this.maxUsd !== null && this.spentUsd > this.maxUsd) {
        throw new BudgetError(`budget cap exceeded: spent $${this.spentUsd.toFixed(4)} > max_usd $${this.maxUsd}`);
      }
    } else if (this.maxUsd !== null) {
      throw new BudgetError("budget cap cannot be enforced: model executor returned no cost_usd");
    }
    if (response.tokens !== undefined) {
      this.spentTokens += response.tokens;
      if (this.maxTokens !== null && this.spentTokens > this.maxTokens) {
        throw new BudgetError(`budget cap exceeded: spent ${this.spentTokens} tokens > max_tokens ${this.maxTokens}`);
      }
    } else if (this.maxTokens !== null) {
      throw new BudgetError("budget cap cannot be enforced: model executor returned no tokens");
    }
  }
}

export function loadSuite(root: string, config: EvalsConfig, name: string): SuiteDefinition {
  const ref: SuiteRef | undefined = config.suites[name];
  if (!ref) {
    const available = Object.keys(config.suites).sort().join(", ") || "(none)";
    throw new Refused(`suite not found: ${name} (configured: ${available})`);
  }
  let base: Partial<SuiteDefinition> = {};
  const file = ref.file
    ? isAbsolute(ref.file)
      ? ref.file
      : join(paths(root).evals, ref.file)
    : join(paths(root).datasets, `${name}.json`);
  if (existsSync(file)) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (e: any) {
      throw new Refused(`${file}: invalid JSON: ${e.message}`);
    }
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Refused(`${file}: suite must be an object`);
    base = raw as Partial<SuiteDefinition>;
  } else if (!ref.checks && !ref.examples) {
    throw new Refused(`suite ${name}: neither ${file} nor inline config.suites.${name} defines examples and checks`);
  }
  const checks = ref.checks ?? base.checks;
  const examples = ref.examples ?? base.examples;
  if (!Array.isArray(checks) || !checks.length) throw new Refused(`suite ${name}: checks must be a non-empty array`);
  if (!Array.isArray(examples)) throw new Refused(`suite ${name}: examples must be an array`);
  return {
    name,
    description: ref.description ?? base.description,
    checks,
    examples,
    trials: ref.trials ?? base.trials,
  };
}

function readJobFiles(dir: string, maxBytes = 512 * 1024): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(current).sort();
    } catch {
      return;
    }
    for (const name of entries) {
      if (name === ".git" || name === "node_modules" || name === ".worktrees") continue;
      const full = join(current, name);
      let info;
      try {
        info = statSync(full);
      } catch {
        continue;
      }
      if (info.isDirectory()) {
        walk(full);
      } else if (info.isFile() && info.size <= maxBytes) {
        const buffer = readFileSync(full);
        if (buffer.includes(0)) continue;
        const rel = relative(dir, full).split("\\").join("/");
        out[rel] = buffer.toString("utf8");
      }
    }
  };
  walk(dir);
  return out;
}

export function resolveExample(root: string, ref: SuiteExampleRef): Example {
  if (ref.kind === "trace") {
    const trace = getTrace(root, ref.id);
    return { kind: "trace", id: trace.id, messages: trace.messages, files: trace.files, outcome: trace.outcome };
  }
  if (ref.kind === "job") {
    if (!ref.dir) throw new Refused(`job example ${ref.id}: dir is required`);
    const dir = isAbsolute(ref.dir) ? ref.dir : resolve(root, ref.dir);
    if (!existsSync(dir)) throw new Refused(`job example ${ref.id}: directory not found: ${dir}`);
    const files = readJobFiles(dir);
    let job: JobJson = {};
    if (files["job.json"]) {
      try {
        job = JSON.parse(files["job.json"]!) as JobJson;
      } catch (e: any) {
        throw new Refused(`job example ${ref.id}: invalid job.json: ${e.message}`);
      }
    }
    const example: JobExample = { kind: "job", id: ref.id, dir, job, files };
    return example;
  }
  if (ref.kind === "task") {
    if (!ref.trial) throw new Refused(`task example ${ref.id}: trial record is required`);
    const trial: TrialRecord = { ...ref.trial, id: ref.trial.id ?? ref.id };
    return { kind: "task", id: ref.id, trial };
  }
  throw new Refused(`example ${ref.id}: unknown kind ${String((ref as any).kind)}`);
}

interface CheckEntry {
  name: string;
  check: Check;
  judge: { prompt_sha256: string; model: string; date: string } | null;
}

async function loadCheckSet(root: string, config: EvalsConfig, names: string[], opts: RunOptions): Promise<CheckEntry[]> {
  requireBudgetIfJudge(root, names, config);
  const entries: CheckEntry[] = [];
  for (const name of names) {
    const codeFile = checkFile(root, name);
    if (existsSync(codeFile)) {
      entries.push({ name, check: await loadCheckFile(codeFile), judge: null });
      continue;
    }
    const record = loadJudge(root, name);
    if (!record) throw new Refused(`check or judge not found: ${name}`);
    if (sha256(record.prompt) !== record.prompt_sha256) {
      throw new Refused(`judge ${name}: prompt_sha256 does not match the prompt`);
    }
    if (opts.predictions) {
      entries.push({
        name,
        check: predictionCheck(record.check, opts.predictions),
        judge: { prompt_sha256: record.prompt_sha256, model: record.model, date: record.date },
      });
    } else if (opts.complete) {
      entries.push({
        name,
        check: createJudgeCheck(record, opts.complete),
        judge: { prompt_sha256: record.prompt_sha256, model: record.model, date: record.date },
      });
    } else {
      throw new Refused(
        `suite runs judge ${name} but no model executor is configured; pass --predictions <file> for an offline run or provide a model executor`,
      );
    }
  }
  return entries;
}

function requireBudgetIfJudge(root: string, names: string[], config: EvalsConfig): void {
  const hasJudge = names.some((name) => !existsSync(checkFile(root, name)) && loadJudge(root, name));
  if (hasJudge) requireBudget(config, "run with judges");
}

export function commitSha(root: string): string | null {
  const result = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" });
  if (result.status !== 0) return null;
  const sha = result.stdout.trim();
  return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
}

function timestampName(date: Date): string {
  return date.toISOString().replace(/[:.]/g, "-");
}

function uniqueRunDir(runs: string, date: Date): string {
  const base = timestampName(date);
  let candidate = join(runs, base);
  for (let i = 2; existsSync(candidate); i += 1) candidate = join(runs, `${base}-${i}`);
  return candidate;
}

export async function runSuite(opts: RunOptions): Promise<RunOutput> {
  const { root, config, suiteName } = opts;
  const suite = loadSuite(root, config, suiteName);
  const trials = opts.trials ?? suite.trials ?? config.trials;
  if (!Number.isInteger(trials) || trials < 1) throw new Refused(`trials must be a positive integer`);
  const entries = await loadCheckSet(root, config, suite.checks, opts);
  const examples = suite.examples.map((ref) => resolveExample(root, ref));

  const budget = entries.some((entry) => entry.judge) ? new BudgetTracker(config, "run with judges") : null;
  const complete = opts.complete
    ? async (req: { model: string; prompt: string; input: string }) => {
        const response = await opts.complete!(req);
        budget?.add(response);
        return response;
      }
    : undefined;
  if (complete) {
    // Recreate judge checks with the budget-wrapped executor.
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      if (!entry.judge || opts.predictions) continue;
      const record = loadJudge(root, entry.name)!;
      entries[i] = { ...entry, check: createJudgeCheck(record, complete) };
    }
  }

  const started = opts.now ?? new Date();
  const nowIso = started.toISOString();
  const ctx: CheckCtx = { root, config, now: nowIso, predictions: opts.predictions };
  const rows: RunResultRow[] = [];
  const degradedExamples = new Set<string>();

  for (const example of examples) {
    for (let trial = 1; trial <= trials; trial += 1) {
      if (example.kind === "task" && example.trial.degraded) degradedExamples.add(`${example.id}#${trial}`);
      for (const entry of entries) {
        const t0 = Date.now();
        let row: RunResultRow;
        try {
          const verdict = await entry.check(example, ctx);
          if (verdict.verdict !== "pass" && verdict.verdict !== "fail") {
            throw new Error(`check returned invalid verdict: ${String(verdict.verdict)}`);
          }
          row = {
            example_id: example.id,
            check: entry.name,
            trial,
            verdict: verdict.verdict,
            evidence: String(verdict.evidence ?? ""),
            ms: Date.now() - t0,
          };
        } catch (e: any) {
          if (e instanceof BudgetError) throw e;
          row = {
            example_id: example.id,
            check: entry.name,
            trial,
            verdict: "fail",
            evidence: `check threw: ${e?.message ?? String(e)}`,
            ms: Date.now() - t0,
            error: true,
          };
        }
        rows.push(row);
      }
    }
  }

  const ended = new Date();
  const scoredRows = rows.filter((row) => !degradedExamples.has(`${row.example_id}#${row.trial}`));
  const checks: RunSummary["checks"] = {};
  for (const entry of entries) {
    const mine = scoredRows.filter((row) => row.check === entry.name);
    const passed = mine.filter((row) => row.verdict === "pass").length;
    checks[entry.name] = {
      passed,
      total: mine.length,
      rate: mine.length ? passed / mine.length : 0,
      saturated: mine.length > 0 && passed === mine.length,
    };
  }

  const units = new Map<string, RunResultRow[]>();
  for (const row of scoredRows) {
    const key = `${row.example_id}#${row.trial}`;
    const list = units.get(key) ?? [];
    list.push(row);
    units.set(key, list);
  }
  const exampleSummaries: RunSummary["examples"] = [];
  let passedUnits = 0;
  for (const [key, unitRows] of units) {
    const [example_id, trialText] = key.split("#");
    const failed = unitRows.filter((row) => row.verdict !== "pass").map((row) => row.check);
    if (!failed.length) passedUnits += 1;
    exampleSummaries.push({ example_id: example_id!, trial: Number(trialText), passed: failed.length === 0, failed_checks: failed });
  }
  for (const example of examples) {
    for (let trial = 1; trial <= trials; trial += 1) {
      const key = `${example.id}#${trial}`;
      if (!degradedExamples.has(key)) continue;
      const failed = rows
        .filter((row) => row.example_id === example.id && row.trial === trial && row.verdict !== "pass")
        .map((row) => row.check);
      exampleSummaries.push({ example_id: example.id, trial, passed: failed.length === 0, failed_checks: failed });
    }
  }

  const judgeVersions: RunSummary["judge_versions"] = {};
  for (const entry of entries) if (entry.judge) judgeVersions[entry.name] = entry.judge;
  const modelRouting: Record<string, string> = {};
  for (const entry of entries) if (entry.judge) modelRouting[entry.name] = entry.judge.model;

  const summary: RunSummary = {
    suite: suiteName,
    started: nowIso,
    ended: ended.toISOString(),
    trials,
    commit_sha: commitSha(root),
    pi_evals_version: PACKAGE_VERSION,
    config,
    model_routing: modelRouting,
    judge_versions: judgeVersions,
    exp_version: opts.expVersion ?? null,
    budget: {
      max_usd: budget?.maxUsd ?? null,
      max_tokens: budget?.maxTokens ?? null,
      spent_usd: budget?.spentUsd ?? 0,
      spent_tokens: budget?.spentTokens ?? 0,
    },
    pass_all: {
      passed: passedUnits,
      total: units.size,
      rate: units.size ? passedUnits / units.size : 0,
    },
    checks,
    examples: exampleSummaries,
    degraded: degradedExamples.size > 0,
    scored: degradedExamples.size === 0,
  };

  const taskIds = new Set(examples.filter((example) => example.kind === "task").map((example) => example.id));
  if (taskIds.size) {
    let passAt1 = 0;
    let passAtK = 0;
    let groups = 0;
    for (const taskId of taskIds) {
      const trialUnits = [...units.entries()].filter(([key]) => key.startsWith(`${taskId}#`));
      if (!trialUnits.length) continue;
      groups += 1;
      const passedTrials = trialUnits.filter(([, unitRows]) => unitRows.every((row) => row.verdict === "pass")).length;
      passAt1 += passedTrials / trialUnits.length;
      if (passedTrials === trialUnits.length) passAtK += 1;
    }
    if (groups) {
      summary.pass_at_1 = passAt1 / groups;
      summary.pass_at_k = passAtK / groups;
    }
  }

  const runDir = uniqueRunDir(paths(root).runs, ended);
  if (opts.write !== false) {
    mkdirSync(runDir, { recursive: true });
    writeJsonl(join(runDir, "results.jsonl"), rows);
    atomicWrite(join(runDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
    atomicWrite(join(runDir, "config.json"), `${JSON.stringify(config, null, 2)}\n`);
  }
  return { runDir, summary, rows };
}

export function listRuns(root: string): string[] {
  const dir = paths(root).runs;
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => existsSync(join(dir, name, "summary.json")))
    .sort();
}

export function latestRun(root: string): { dir: string; summary: RunSummary; rows: RunResultRow[] } | null {
  const runs = listRuns(root);
  if (!runs.length) return null;
  const name = runs[runs.length - 1]!;
  const dir = join(paths(root).runs, name);
  return {
    dir,
    summary: JSON.parse(readFileSync(join(dir, "summary.json"), "utf8")) as RunSummary,
    rows: existsSync(join(dir, "results.jsonl"))
      ? readFileSync(join(dir, "results.jsonl"), "utf8")
          .split("\n")
          .filter((line) => line.trim())
          .map((line) => JSON.parse(line) as RunResultRow)
      : [],
  };
}
