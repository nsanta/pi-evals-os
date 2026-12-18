// `evals status`: label readiness per failure mode, judge validation freshness and
// saturation of the latest run's checks.

import { readManifest } from "./annotations.ts";
import { listCheckNames } from "./checks.ts";
import type { EvalsConfig, JudgeRecord } from "./types.ts";
import { checkJudgeRecord, labelSeries, rowsForCheck } from "./validation.ts";
import type { LabelSeriesSummary } from "./validation.ts";
import { loadJudge, listJudgeNames } from "./judges.ts";
import { latestRun } from "./runner.ts";

export interface JudgeStatus {
  name: string;
  exists: boolean;
  ok: boolean | null;
  issues: string[];
  tpr?: number;
  tnr?: number;
  date?: string;
  revalidate_by?: string;
  stale: boolean;
}

export interface CheckStatus {
  name: string;
  labels: LabelSeriesSummary;
  latest: { passed: number; total: number; rate: number; saturated: boolean } | null;
  judge: JudgeStatus | null;
}

export interface StatusReport {
  project: string;
  checks: CheckStatus[];
  latest_run: string | null;
  retirement_candidates: string[];
}

export function buildStatus(root: string, config: EvalsConfig, today = new Date().toISOString().slice(0, 10)): StatusReport {
  const manifest = readManifest(root);
  const names = new Set<string>([...listCheckNames(root), ...listJudgeNames(root)]);
  for (const row of manifest) names.add(row.check);
  for (const suite of Object.values(config.suites)) for (const check of suite.checks ?? []) names.add(check);
  const latest = latestRun(root);
  const staleDays = config.annotations?.stale_days ?? 90;
  const checks: CheckStatus[] = [];
  const retirement: string[] = [];
  for (const name of [...names].sort()) {
    const labels = labelSeries(manifest, name, {
      min_labels: config.annotations?.min_labels,
      min_per_class: config.annotations?.min_per_class,
    });
    const latestCheck = latest?.summary.checks[name] ?? null;
    if (latestCheck?.saturated) retirement.push(name);
    let judge: JudgeStatus | null = null;
    const record = loadJudge(root, name);
    if (record) {
      const validation = checkJudgeRecord(record as JudgeRecord, manifest, {
        min_labels: config.annotations?.min_labels,
        min_per_class: config.annotations?.min_per_class,
      });
      const issues = [...(validation.ok ? [] : validation.issues)];
      const staleByDate = record.date < cutoffDate(today, staleDays);
      const staleByRevalidate = Boolean(record.revalidate_by && record.revalidate_by < today);
      if (staleByDate || staleByRevalidate) issues.push("judge record is stale; re-check labels and TPR/TNR");
      judge = {
        name,
        exists: true,
        ok: validation.ok && !staleByDate && !staleByRevalidate,
        issues,
        tpr: record.tpr,
        tnr: record.tnr,
        date: record.date,
        revalidate_by: record.revalidate_by,
        stale: staleByDate || staleByRevalidate,
      };
    } else if (rowsForCheck(manifest, name).length) {
      judge = { name, exists: false, ok: null, issues: [], stale: false };
    }
    checks.push({ name, labels, latest: latestCheck, judge });
  }
  return {
    project: config.project,
    checks,
    latest_run: latest ? latest.dir.split(/[\\/]/).pop()! : null,
    retirement_candidates: retirement,
  };
}

function cutoffDate(today: string, days: number): string {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

export function formatStatus(report: StatusReport): string {
  const lines: string[] = [`project: ${report.project || "(unnamed)"}`, `latest run: ${report.latest_run ?? "(none)"}`];
  if (!report.checks.length) {
    lines.push("no checks, judges, labels or suites yet");
    return lines.join("\n");
  }
  for (const check of report.checks) {
    const label = check.labels;
    const latest = check.latest
      ? `${(check.latest.rate * 100).toFixed(0)}% (${check.latest.passed}/${check.latest.total})${check.latest.saturated ? " saturated — retirement candidate" : ""}`
      : "no run";
    const judge = check.judge?.exists
      ? `judge TPR ${check.judge.tpr?.toFixed(2)} TNR ${check.judge.tnr?.toFixed(2)} ${check.judge.ok ? "ok" : "INVALID: " + check.judge.issues.join("; ")}`
      : label.ready_for_judge
        ? "judge ready (none yet)"
        : `labels ${label.total} (dev ${label.dev_pass}P/${label.dev_fail}F, test ${label.test_pass}P/${label.test_fail}F)`;
    lines.push(`- ${check.name}: latest ${latest} · ${judge}`);
  }
  if (report.retirement_candidates.length) {
    lines.push(`retirement candidates: ${report.retirement_candidates.join(", ")}`);
  }
  return lines.join("\n");
}
