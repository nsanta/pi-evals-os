import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ROOT, makeManifest, makePredictions, readJson, setupProject, tempDir, writeJson } from "./helpers.mjs";

const CLI = join(ROOT, "templates", "evals", "bin", "evals.ts");

function runCli(args, opts = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", ...opts });
}

test("CLI install --check writes nothing, install scaffolds, and help works", () => {
  const root = tempDir();
  const check = runCli(["install", "--check", "--root", root, "--package-root", ROOT]);
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /check only/);
  assert.equal(existsSync(join(root, "evals")), false);

  const install = runCli(["install", "--root", root, "--package-root", ROOT]);
  assert.equal(install.status, 0, install.stderr);
  assert.ok(existsSync(join(root, "evals", "config.json")));
  assert.ok(existsSync(join(root, "evals", "bin", "evals.ts")));

  const help = runCli(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /evals — error analysis/);
  const installHelp = runCli(["install", "--help", "--root", root, "--package-root", ROOT]);
  assert.equal(installHelp.status, 0);
});

test("CLI trace import factory skips in-flight jobs, lists and shows traces", () => {
  const root = setupProject({ sources: { factory: { enabled: true, command: "false" } } });
  const file = join(root, "export.jsonl");
  writeFileSync(
    file,
    [
      JSON.stringify({
        id: "job-1:builder",
        job_id: "job-1",
        role: "builder",
        messages: [{ role: "user", content: "token ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345" }],
        files: { "build.md": "changed" },
        outcome: { stage: "merged", ended: "2026-12-18T00:00:00Z" },
      }),
      JSON.stringify({ id: "job-2:builder", messages: [], outcome: { stage: "spec" } }),
    ].join("\n"),
  );
  const imported = runCli(["trace", "import", "factory", "--file", file, "--root", root]);
  assert.equal(imported.status, 0, imported.stderr);
  assert.match(imported.stdout, /imported: job-1:builder/);
  assert.match(imported.stdout, /skipped: job-2:builder \(in flight \(stage spec\)\)/);
  assert.equal(imported.stdout.includes("ghp_"), false);

  const list = runCli(["trace", "list", "--root", root]);
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /job-1:builder/);
  const show = runCli(["trace", "show", "job-1:builder", "--root", root]);
  assert.equal(show.status, 0, show.stderr);
  assert.match(show.stdout, /\[REDACTED GITHUB TOKEN\]/);

  const disabledRoot = setupProject();
  const refused = runCli(["trace", "import", "factory", "--file", file, "--root", disabledRoot]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /source factory is disabled/);
});

test("CLI trace import pi requires opt-in and a named project", () => {
  const root = setupProject();
  const refused = runCli(["trace", "import", "pi", "--root", root]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /source pi is disabled/);
});

test("CLI check add/list, run, validate and status work end to end", () => {
  const root = setupProject({
    budget: { max_usd: 1 },
    sources: { factory: { enabled: true } },
    suites: {
      smoke: { checks: ["quality"], examples: [{ kind: "trace", id: "t1" }] },
    },
  });
  const added = runCli(["check", "add", "quality", "--root", root]);
  assert.equal(added.status, 0, added.stderr);
  writeFileSync(join(root, "evals", "checks", "quality.ts"), `export default () => ({ verdict: "pass", evidence: "ok" });\n`);
  const listed = runCli(["check", "list", "--root", root]);
  assert.match(listed.stdout, /check\tquality/);

  // Import one trace via jsonl.
  const traceFile = join(root, "trace.jsonl");
  writeFileSync(traceFile, JSON.stringify({ id: "t1", messages: [{ role: "user", content: "hello" }] }) + "\n");
  const imported = runCli(["trace", "import", "jsonl", traceFile, "--root", root]);
  assert.equal(imported.status, 0, imported.stderr);

  const run = runCli(["run", "--suite", "smoke", "--root", root, "--json"]);
  assert.equal(run.status, 0, run.stderr);
  const summary = JSON.parse(run.stdout);
  assert.equal(summary.suite, "smoke");
  assert.equal(summary.pass_all.rate, 1);

  const suggested = runCli(["suggest", "--check", "quality", "--root", root]);
  assert.equal(suggested.status, 0, suggested.stderr);
  assert.match(suggested.stdout, /1 suggestions written.*not labels/);
  const suggestionRows = readFileSync(join(root, "evals", "annotations", "suggestions.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(suggestionRows.length, 1);
  assert.equal(suggestionRows[0].trace, "t1");
  assert.equal(suggestionRows[0].source, "check:quality");
  assert.equal(existsSync(join(root, "evals", "annotations", "labels.jsonl")), false);
  assert.equal(readFileSync(join(root, "evals", "annotations", "manifest.jsonl"), "utf8"), "");

  const auto = runCli(["auto", "--suite", "smoke", "--root", root], { env: { ...process.env, PI_EVALS_FORGER_CONTRACT: "" } });
  assert.equal(auto.status, 0, auto.stderr);
  assert.match(auto.stdout, /smoke: pass-all 1\/1/);
  assert.match(auto.stdout, /suggestions: 1 \(not labels\)/);
  assert.match(auto.stderr, /HTML report is off/);

  const manifest = makeManifest();
  writeManifestFile(root, manifest);
  const predictions = makePredictions(manifest);
  writeJson(join(root, "predictions.json"), predictions);
  writeFileSync(join(root, "evals", "judges", "quality-judge.prompt.md"), "Judge quality.\n");
  const validated = runCli([
    "validate",
    "quality-judge",
    "--check",
    "quality",
    "--model",
    "nan/test-model",
    "--predictions",
    "predictions.json",
    "--threshold",
    "0.8",
    "--root",
    root,
  ]);
  assert.equal(validated.status, 0, validated.stderr);
  assert.match(validated.stdout, /TPR 0\.909 TNR 0\.952/);
  const record = readJson(join(root, "evals", "judges", "quality-judge.json"));
  assert.equal(record.name, "quality-judge");
  assert.equal(record.check, "quality");

  const status = runCli(["status", "--json", "--root", root]);
  assert.equal(status.status, 0, status.stderr);
  const parsed = JSON.parse(status.stdout);
  assert.equal(parsed.project, "");
  assert.ok(parsed.checks.some((check) => check.name === "quality-judge" && check.judge.ok));

  // Report is off with a warning when pi-artifact-forger is not resolvable.
  const report = runCli(["report", "--root", root], { env: { ...process.env, PI_EVALS_FORGER_CONTRACT: "" } });
  assert.equal(report.status, 0, report.stderr);
  assert.match(report.stderr, /HTML report is off/);

  // Unknown command fails loud.
  const unknown = runCli(["wat", "--root", root]);
  assert.notEqual(unknown.status, 0);
  assert.match(unknown.stderr, /unknown command/);
});

test("CLI validate refuses without enough labels and reports missing prompt/model", () => {
  const root = setupProject();
  const small = makeManifest().slice(0, 50);
  writeManifestFile(root, small);
  writeJson(join(root, "predictions.json"), {});
  writeFileSync(join(root, "evals", "judges", "j.prompt.md"), "prompt\n");
  const tooFew = runCli(["validate", "j", "--check", "quality", "--model", "m", "--predictions", "predictions.json", "--root", root]);
  assert.notEqual(tooFew.status, 0);
  assert.match(tooFew.stderr, /need at least 100/);

  const noPrompt = runCli([
    "validate",
    "missing-prompt",
    "--check",
    "quality",
    "--model",
    "m",
    "--predictions",
    "predictions.json",
    "--root",
    root,
  ]);
  assert.notEqual(noPrompt.status, 0);
  assert.match(noPrompt.stderr, /no prompt found/);
});

function writeManifestFile(root, rows) {
  const dir = join(root, "evals", "annotations");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n") + "\n", "utf8");
}
