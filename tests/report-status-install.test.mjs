import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readManifest, writeManifest } from "../templates/evals/lib/annotations.ts";
import { formatInstallPlan, installEvals, planInstall } from "../templates/evals/lib/install.ts";
import { findForgerContract, renderReportHtml, validateReportHtml, writeReport } from "../templates/evals/lib/report.ts";
import { runSuite } from "../templates/evals/lib/runner.ts";
import { buildStatus, formatStatus } from "../templates/evals/lib/status.ts";
import { saveTrace } from "../templates/evals/lib/store.ts";
import { ROOT, makeManifest, makePredictions, readJson, sampleTrace, setupProject, tempDir, writeJson } from "./helpers.mjs";
import { buildJudgeRecord } from "../templates/evals/lib/validation.ts";

test("install copies bin/lib byte-identically, scaffolds project files, updates gitignore and factory protected paths", () => {
  const root = tempDir();
  mkdirSync(join(root, "factory"), { recursive: true });
  writeJson(join(root, "factory", "config.json"), {
    base_branch: "main",
    protected_paths: ["factory/checks.sh", "factory/config.json"],
  });
  writeFileSync(join(root, ".gitignore"), "node_modules/\n", "utf8");

  const dry = planInstall(root, ROOT);
  assert.equal(dry.mode, "install");
  assert.ok(dry.copied.includes("bin/evals"));
  assert.ok(dry.copied.includes("lib/runner.ts"));
  assert.ok(dry.kept.includes("config.json"));
  assert.ok(dry.gitignore.includes("/evals/traces/"));
  assert.deepEqual(dry.protected_paths, ["evals/taxonomy.md", "evals/checks/", "evals/judges/", "evals/config.json"]);
  assert.equal(existsSync(join(root, "evals")), false); // dry run wrote nothing

  const result = installEvals({ root, packageRoot: ROOT });
  assert.equal(result.dry_run, false);
  assert.equal(result.mode, "install");
  for (const rel of ["bin/evals", "bin/evals.ts", "lib/runner.ts", "lib/validation.ts"]) {
    assert.deepEqual(readFileSync(join(root, "evals", rel)), readFileSync(join(ROOT, "templates", "evals", rel)), rel);
  }
  const gitignore = readFileSync(join(root, ".gitignore"), "utf8");
  for (const line of [
    "/evals/traces/",
    "/evals/annotations/open.jsonl",
    "/evals/annotations/labels.jsonl",
    "/evals/runs/",
    "/evals/report.html",
  ]) {
    assert.ok(gitignore.includes(line), line);
  }
  const factoryConfig = readJson(join(root, "factory", "config.json"));
  assert.ok(factoryConfig.protected_paths.includes("evals/taxonomy.md"));
  assert.ok(factoryConfig.protected_paths.includes("factory/checks.sh"));
  assert.ok(existsSync(join(root, "evals", "annotations", "manifest.jsonl")));

  // Upgrade: refresh bin/lib byte-identically, keep adapted config and checks.
  writeJson(join(root, "evals", "config.json"), { ...readJson(join(root, "evals", "config.json")), project: "adapted" });
  writeFileSync(join(root, "evals", "lib", "runner.ts"), "// local tamper\n");
  writeFileSync(join(root, "evals", "checks", "example.ts"), "// adapted check\n");
  const upgrade = installEvals({ root, packageRoot: ROOT });
  assert.equal(upgrade.mode, "upgrade");
  assert.ok(upgrade.updated.includes("lib/runner.ts"));
  assert.deepEqual(
    readFileSync(join(root, "evals", "lib", "runner.ts")),
    readFileSync(join(ROOT, "templates", "evals", "lib", "runner.ts")),
  );
  assert.equal(readJson(join(root, "evals", "config.json")).project, "adapted");
  assert.equal(readFileSync(join(root, "evals", "checks", "example.ts"), "utf8"), "// adapted check\n");
  assert.match(formatInstallPlan({ ...upgrade, dry_run: true, root }), /check only/);
});

test("report is off with a warning without pi-artifact-forger; renders and validates facts with a contract", () => {
  const root = setupProject();
  const summary = {
    suite: "case-suite",
    started: "2026-12-18T00:00:00.000Z",
    ended: "2026-12-18T00:01:00.000Z",
    trials: 1,
    commit_sha: "abc123",
    pi_evals_version: "0.1.0",
    config: {},
    model_routing: {},
    judge_versions: {},
    budget: { max_usd: 1, max_tokens: null, spent_usd: 0.1, spent_tokens: 10 },
    pass_all: { passed: 1, total: 2, rate: 0.5 },
    checks: { "check-a": { passed: 1, total: 2, rate: 0.5, saturated: false } },
    examples: [],
    degraded: false,
    scored: true,
  };
  const rows = [{ example_id: "ex-1", check: "check-a", trial: 1, verdict: "fail", evidence: "<script>alert(1)</script>", ms: 1 }];
  const previous = process.env.PI_EVALS_FORGER_CONTRACT;
  process.env.PI_EVALS_FORGER_CONTRACT = "";
  try {
    assert.equal(findForgerContract(root), null);
    const off = writeReport(root, summary, rows, {});
    assert.equal(off.written, false);
    assert.match(off.warning, /pi-artifact-forger/);
  } finally {
    if (previous === undefined) delete process.env.PI_EVALS_FORGER_CONTRACT;
    else process.env.PI_EVALS_FORGER_CONTRACT = previous;
  }

  const contract = join(tempDir(), "contract.html");
  writeFileSync(contract, "<!DOCTYPE html><!-- contract:artifact-forger v7 --><style>body{color:red}</style>", "utf8");
  process.env.PI_EVALS_FORGER_CONTRACT = contract;
  try {
    const html = renderReportHtml(summary, rows, readFileSync(contract, "utf8"));
    assert.deepEqual(validateReportHtml(html, summary), []);
    assert.match(html, /case-suite/);
    assert.match(html, /50\.0%/);
    assert.match(html, /50\.0% \(1\/2\)/);
    assert.match(html, /body\{color:red\}/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.ok(validateReportHtml(html.replace(/check-a/g, "other"), summary).length > 0);

    const result = writeReport(root, summary, rows, {});
    assert.equal(result.written, true);
    assert.ok(existsSync(join(root, "evals", "report.html")));
  } finally {
    if (previous === undefined) delete process.env.PI_EVALS_FORGER_CONTRACT;
    else process.env.PI_EVALS_FORGER_CONTRACT = previous;
  }
});

test("status reports label readiness, judge validity, staleness and saturation", async () => {
  const root = setupProject({
    budget: { max_usd: 1 },
    suites: {
      quality: { checks: ["quality"], examples: [{ kind: "trace", id: "t1" }] },
      judged: { checks: ["judge-quality"], examples: [{ kind: "trace", id: "t1" }] },
    },
  });
  writeFileSync(join(root, "evals", "checks", "quality.ts"), `export default () => ({ verdict: "pass", evidence: "ok" });\n`);
  saveTrace(root, sampleTrace("t1"));
  const manifest = makeManifest();
  writeManifest(root, manifest);
  const predictions = makePredictions(manifest);
  const record = buildJudgeRecord(
    { judge: "judge-quality", check: "quality", prompt: "p", model: "nan/m", date: "2026-12-18" },
    manifest,
    predictions,
    { annotations: { min_labels: 100, min_per_class: 15, stale_days: 90 } },
  );
  writeJson(join(root, "evals", "judges", "judge-quality.json"), record);
  const config = readJson(join(root, "evals", "config.json"));
  await runSuite({ root, config, suiteName: "quality" });
  const report = buildStatus(root, config);
  const quality = report.checks.find((check) => check.name === "quality");
  assert.equal(quality.labels.ready_for_judge, true);
  assert.equal(quality.latest.saturated, true);
  assert.equal(quality.judge.exists, false);
  const judge = report.checks.find((check) => check.name === "judge-quality");
  assert.equal(judge.judge.ok, true);
  assert.ok(report.retirement_candidates.includes("quality"));
  assert.match(formatStatus(report), /retirement candidates: quality/);
  assert.match(formatStatus(report), /judge TPR/);

  // Stale manifest split makes the judge invalid.
  const staleConfig = { ...config, annotations: { ...config.annotations, min_labels: 100 } };
  const rows = readManifest(root).filter((row) => row.id !== "quality:example-test-0");
  writeManifest(root, rows);
  const invalid = buildStatus(root, staleConfig);
  assert.equal(invalid.checks.find((check) => check.name === "judge-quality").judge.ok, false);
});
