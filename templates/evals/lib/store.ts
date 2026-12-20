// The per-project store: paths, trace files (mode 0600 under a gitignored dir) and
// content hashes that tie committed manifest rows to local trace text.

import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite, readJson } from "./jsonl.ts";
import { redactTraceFields } from "./redact.ts";
import { Refused } from "./types.ts";
import type { TraceRecord } from "./types.ts";

export interface Paths {
  root: string;
  evals: string;
  config: string;
  traces: string;
  open: string;
  labels: string;
  suggestions: string;
  manifest: string;
  checks: string;
  judges: string;
  datasets: string;
  runs: string;
}

export function paths(root: string): Paths {
  const evals = join(root, "evals");
  return {
    root,
    evals,
    config: join(evals, "config.json"),
    traces: join(evals, "traces"),
    open: join(evals, "annotations", "open.jsonl"),
    labels: join(evals, "annotations", "labels.jsonl"),
    suggestions: join(evals, "annotations", "suggestions.jsonl"),
    manifest: join(evals, "annotations", "manifest.jsonl"),
    checks: join(evals, "checks"),
    judges: join(evals, "judges"),
    datasets: join(evals, "datasets"),
    runs: join(evals, "runs"),
  };
}

export function ensureStore(root: string): void {
  const p = paths(root);
  mkdirSync(p.traces, { recursive: true, mode: 0o700 });
  mkdirSync(join(p.evals, "annotations"), { recursive: true });
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function traceText(trace: Pick<TraceRecord, "messages" | "files" | "outcome">): string {
  return canonicalJson({ messages: trace.messages, files: trace.files, outcome: trace.outcome });
}

export function textSha256(trace: Pick<TraceRecord, "messages" | "files" | "outcome">): string {
  return sha256(traceText(trace));
}

function safeName(id: string): string {
  const slug = id.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80) || "trace";
  return `${slug}-${sha256(id).slice(0, 8)}.json`;
}

export function tracePath(root: string, id: string): string {
  return join(paths(root).traces, safeName(id));
}

export function saveTrace(root: string, input: Omit<TraceRecord, "text_sha256"> & { text_sha256?: string }): TraceRecord {
  ensureStore(root);
  const redacted = redactTraceFields(input);
  const trace: TraceRecord = { ...redacted.trace, text_sha256: textSha256(redacted.trace) } as TraceRecord;
  const target = tracePath(root, trace.id);
  atomicWrite(target, `${JSON.stringify(trace, null, 2)}\n`, 0o600);
  try {
    chmodSync(target, 0o600);
  } catch {
    /* best effort on filesystems without chmod */
  }
  return trace;
}

export interface TraceSummary {
  id: string;
  source: TraceRecord["source"];
  job_id?: string;
  role?: string;
  project?: string;
  messages: number;
  outcome: TraceRecord["outcome"];
  text_sha256: string;
  segments?: string[];
}

export function listTraces(root: string): TraceSummary[] {
  const dir = paths(root).traces;
  if (!existsSync(dir)) return [];
  const out: TraceSummary[] = [];
  for (const name of readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .sort()) {
    try {
      const trace = readJson<TraceRecord>(join(dir, name));
      out.push({
        id: trace.id,
        source: trace.source,
        job_id: trace.job_id,
        role: trace.role,
        project: trace.project,
        messages: trace.messages.length,
        outcome: trace.outcome,
        text_sha256: trace.text_sha256,
        segments: trace.segments,
      });
    } catch {
      /* ignore unrelated files in traces/ */
    }
  }
  return out;
}

export function getTrace(root: string, id: string): TraceRecord {
  const target = tracePath(root, id);
  if (!existsSync(target)) throw new Refused(`trace not found: ${id}`);
  const trace = readJson<TraceRecord>(target);
  if (trace.id !== id) {
    const fallback = readdirSync(paths(root).traces)
      .map((name) => readJson<TraceRecord>(join(paths(root).traces, name)))
      .find((candidate) => candidate.id === id);
    if (fallback) return fallback;
    throw new Refused(`trace not found: ${id}`);
  }
  return trace;
}

export function readRawTraceFile(path: string): TraceRecord {
  if (!existsSync(path)) throw new Refused(`${path}: missing`);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as TraceRecord;
  } catch (e: any) {
    throw new Refused(`${path}: invalid trace JSON: ${e.message}`);
  }
}
