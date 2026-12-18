// Judge validation math. Rule 4 from the design record: one binary label per check,
// at least 100 labels total and at least 15 Pass and 15 Fail in dev and test, split
// 10–20% train / 40–45% dev / 40–45% test. TPR and TNR are measured on the untouched
// test split; the committed manifest makes the numbers recomputable.

import { manifestSplitHash } from "./annotations.ts";
import { sha256 } from "./store.ts";
import type { JudgeRecord, LabelRecord, ManifestRecord, ValidationRecordInput, VerdictKind } from "./types.ts";
import { Refused } from "./types.ts";

export interface ValidationOptions {
  min_labels: number;
  min_per_class: number;
  train?: [number, number];
  dev?: [number, number];
  test?: [number, number];
}

export const DEFAULT_VALIDATION: ValidationOptions = {
  min_labels: 100,
  min_per_class: 15,
  train: [0.1, 0.2],
  dev: [0.4, 0.45],
  test: [0.4, 0.45],
};

export interface CheckCounts {
  total: number;
  train: number;
  dev: number;
  test: number;
  dev_pass: number;
  dev_fail: number;
  test_pass: number;
  test_fail: number;
  train_pass: number;
  train_fail: number;
}

export interface ManifestValidation {
  ok: boolean;
  issues: string[];
  counts: CheckCounts;
  rows: ManifestRecord[];
  split_hash: string;
}

export function rowsForCheck(manifest: ManifestRecord[], check: string): ManifestRecord[] {
  return manifest.filter((row) => row.check === check);
}

export function countManifest(rows: ManifestRecord[]): CheckCounts {
  const counts: CheckCounts = {
    total: rows.length,
    train: 0,
    dev: 0,
    test: 0,
    dev_pass: 0,
    dev_fail: 0,
    test_pass: 0,
    test_fail: 0,
    train_pass: 0,
    train_fail: 0,
  };
  for (const row of rows) {
    counts[row.split] += 1;
    if (row.split === "dev") {
      if (row.verdict === "pass") counts.dev_pass += 1;
      else counts.dev_fail += 1;
    } else if (row.split === "test") {
      if (row.verdict === "pass") counts.test_pass += 1;
      else counts.test_fail += 1;
    } else if (row.split === "train") {
      if (row.verdict === "pass") counts.train_pass += 1;
      else counts.train_fail += 1;
    }
  }
  return counts;
}

function checkRatio(count: number, total: number, name: string, range: [number, number], issues: string[]): void {
  if (total === 0) return;
  const ratio = count / total;
  if (ratio < range[0] || ratio > range[1]) {
    issues.push(
      `${name} split is ${(ratio * 100).toFixed(1)}% (${count}/${total}); expected ${Math.round(range[0] * 100)}–${Math.round(range[1] * 100)}%`,
    );
  }
}

export function validateManifest(manifest: ManifestRecord[], check: string, options: Partial<ValidationOptions> = {}): ManifestValidation {
  const opts: ValidationOptions = { ...DEFAULT_VALIDATION, ...options };
  const issues: string[] = [];
  const seen = new Set<string>();
  const rows = rowsForCheck(manifest, check);
  for (const row of rows) {
    if (seen.has(row.id)) issues.push(`duplicate label id ${row.id}`);
    seen.add(row.id);
    if (row.verdict !== "pass" && row.verdict !== "fail") issues.push(`${row.id}: invalid verdict ${String(row.verdict)}`);
    if (row.split !== "train" && row.split !== "dev" && row.split !== "test") issues.push(`${row.id}: invalid split ${String(row.split)}`);
    if (!row.annotator) issues.push(`${row.id}: missing annotator`);
    if (!/^[0-9a-f]{64}$/.test(row.text_sha256 ?? "")) issues.push(`${row.id}: missing text_sha256`);
  }
  const counts = countManifest(rows);
  if (counts.total < opts.min_labels) issues.push(`only ${counts.total} labels for ${check}; need at least ${opts.min_labels}`);
  if (counts.dev_pass < opts.min_per_class) issues.push(`dev has ${counts.dev_pass} Pass labels; need at least ${opts.min_per_class}`);
  if (counts.dev_fail < opts.min_per_class) issues.push(`dev has ${counts.dev_fail} Fail labels; need at least ${opts.min_per_class}`);
  if (counts.test_pass < opts.min_per_class) issues.push(`test has ${counts.test_pass} Pass labels; need at least ${opts.min_per_class}`);
  if (counts.test_fail < opts.min_per_class) issues.push(`test has ${counts.test_fail} Fail labels; need at least ${opts.min_per_class}`);
  checkRatio(counts.train, counts.total, "train", opts.train!, issues);
  checkRatio(counts.dev, counts.total, "dev", opts.dev!, issues);
  checkRatio(counts.test, counts.total, "test", opts.test!, issues);
  return { ok: issues.length === 0, issues, counts, rows, split_hash: manifestSplitHash(rows) };
}

export interface Confusion {
  tp: number;
  tn: number;
  fp: number;
  fn: number;
  tpr: number;
  tnr: number;
}

/** Positive class is Fail: TPR is the share of human-fail examples the judge fails; TNR the share of human-pass examples it passes. */
export function confusionOnTest(
  rows: ManifestRecord[],
  predictions: Record<string, VerdictKind>,
): { confusion: Confusion; issues: string[] } {
  const issues: string[] = [];
  let tp = 0;
  let tn = 0;
  let fp = 0;
  let fn = 0;
  for (const row of rows) {
    if (row.split !== "test") continue;
    const predicted = predictions[row.id];
    if (predicted !== "pass" && predicted !== "fail") {
      issues.push(`missing prediction for test label ${row.id}`);
      continue;
    }
    if (row.verdict === "fail" && predicted === "fail") tp += 1;
    else if (row.verdict === "fail" && predicted === "pass") fn += 1;
    else if (row.verdict === "pass" && predicted === "pass") tn += 1;
    else fp += 1;
  }
  const positives = tp + fn;
  const negatives = tn + fp;
  const tpr = positives ? tp / positives : 0;
  const tnr = negatives ? tn / negatives : 0;
  return { confusion: { tp, tn, fp, fn, tpr, tnr }, issues };
}

export function buildJudgeRecord(
  input: ValidationRecordInput,
  manifest: ManifestRecord[],
  predictions: Record<string, VerdictKind>,
  config?: { annotations?: { min_labels?: number; min_per_class?: number; stale_days?: number } },
): JudgeRecord {
  const validation = validateManifest(manifest, input.check, {
    min_labels: config?.annotations?.min_labels,
    min_per_class: config?.annotations?.min_per_class,
  });
  if (!validation.ok) throw new Refused(`judge ${input.judge} cannot be validated:\n- ${validation.issues.join("\n- ")}`);
  const { confusion, issues } = confusionOnTest(validation.rows, predictions);
  if (issues.length) throw new Refused(`judge ${input.judge} cannot be validated:\n- ${issues.join("\n- ")}`);
  if (input.threshold !== undefined && (confusion.tpr < input.threshold || confusion.tnr < input.threshold)) {
    throw new Refused(
      `judge ${input.judge} is below its agreed threshold ${input.threshold}: TPR ${confusion.tpr.toFixed(2)}, TNR ${confusion.tnr.toFixed(2)}`,
    );
  }
  const staleDays = config?.annotations?.stale_days ?? 90;
  const date = input.date || new Date().toISOString().slice(0, 10);
  const revalidate = new Date(`${date}T00:00:00Z`);
  revalidate.setUTCDate(revalidate.getUTCDate() + staleDays);
  return {
    name: input.judge,
    check: input.check,
    prompt: input.prompt,
    prompt_sha256: sha256(input.prompt),
    model: input.model,
    date,
    split_hash: validation.split_hash,
    tpr: confusion.tpr,
    tnr: confusion.tnr,
    threshold: input.threshold,
    counts: { ...validation.counts, tp: confusion.tp, tn: confusion.tn, fp: confusion.fp, fn: confusion.fn },
    revalidate_by: revalidate.toISOString().slice(0, 10),
  };
}

export interface JudgeCheckResult {
  ok: boolean;
  issues: string[];
  recomputed: { split_hash: string; tpr: number; tnr: number; counts: JudgeRecord["counts"] } | null;
}

export function checkJudgeRecord(
  record: JudgeRecord,
  manifest: ManifestRecord[],
  options: Partial<ValidationOptions> = {},
): JudgeCheckResult {
  const issues: string[] = [];
  const validation = validateManifest(manifest, record.check, options);
  if (!validation.ok) issues.push(...validation.issues);
  const expectedCounts = {
    ...validation.counts,
    tp: record.counts.tp,
    tn: record.counts.tn,
    fp: record.counts.fp,
    fn: record.counts.fn,
  };
  if (record.split_hash !== validation.split_hash) issues.push("split_hash does not match the committed manifest");
  const total = record.counts.tp + record.counts.fn;
  const negatives = record.counts.tn + record.counts.fp;
  const tpr = total ? record.counts.tp / total : 0;
  const tnr = negatives ? record.counts.tn / negatives : 0;
  if (Math.abs(record.tpr - tpr) > 1e-9) issues.push("recorded TPR does not match recorded confusion counts");
  if (Math.abs(record.tnr - tnr) > 1e-9) issues.push("recorded TNR does not match recorded confusion counts");
  if (record.counts.test_pass !== validation.counts.test_pass || record.counts.test_fail !== validation.counts.test_fail) {
    issues.push("recorded test counts do not match the manifest");
  }
  return {
    ok: issues.length === 0,
    issues,
    recomputed: {
      split_hash: validation.split_hash,
      tpr,
      tnr,
      counts: expectedCounts,
    },
  };
}

export interface LabelSeriesSummary {
  check: string;
  total: number;
  train: number;
  dev: number;
  test: number;
  dev_pass: number;
  dev_fail: number;
  test_pass: number;
  test_fail: number;
  ready_for_judge: boolean;
}

export function labelSeries(manifest: ManifestRecord[], check: string, options: Partial<ValidationOptions> = {}): LabelSeriesSummary {
  const validation = validateManifest(manifest, check, options);
  return {
    check,
    total: validation.counts.total,
    train: validation.counts.train,
    dev: validation.counts.dev,
    test: validation.counts.test,
    dev_pass: validation.counts.dev_pass,
    dev_fail: validation.counts.dev_fail,
    test_pass: validation.counts.test_pass,
    test_fail: validation.counts.test_fail,
    ready_for_judge: validation.ok,
  };
}

export type { LabelRecord };
