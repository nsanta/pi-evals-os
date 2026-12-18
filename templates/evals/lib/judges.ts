// LLM judges: one binary judge per failure mode over the minimal slice its mode needs.
// A judge record pins model, prompt hash, date, split hash and test TPR/TNR.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { paths, sha256 } from "./store.ts";
import type { Check, Example, JudgeRecord, ModelComplete, Verdict, VerdictKind } from "./types.ts";
import { Refused } from "./types.ts";

export interface JudgeSlice {
  roles?: Array<"system" | "user" | "assistant" | "tool" | "other">;
  files?: string[];
  max_chars?: number;
}

export type JudgeFile = JudgeRecord & { slice?: JudgeSlice };

export function judgeFile(root: string, name: string): string {
  return join(paths(root).judges, `${name}.json`);
}

export function loadJudge(root: string, name: string): JudgeFile | null {
  const file = judgeFile(root, name);
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e: any) {
    throw new Refused(`${file}: invalid JSON: ${e.message}`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Refused(`${file}: judge record must be an object`);
  const record = raw as Record<string, any>;
  for (const field of ["name", "check", "prompt", "prompt_sha256", "model", "date", "split_hash"]) {
    if (typeof record[field] !== "string" || !record[field]) throw new Refused(`${file}: missing ${field}`);
  }
  if (typeof record.tpr !== "number" || typeof record.tnr !== "number") throw new Refused(`${file}: missing TPR/TNR`);
  return record as JudgeFile;
}

export function listJudgeNames(root: string): string[] {
  const dir = paths(root).judges;
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, -5))
    .sort();
}

export function judgeInput(record: JudgeFile, example: Example): string {
  const slice = record.slice ?? {};
  let text: string;
  if (example.kind === "trace") {
    const roles = slice.roles ? new Set(slice.roles) : null;
    text = example.messages
      .filter((message) => !roles || roles.has(message.role))
      .map((message) => `[${message.role}] ${message.content}`)
      .join("\n");
  } else if (example.kind === "job") {
    const files = slice.files ?? Object.keys(example.files).sort();
    text = files.map((path) => `--- ${path} ---\n${example.files[path] ?? ""}`).join("\n");
  } else {
    text = JSON.stringify(example.trial, null, 2);
  }
  const max = slice.max_chars ?? 20_000;
  return text.length > max ? `${text.slice(0, max)}\n[truncated ${text.length - max} chars]` : text;
}

/** Strict binary parse: exactly one of pass/fail, case-insensitive. Ambiguity is a Fail with evidence. */
export function parseJudgeResponse(text: string): Verdict {
  const trimmed = text.trim();
  const pass = /\bpass\b/i.test(trimmed);
  const fail = /\bfail\b/i.test(trimmed);
  if (pass && !fail) return { verdict: "pass", evidence: trimmed.slice(0, 500) };
  if (fail && !pass) return { verdict: "fail", evidence: trimmed.slice(0, 500) };
  return { verdict: "fail", evidence: `unparseable judge response: ${trimmed.slice(0, 300)}` };
}

export function createJudgeCheck(record: JudgeFile, complete: ModelComplete): Check {
  return async (example: Example): Promise<Verdict> => {
    const response = await complete({
      model: record.model,
      prompt: record.prompt,
      input: judgeInput(record, example),
    });
    return parseJudgeResponse(response.text);
  };
}

/** Offline judge check driven by precomputed predictions keyed by `<check>:<example-id>` or example id. */
export function predictionCheck(checkName: string, predictions: Record<string, VerdictKind>): Check {
  return (example: Example): Verdict => {
    const id = example.id;
    const verdict = predictions[`${checkName}:${id}`] ?? predictions[id];
    if (verdict !== "pass" && verdict !== "fail") {
      return { verdict: "fail", evidence: `${id}: missing prediction for ${checkName}` };
    }
    return { verdict, evidence: `${id}: prediction ${verdict}` };
  };
}

export function promptSha256(prompt: string): string {
  return sha256(prompt);
}

export function checkContextConsistency(record: JudgeFile, today = new Date().toISOString().slice(0, 10)): string[] {
  const issues: string[] = [];
  if (promptSha256(record.prompt) !== record.prompt_sha256) issues.push("prompt_sha256 does not match the prompt");
  if (record.revalidate_by && record.revalidate_by < today) {
    issues.push(`judge ${record.name} is stale; re-label by ${record.revalidate_by}`);
  }
  return issues;
}
