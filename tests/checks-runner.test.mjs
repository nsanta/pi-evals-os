import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { loadCheckFile, writeCheck } from "../templates/evals/lib/checks.ts";
import { checkContextConsistency, promptSha256 } from "../templates/evals/lib/judges.ts";
import { latestRun, loadSuite, runSuite } from "../templates/evals/lib/runner.ts";
import { saveTrace } from "../templates/evals/lib/store.ts";
import { Refused } from "../templates/evals/lib/types.ts";
import { readJson, sampleTrace, setupProject, writeJson } from "./helpers.mjs";

function makeJob(root, id, files) {
  const dir = join(root, "jobs", id);
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    const target = join(dir, name);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, body, "utf8");
  }
  return dir;
}

function addJudge(root, name, check = "quality") {
  const record = {
    name,
    check,
    prompt: "Does the output fail the failure mode? Answer fail or pass.",
    prompt_sha256: promptSha256("Does the output fail the failure mode? Answer fail or pass."),
    model: "nan/test-model",
    date: "2026-12-18",
    split_hash: "a".repeat(64),
    tpr: 0.9,
    tnr: 0.9,
    counts: {},
  };
  writeJson(join(root, "evals", "judges", `${name}.json`), record);
  return record;
}

test("loadSuite merges inline config with a dataset file and reports missing suites", () => {
  const root = setupProject({
    suites: {
      inline: { checks: ["example"], examples: [{ kind: "trace", id: "t1" }] },
      fromFile: { file: "datasets/custom.json" },
      broken: {},
    },
  });
  writeJson(join(root, "evals", "datasets", "custom.json"), {
    name: "fromFile",
    checks: ["example"],
    examples: [{ kind: "trace", id: "t2" }],
    trials: 2,
  });
  const inline = loadSuite(root, readJson(join(root, "evals", "config.json")), "inline");
  assert.deepEqual(inline.examples, [{ kind: "trace", id: "t1" }]);
  const file = loadSuite(root, readJson(join(root, "evals", "config.json")), "fromFile");
  assert.equal(file.trials, 2);
  assert.deepEqual(file.checks, ["example"]);
  assert.throws(() => loadSuite(root, readJson(join(root, "evals", "config.json")), "missing"), /suite not found/);
  assert.throws(() => loadSuite(root, readJson(join(root, "evals", "config.json")), "broken"), /neither .* defines examples and checks/);
});

test("runSuite runs deterministic checks over trace and job examples, writes run records and reports pass-all", async () => {
  const root = setupProject({
    suites: {
      static: {
        checks: ["artifact"],
        examples: [
          { kind: "trace", id: "t1" },
          { kind: "job", id: "j-good", dir: "jobs/j-good" },
        ],
      },
      failing: {
        checks: ["artifact"],
        examples: [{ kind: "job", id: "j-bad", dir: "jobs/j-bad" }],
      },
    },
  });
  saveTrace(root, sampleTrace("t1"));
  makeJob(root, "j-good", { "job.json": JSON.stringify({ stage: "merged" }), "decision.md": "APPROVE", "build.md": "done" });
  makeJob(root, "j-bad", { "job.json": JSON.stringify({ stage: "merged" }) });
  writeCheck(
    root,
    "artifact",
    `import type { Check } from "../lib/types.ts";
const check: Check = (example) => {
  if (example.kind === "job") {
    const ok = Object.prototype.hasOwnProperty.call(example.files, "decision.md");
    return { verdict: ok ? "pass" : "fail", evidence: ok ? "decision.md present" : "decision.md missing" };
  }
  return { verdict: "pass", evidence: "trace ok" };
};
export default check;`,
  );
  const config = readJson(join(root, "evals", "config.json"));
  const good = await runSuite({ root, config, suiteName: "static" });
  assert.equal(good.summary.pass_all.passed, 2);
  assert.equal(good.summary.pass_all.total, 2);
  assert.equal(good.summary.pass_all.rate, 1);
  assert.equal(good.summary.checks.artifact.saturated, true);
  assert.equal(good.summary.commit_sha, null);
  assert.equal(good.summary.pi_evals_version, "0.2.0");
  assert.ok(existsSync(join(good.runDir, "summary.json")));
  assert.ok(existsSync(join(good.runDir, "results.jsonl")));
  assert.ok(existsSync(join(good.runDir, "config.json")));
  const rows = readFileSync(join(good.runDir, "results.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(rows.length, 2);

  const bad = await runSuite({ root, config, suiteName: "failing" });
  assert.equal(bad.summary.pass_all.passed, 0);
  assert.equal(bad.summary.pass_all.total, 1);
  assert.equal(bad.summary.checks.artifact.saturated, false);
  assert.equal(bad.rows[0].verdict, "fail");
  assert.equal(bad.rows[0].evidence, "decision.md missing");

  const latest = latestRun(root);
  assert.equal(latest.summary.suite, "failing");
});

test("a throwing check is recorded as an error failure, never crashing the run", async () => {
  const root = setupProject({
    suites: { boom: { checks: ["boom"], examples: [{ kind: "trace", id: "t1" }] } },
  });
  saveTrace(root, sampleTrace("t1"));
  writeCheck(root, "boom", `const check = () => { throw new Error("kaboom"); };\nexport default check;\n`);
  const config = readJson(join(root, "evals", "config.json"));
  const output = await runSuite({ root, config, suiteName: "boom" });
  assert.equal(output.rows[0].verdict, "fail");
  assert.equal(output.rows[0].error, true);
  assert.match(output.rows[0].evidence, /kaboom/);
  assert.equal(output.summary.checks.boom.rate, 0);
});

test("judge suites refuse without a budget cap, spend under the cap and record metadata", async () => {
  const uncapped = setupProject({
    suites: { judged: { checks: ["judge1"], examples: [{ kind: "trace", id: "t1" }] } },
  });
  saveTrace(uncapped, sampleTrace("t1"));
  addJudge(uncapped, "judge1");
  const uncappedConfig = readJson(join(uncapped, "evals", "config.json"));
  await assert.rejects(
    () => runSuite({ root: uncapped, config: uncappedConfig, suiteName: "judged", complete: async () => ({ text: "pass" }) }),
    /no budget cap/,
  );

  const root = setupProject({
    budget: { max_usd: 1 },
    suites: { judged: { checks: ["judge1"], examples: [{ kind: "trace", id: "t1" }] } },
  });
  saveTrace(root, sampleTrace("t1"));
  addJudge(root, "judge1");
  const config = readJson(join(root, "evals", "config.json"));
  let calls = 0;
  const output = await runSuite({
    root,
    config,
    suiteName: "judged",
    complete: async (req) => {
      calls += 1;
      assert.equal(req.model, "nan/test-model");
      assert.match(req.input, /Fix the bug/);
      return { text: "fail", cost_usd: 0.25, tokens: 120 };
    },
  });
  assert.equal(calls, 1);
  assert.equal(output.rows[0].verdict, "fail");
  assert.equal(output.summary.budget.spent_usd, 0.25);
  assert.equal(output.summary.budget.spent_tokens, 120);
  assert.equal(output.summary.model_routing.judge1, "nan/test-model");
  assert.equal(output.summary.judge_versions.judge1.model, "nan/test-model");
  assert.equal(output.summary.checks.judge1.rate, 0);

  await assert.rejects(
    () => runSuite({ root, config, suiteName: "judged", complete: async () => ({ text: "pass", cost_usd: 2 }) }),
    /budget cap exceeded/,
  );
  await assert.rejects(() => runSuite({ root, config, suiteName: "judged", complete: async () => ({ text: "pass" }) }), /no cost_usd/);

  const offline = await runSuite({
    root,
    config,
    suiteName: "judged",
    predictions: { "quality:t1": "pass" },
  });
  assert.equal(offline.rows[0].verdict, "pass");
  assert.equal(offline.summary.checks.judge1.saturated, true);
});

test("task trials report pass@1 and pass^k and exclude degraded trials as unscored", async () => {
  const root = setupProject({
    suites: {
      tasks: {
        checks: ["trial-pass"],
        trials: 2,
        examples: [
          { kind: "task", id: "task-good", trial: { id: "task-good", task: "fix", exit_code: 0, sandboxed: true } },
          { kind: "task", id: "task-bad", trial: { id: "task-bad", task: "fix", exit_code: 1, sandboxed: true } },
        ],
      },
      degraded: {
        checks: ["trial-pass"],
        trials: 2,
        examples: [{ kind: "task", id: "task-good", trial: { id: "task-good", task: "fix", exit_code: 0, degraded: true } }],
      },
    },
  });
  writeCheck(
    root,
    "trial-pass",
    `import type { Check } from "../lib/types.ts";
const check: Check = (example) => ({ verdict: example.kind === "task" && example.trial.exit_code === 0 ? "pass" : "fail", evidence: "exit code" });
export default check;`,
  );
  const config = readJson(join(root, "evals", "config.json"));
  const output = await runSuite({ root, config, suiteName: "tasks" });
  assert.equal(output.summary.pass_at_1, 0.5);
  assert.equal(output.summary.pass_at_k, 0.5);
  assert.equal(output.summary.degraded, false);
  assert.equal(output.summary.scored, true);
  assert.equal(output.summary.pass_all.total, 4);
  assert.equal(output.rows.length, 4);

  const degraded = await runSuite({ root, config, suiteName: "degraded" });
  assert.equal(degraded.summary.degraded, true);
  assert.equal(degraded.summary.scored, false);
  assert.equal(degraded.summary.pass_all.total, 0);
  assert.equal(degraded.summary.pass_at_1, undefined);
});

test("check loader fails loud on missing modules or non-function exports", async () => {
  const root = setupProject();
  await assert.rejects(() => loadCheckFile(join(root, "evals", "checks", "nope.ts")), /not found/);
  writeFileSync(join(root, "evals", "checks", "bad.ts"), "export default 42;\n");
  await assert.rejects(() => loadCheckFile(join(root, "evals", "checks", "bad.ts")), /must export a default function/);
  assert.throws(() => writeCheck(root, "Bad Name"), Refused);
});

test("judge record prompt hash consistency is enforced before running", async () => {
  const root = setupProject({
    budget: { max_usd: 1 },
    suites: { judged: { checks: ["drift"], examples: [{ kind: "trace", id: "t1" }] } },
  });
  saveTrace(root, sampleTrace("t1"));
  const record = addJudge(root, "drift");
  assert.deepEqual(checkContextConsistency(record, "2026-12-18"), []);
  writeJson(join(root, "evals", "judges", "drift.json"), { ...record, prompt: "changed prompt" });
  const config = readJson(join(root, "evals", "config.json"));
  await assert.rejects(
    () => runSuite({ root, config, suiteName: "judged", complete: async () => ({ text: "pass", cost_usd: 0 }) }),
    /prompt_sha256 does not match/,
  );
});
