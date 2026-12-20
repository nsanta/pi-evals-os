// Automation helpers shared by the CLI and the live extension: turn run/check/judge
// output into suggestions for a human to review, and run the routine pipeline.
// Suggestions never become labels or manifest rows.

import { existsSync } from "node:fs";
import { labelId, upsertSuggestions } from "./annotations.ts";
import { checkFile, listCheckNames, loadCheckFile } from "./checks.ts";
import { createJudgeCheck, loadJudge, predictionCheck } from "./judges.ts";
import { writeReport } from "./report.ts";
import type { ReportResult } from "./report.ts";
import { BudgetError, BudgetTracker, runSuite } from "./runner.ts";
import { buildStatus } from "./status.ts";
import type { StatusReport } from "./status.ts";
import { getTrace, listTraces, sha256 } from "./store.ts";
import type {
  Check,
  CheckCtx,
  EvalsConfig,
  Example,
  ModelComplete,
  RunResultRow,
  RunSummary,
  SuggestionRecord,
  TraceRecord,
  VerdictKind,
} from "./types.ts";
import { Refused } from "./types.ts";

export interface SuggestionInputs {
  root: string;
  config: EvalsConfig;
  checks?: string[];
  predictions?: Record<string, VerdictKind>;
  complete?: ModelComplete;
  at?: string;
}

export interface SuggestionOutcome {
  written: number;
  total: number;
  suggestions: SuggestionRecord[];
}

function traceExample(trace: TraceRecord): Example {
  return { kind: "trace", id: trace.id, messages: trace.messages, files: trace.files, outcome: trace.outcome };
}

/** Store run results that belong to imported traces as suggestions (never labels). */
export function suggestionsFromRows(root: string, rows: RunResultRow[], source: string, at = new Date().toISOString()): number {
  const traceIds = new Set(listTraces(root).map((trace) => trace.id));
  const byId = new Map<string, SuggestionRecord>();
  for (const row of rows) {
    if (!traceIds.has(row.example_id)) continue;
    const id = labelId(row.check, row.example_id);
    byId.set(id, {
      id,
      trace: row.example_id,
      check: row.check,
      verdict: row.verdict,
      evidence: row.evidence,
      source,
      at,
    });
  }
  const suggestions = [...byId.values()];
  if (suggestions.length) upsertSuggestions(root, suggestions);
  return suggestions.length;
}

/** Run code checks or validated judges over imported traces and store suggestions. */
export async function collectSuggestions(input: SuggestionInputs): Promise<SuggestionOutcome> {
  const { root, config } = input;
  const at = input.at ?? new Date().toISOString();
  const names = input.checks?.length ? input.checks : listCheckNames(root);
  if (!names.length) throw new Refused("no checks found; add one with `evals check add <name>` or pass --check");
  const traces = listTraces(root).map((summary) => getTrace(root, summary.id));
  if (!traces.length) throw new Refused("no imported traces; run `evals trace import ...` first");
  const incoming: SuggestionRecord[] = [];
  const ctx: CheckCtx = { root, config, now: at, predictions: input.predictions };
  for (const name of names) {
    const codeFile = checkFile(root, name);
    let check: Check;
    let source: string;
    if (existsSync(codeFile)) {
      check = await loadCheckFile(codeFile);
      source = `check:${name}`;
    } else {
      const record = loadJudge(root, name);
      if (!record) throw new Refused(`check or judge not found: ${name}`);
      if (sha256(record.prompt) !== record.prompt_sha256) throw new Refused(`judge ${name}: prompt_sha256 does not match the prompt`);
      source = `judge:${name}`;
      if (input.predictions) {
        check = predictionCheck(record.check, input.predictions);
      } else {
        if (!input.complete) throw new Refused(`judge ${name}: no --predictions file and no model executor configured`);
        const tracker = new BudgetTracker(config, "suggest with judge");
        const wrapped: ModelComplete = async (req) => {
          const response = await input.complete!(req);
          tracker.add(response);
          return response;
        };
        check = createJudgeCheck(record, wrapped);
      }
    }
    for (const trace of traces) {
      const example = traceExample(trace);
      try {
        const verdict = await check(example, ctx);
        incoming.push({
          id: labelId(name, trace.id),
          trace: trace.id,
          check: name,
          verdict: verdict.verdict,
          evidence: String(verdict.evidence ?? ""),
          source,
          at,
        });
      } catch (e) {
        if (e instanceof BudgetError) throw e;
        incoming.push({
          id: labelId(name, trace.id),
          trace: trace.id,
          check: name,
          verdict: "fail",
          evidence: `check threw: ${e instanceof Error ? e.message : String(e)}`,
          source,
          at,
        });
      }
    }
  }
  const total = upsertSuggestions(root, incoming);
  return { written: incoming.length, total, suggestions: incoming };
}

export interface AutoOptions {
  root: string;
  config: EvalsConfig;
  suiteName: string;
  trials?: number;
  predictions?: Record<string, VerdictKind>;
  complete?: ModelComplete;
  expVersion?: string | null;
  now?: Date;
}

export interface AutoOutcome {
  summary: RunSummary;
  rows: RunResultRow[];
  runDir: string;
  suggestions: number;
  report: ReportResult;
  status: StatusReport;
}

/** Routine pipeline: run a suite, turn trace results into suggestions, render facts, report status. */
export async function runAuto(options: AutoOptions): Promise<AutoOutcome> {
  const output = await runSuite({
    root: options.root,
    config: options.config,
    suiteName: options.suiteName,
    trials: options.trials,
    predictions: options.predictions,
    complete: options.complete,
    expVersion: options.expVersion,
    now: options.now,
  });
  const runName = output.runDir.split(/[\\/]/).pop() ?? "latest";
  const suggestions = suggestionsFromRows(options.root, output.rows, `run:${runName}`);
  const report = writeReport(options.root, output.summary, output.rows, options.config);
  const status = buildStatus(options.root, options.config);
  return { summary: output.summary, rows: output.rows, runDir: output.runDir, suggestions, report, status };
}
