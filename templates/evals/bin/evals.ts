// The deterministic evals CLI. No hidden model calls: only `run` with judges or
// `validate` without predictions can spend, and only under the config budget cap.
//
// Usage:
//   evals trace import factory [--file <jsonl>]   consume `job trace export` JSONL
//   evals trace import pi [--project <cwd>] [--sessions-dir <dir>]   opt-in pi sessions
//   evals trace import jsonl <file>               JSONL escape hatch
//   evals trace list                              imported trace summaries
//   evals trace show <id>                         one normalized trace as JSON
//   evals annotate [--port 0] [--annotator <name>]   local served annotation page
//   evals check add <name>                        scaffold evals/checks/<name>.ts
//   evals check list                              list checks and judges
//   evals run [--suite <name>] [--trials k] [--predictions <file>] [--json]
//   evals auto [--suite <name>] [--trials k] [--predictions <file>] [--json]  run + suggestions + report + status
//   evals suggest [--check a,b] [--predictions <file>] [--from-run <ts>|--from-latest]
//   evals validate <judge> [--check <failure-mode>] [--predictions <file>]
//                  [--model <provider/id>] [--prompt <file>] [--threshold <0..1>]
//   evals report [--run <timestamp>]               render evals/report.html
//   evals status [--json]                          label/judge readiness and saturation
//   evals install [--check] [--package-root <dir>] scaffold or refresh evals/
//
// --root <dir> names the project root (default: nearest ancestor with evals/config.json).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { addOpenNote, readLabels, readManifest } from "../lib/annotations.ts";
import { collectSuggestions, runAuto, suggestionsFromRows } from "../lib/automation.ts";
import { writeCheck, listCheckNames } from "../lib/checks.ts";
import { findProjectRoot, judgeModel, readConfig } from "../lib/config.ts";
import { commandModelExecutor } from "../lib/executor.ts";
import { expContractFor } from "../lib/exp.ts";
import { importFactoryJsonl, importGenericJsonl, importPiDirectory, type ImportReport } from "../lib/importers.ts";
import { formatInstallPlan, installEvals } from "../lib/install.ts";
import { createJudgeCheck, listJudgeNames, loadJudge, judgeInput } from "../lib/judges.ts";
import { writeReport } from "../lib/report.ts";
import { listRuns, latestRun, runSuite, BudgetTracker } from "../lib/runner.ts";
import { startAnnotationServer } from "../lib/server.ts";
import { formatStatus, buildStatus } from "../lib/status.ts";
import { getTrace, listTraces, saveTrace } from "../lib/store.ts";
import { buildJudgeRecord } from "../lib/validation.ts";
import type { CheckCtx, EvalsConfig, Example, TraceRecord, VerdictKind } from "../lib/types.ts";
import { Refused, die } from "../lib/types.ts";

const USAGE = `evals — error analysis, checks, judges and benchmark suites

  trace import factory [--file <jsonl>]
  trace import pi [--project <cwd>] [--sessions-dir <dir>]
  trace import jsonl <file>
  trace list
  trace show <id>
  annotate [--port 0] [--annotator <name>]
  check add <name>
  check list
  run [--suite <name>] [--trials k] [--predictions <file>] [--json]
  auto [--suite <name>] [--trials k] [--predictions <file>] [--json]
  suggest [--check a,b] [--predictions <file>] [--from-run <ts>|--from-latest]
  validate <judge> [--check <failure-mode>] [--predictions <file>] [--model <provider/id>] [--prompt <file>] [--threshold <0..1>]
  report [--run <timestamp>]
  status [--json]
  install [--check] [--package-root <dir>]

Global: --root <dir> (project root), --package-root <dir> (pi-evals-os package).`;

interface Parsed {
  positionals: string[];
  flags: Record<string, string | true>;
}

function parseArgs(argv: string[], valueFlags: string[]): Parsed {
  const values = new Set(valueFlags);
  const positionals: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "-h" || arg === "--help") {
      flags.help = true;
    } else if (arg.startsWith("--")) {
      const key = arg.slice(2);
      if (values.has(key)) {
        const next = argv[i + 1];
        if (next === undefined) throw new Refused(`--${key} needs a value`);
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function withRoot(argv: string[], valueFlags: string[], allowMissing = false): { root: string; rest: Parsed } {
  // --root can appear anywhere; extract it before command-specific parsing.
  const filtered: string[] = [];
  let rootArg: string | undefined;
  let packageRootArg: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root") {
      rootArg = argv[i + 1];
      i += 1;
    } else if (argv[i] === "--package-root") {
      packageRootArg = argv[i + 1];
      i += 1;
    } else {
      filtered.push(argv[i]!);
    }
  }
  const parsed = parseArgs(filtered, valueFlags);
  if (packageRootArg !== undefined) parsed.flags["package-root"] = packageRootArg;
  if (parsed.flags.root !== undefined) rootArg = String(parsed.flags.root);
  const root = rootArg ? resolve(rootArg) : allowMissing ? resolve(process.cwd()) : findProjectRoot(process.cwd());
  return { root, rest: parsed };
}

function flagString(parsed: Parsed, key: string): string | undefined {
  const value = parsed.flags[key];
  return typeof value === "string" ? value : undefined;
}

function printImport(root: string, report: ImportReport): void {
  for (const id of report.imported) console.log(`imported: ${id}`);
  for (const skipped of report.skipped) console.log(`skipped: ${skipped.id} (${skipped.reason})`);
  console.log(`${report.imported.length} imported, ${report.skipped.length} skipped into ${join(root, "evals", "traces")}`);
}

function saveInputs(root: string, inputs: Omit<TraceRecord, "text_sha256">[]): ImportReport {
  const imported: string[] = [];
  for (const input of inputs) imported.push(saveTrace(root, input).id);
  return { imported, skipped: [] };
}

function readPredictions(path: string): Record<string, VerdictKind> {
  if (!existsSync(path)) throw new Refused(`${path}: missing`);
  const text = readFileSync(path, "utf8").trim();
  if (!text) return {};
  if (text.startsWith("{") || text.startsWith("[")) {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) {
      const out: Record<string, VerdictKind> = {};
      for (const row of parsed) {
        if (!row || typeof row !== "object" || typeof row.id !== "string" || (row.verdict !== "pass" && row.verdict !== "fail")) {
          throw new Refused(`${path}: prediction rows need id and verdict (pass|fail)`);
        }
        out[row.id] = row.verdict;
        if (typeof row.check === "string" && typeof row.example === "string") out[`${row.check}:${row.example}`] = row.verdict;
      }
      return out;
    }
    if (parsed && typeof parsed === "object") {
      const out: Record<string, VerdictKind> = {};
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (value !== "pass" && value !== "fail") throw new Refused(`${path}: ${key} must be pass or fail`);
        out[key] = value;
      }
      return out;
    }
  }
  const out: Record<string, VerdictKind> = {};
  for (const [index, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    let row: any;
    try {
      row = JSON.parse(line);
    } catch {
      throw new Refused(`${path}:${index + 1}: invalid JSON`);
    }
    if (!row || typeof row.id !== "string" || (row.verdict !== "pass" && row.verdict !== "fail")) {
      throw new Refused(`${path}:${index + 1}: prediction rows need id and verdict (pass|fail)`);
    }
    out[row.id] = row.verdict;
    if (typeof row.check === "string" && typeof row.example === "string") out[`${row.check}:${row.example}`] = row.verdict;
  }
  return out;
}

function defaultPackageRoot(root: string): string {
  const env = process.env.PI_EVALS_PACKAGE_ROOT;
  if (env) return resolve(env);
  const here = dirname(fileURLToPath(import.meta.url));
  const repoCandidate = resolve(here, "..", "..", "..");
  if (existsSync(join(repoCandidate, "templates", "evals"))) return repoCandidate;
  try {
    const req = createRequire(join(root, "package.json"));
    return dirname(req.resolve("pi-evals-os/package.json"));
  } catch {
    throw new Refused("cannot locate the pi-evals-os package; pass --package-root <dir> or set PI_EVALS_PACKAGE_ROOT");
  }
}

function toolAsExample(trace: TraceRecord): Example {
  return { kind: "trace", id: trace.id, messages: trace.messages, files: trace.files, outcome: trace.outcome };
}

async function cmdValidate(root: string, config: EvalsConfig, parsed: Parsed): Promise<void> {
  const judgeName = parsed.positionals[0];
  if (!judgeName) throw new Refused(`validate needs a judge name\n\n${USAGE}`);
  const existing = loadJudge(root, judgeName);
  const checkName = flagString(parsed, "check") ?? existing?.check ?? judgeName;
  const promptPath = flagString(parsed, "prompt");
  let prompt = existing?.prompt;
  if (promptPath) prompt = readFileSync(isAbsolute(promptPath) ? promptPath : resolve(root, promptPath), "utf8");
  const promptFile = join(root, "evals", "judges", `${judgeName}.prompt.md`);
  if (!prompt && existsSync(promptFile)) prompt = readFileSync(promptFile, "utf8");
  if (!prompt) throw new Refused(`judge ${judgeName}: no prompt found; add evals/judges/${judgeName}.prompt.md or pass --prompt`);
  const model = flagString(parsed, "model") ?? existing?.model ?? judgeModel(config, judgeName);
  if (!model) throw new Refused(`judge ${judgeName}: no model set; pass --model or set models.judges.${judgeName} in evals/config.json`);
  const thresholdRaw = flagString(parsed, "threshold");
  const threshold = thresholdRaw === undefined ? existing?.threshold : Number(thresholdRaw);
  if (threshold !== undefined && (Number.isNaN(threshold) || threshold < 0 || threshold > 1)) {
    throw new Refused("--threshold must be between 0 and 1");
  }
  const manifest = readManifest(root);
  const predictionsPath = flagString(parsed, "predictions");
  let predictions: Record<string, VerdictKind>;
  if (predictionsPath) {
    predictions = readPredictions(isAbsolute(predictionsPath) ? predictionsPath : resolve(root, predictionsPath));
  } else {
    const complete = commandModelExecutor();
    if (!complete) {
      throw new Refused(
        `validate ${judgeName}: no predictions file and no EVALS_JUDGE_COMMAND configured; pass --predictions <file> for offline validation or configure the model executor`,
      );
    }
    const budget = new BudgetTracker(config, `validate ${judgeName}`);
    const labels = readLabels(root).filter((label) => label.check === checkName && label.split === "test");
    const recordForSlice = { ...(existing ?? ({} as any)), name: judgeName, check: checkName, prompt, model };
    predictions = {};
    for (const label of labels) {
      const trace = getTrace(root, label.trace);
      const example = toolAsExample(trace);
      const response = await complete({ model, prompt, input: judgeInput(recordForSlice as any, example) });
      budget.add(response);
      const predicted = createJudgeCheck(recordForSlice as any, async () => response);
      const verdict = await predicted(example, {} as CheckCtx);
      predictions[label.id] = verdict.verdict;
    }
  }
  const record = buildJudgeRecord(
    { judge: judgeName, check: checkName, prompt, model, date: new Date().toISOString().slice(0, 10), threshold },
    manifest,
    predictions,
    config,
  );
  const target = join(root, "evals", "judges", `${judgeName}.json`);
  const stored = { ...record, ...(existing?.slice ? { slice: existing.slice } : {}) };
  writeFileSync(target, `${JSON.stringify(stored, null, 2)}\n`);
  console.log(
    `${judgeName}: validated on ${record.counts.test_pass + record.counts.test_fail} test labels; TPR ${record.tpr.toFixed(3)} TNR ${record.tnr.toFixed(3)}; split ${record.split_hash.slice(0, 12)}; wrote ${target}`,
  );
}

async function main(argv: string[]): Promise<void> {
  if (!argv.length || argv[0] === "-h" || argv[0] === "--help") {
    console.log(USAGE);
    return;
  }
  const command = argv[0];
  const after = argv.slice(1);

  if (command === "install") {
    const { root, rest } = withRoot(after, ["package-root"], true);
    if (rest.positionals.length) throw new Refused(`bad arguments: ${argv.join(" ")}`);
    const packageRoot = flagString(rest, "package-root") ?? defaultPackageRoot(root);
    const dryRun = rest.flags.check === true;
    if (!dryRun && !existsSync(join(root, "package.json"))) {
      /* installing into a directory without package.json is still allowed */
    }
    const result = installEvals({ root, packageRoot, dryRun });
    console.log(formatInstallPlan(result));
    return;
  }

  const valueFlags = [
    "root",
    "file",
    "project",
    "sessions-dir",
    "port",
    "annotator",
    "suite",
    "trials",
    "predictions",
    "check",
    "model",
    "prompt",
    "threshold",
    "run",
    "from-run",
    "package-root",
  ];
  const { root, rest } = withRoot(after, valueFlags);
  if (rest.flags.help === true) {
    console.log(USAGE);
    return;
  }
  const config = readConfig(root);

  if (command === "trace") {
    const sub = rest.positionals[0];
    if (sub === "import") {
      const source = rest.positionals[1];
      if (source === "factory") {
        if (config.sources.factory?.enabled !== true) {
          throw new Refused("source factory is disabled; set sources.factory.enabled to true in evals/config.json");
        }
        let text: string;
        const file = flagString(rest, "file");
        if (file) {
          text = readFileSync(isAbsolute(file) ? file : resolve(root, file), "utf8");
        } else {
          const cmd = config.sources.factory.command ?? "factory/bin/job trace export";
          const result = spawnSync("/bin/sh", ["-c", cmd], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
          if (result.status !== 0) throw new Refused(`\`${cmd}\` failed (${result.status}): ${result.stderr.trim()}`);
          text = result.stdout;
        }
        const parsed = importFactoryJsonl(text);
        const report = saveInputs(root, parsed.imported);
        printImport(root, { imported: report.imported, skipped: parsed.skipped });
        return;
      }
      if (source === "pi") {
        if (config.sources.pi?.enabled !== true) {
          throw new Refused("source pi is disabled; set sources.pi.enabled to true in evals/config.json (trace text stays local)");
        }
        const project = flagString(rest, "project") ?? config.sources.pi.project;
        if (!project)
          throw new Refused(
            "pi import needs --project <cwd> (or sources.pi.project); importing another project requires naming it explicitly",
          );
        const sessionsDirRaw =
          flagString(rest, "sessions-dir") ?? config.sources.pi.sessions_dir ?? join(homedir(), ".pi", "agent", "sessions");
        const sessionsDir = sessionsDirRaw.startsWith("~") ? join(homedir(), sessionsDirRaw.slice(1)) : sessionsDirRaw;
        const parsed = importPiDirectory({ sessionsDir, project });
        const report = saveInputs(root, parsed.imported);
        printImport(root, { imported: report.imported, skipped: parsed.skipped });
        return;
      }
      if (source === "jsonl") {
        if (config.sources.jsonl?.enabled === false) throw new Refused("source jsonl is disabled in evals/config.json");
        const file = rest.positionals[2] ?? flagString(rest, "file");
        if (!file) throw new Refused("trace import jsonl needs a file path");
        const text = readFileSync(isAbsolute(file) ? file : resolve(root, file), "utf8");
        const inputs = importGenericJsonl(text);
        printImport(root, saveInputs(root, inputs));
        return;
      }
      throw new Refused(`unknown trace source: ${source ?? "(missing)"}\n\n${USAGE}`);
    }
    if (sub === "list") {
      const traces = listTraces(root);
      if (!traces.length) {
        console.log("no imported traces");
        return;
      }
      for (const trace of traces) {
        console.log(
          [
            trace.id,
            trace.source,
            trace.job_id ?? "-",
            trace.role ?? "-",
            `${trace.messages} msg`,
            String(trace.outcome?.stage ?? "-"),
            trace.text_sha256.slice(0, 12),
          ].join("\t"),
        );
      }
      return;
    }
    if (sub === "show") {
      const id = rest.positionals[1];
      if (!id) throw new Refused("trace show needs an id");
      console.log(JSON.stringify(getTrace(root, id), null, 2));
      return;
    }
    throw new Refused(`bad trace arguments\n\n${USAGE}`);
  }

  if (command === "annotate") {
    const port = flagString(rest, "port") ? Number(flagString(rest, "port")) : 0;
    const annotator = flagString(rest, "annotator") ?? process.env.USER ?? "maintainer";
    const server = await startAnnotationServer({ root, annotator, port });
    console.log(`annotation server: ${server.url}`);
    console.log("open the URL in your browser; press Ctrl+C or the Stop button to stop.");
    await new Promise<void>((resolveClose) => {
      server.server.once("close", () => resolveClose());
      process.once("SIGINT", () => void server.close());
    });
    return;
  }

  if (command === "check") {
    const sub = rest.positionals[0];
    if (sub === "add") {
      const name = rest.positionals[1];
      if (!name) throw new Refused("check add needs a name");
      console.log(writeCheck(root, name));
      return;
    }
    if (sub === "list") {
      for (const name of listCheckNames(root)) console.log(`check\t${name}`);
      for (const name of listJudgeNames(root)) console.log(`judge\t${name}`);
      return;
    }
    throw new Refused(`bad check arguments\n\n${USAGE}`);
  }

  if (command === "run") {
    const suiteName = flagString(rest, "suite") ?? (Object.keys(config.suites).length === 1 ? Object.keys(config.suites)[0]! : undefined);
    if (!suiteName) throw new Refused(`run needs --suite <name> (configured: ${Object.keys(config.suites).join(", ") || "none"})`);
    const trialsRaw = flagString(rest, "trials");
    const trials = trialsRaw === undefined ? undefined : Number(trialsRaw);
    if (trials !== undefined && (!Number.isInteger(trials) || trials < 1)) throw new Refused("--trials must be a positive integer");
    const predictionsPath = flagString(rest, "predictions");
    const predictions = predictionsPath ? readPredictions(predictionsPath) : undefined;
    const complete = predictions ? undefined : commandModelExecutor();
    const expVersion = expContractFor(root)?.version ?? null;
    const output = await runSuite({ root, config, suiteName, trials, predictions, complete, expVersion });
    if (rest.flags.json === true) {
      console.log(JSON.stringify(output.summary, null, 2));
    } else {
      console.log(
        `${suiteName}: pass-all ${output.summary.pass_all.passed}/${output.summary.pass_all.total} (${(output.summary.pass_all.rate * 100).toFixed(1)}%)`,
      );
      for (const [name, info] of Object.entries(output.summary.checks)) {
        console.log(
          `  ${name}: ${info.passed}/${info.total} (${(info.rate * 100).toFixed(0)}%)${info.saturated ? " saturated — retirement candidate" : ""}`,
        );
      }
      if (output.summary.degraded) console.log("  degraded runner: task trials are unscored");
      console.log(`run: ${output.runDir}`);
    }
    return;
  }

  if (command === "suggest") {
    const fromRun = flagString(rest, "from-run");
    const fromLatest = rest.flags["from-latest"] === true;
    if (fromRun !== undefined || fromLatest) {
      let runName = fromRun;
      let rows: any[];
      if (runName) {
        const dir = join(root, "evals", "runs", runName);
        if (!existsSync(join(dir, "results.jsonl")))
          throw new Refused(`run not found: ${runName} (available: ${listRuns(root).join(", ") || "none"})`);
        rows = readFileSync(join(dir, "results.jsonl"), "utf8")
          .split("\n")
          .filter((line) => line.trim())
          .map((line) => JSON.parse(line));
      } else {
        const latest = latestRun(root);
        if (!latest) throw new Refused("no runs yet; run `evals run` first");
        runName = latest.dir.split(/[\\/]/).pop() ?? "latest";
        rows = latest.rows;
      }
      const written = suggestionsFromRows(root, rows, `run:${runName}`);
      console.log(`${written} suggestions written to evals/annotations/suggestions.jsonl (not labels)`);
      return;
    }
    const checks = flagString(rest, "check")
      ?.split(",")
      .map((name) => name.trim())
      .filter(Boolean);
    const predictionsPath = flagString(rest, "predictions");
    const predictions = predictionsPath
      ? readPredictions(isAbsolute(predictionsPath) ? predictionsPath : resolve(root, predictionsPath))
      : undefined;
    const outcome = await collectSuggestions({
      root,
      config,
      checks,
      predictions,
      complete: predictions ? undefined : commandModelExecutor(),
    });
    console.log(`${outcome.written} suggestions written to evals/annotations/suggestions.jsonl (not labels); ${outcome.total} total`);
    return;
  }

  if (command === "auto") {
    const suiteName =
      flagString(rest, "suite") ??
      (config.suites["factory-static"]
        ? "factory-static"
        : Object.keys(config.suites).length === 1
          ? Object.keys(config.suites)[0]!
          : undefined);
    if (!suiteName) throw new Refused(`auto needs --suite <name> (configured: ${Object.keys(config.suites).join(", ") || "none"})`);
    const trialsRaw = flagString(rest, "trials");
    const trials = trialsRaw === undefined ? undefined : Number(trialsRaw);
    if (trials !== undefined && (!Number.isInteger(trials) || trials < 1)) throw new Refused("--trials must be a positive integer");
    const predictionsPath = flagString(rest, "predictions");
    const predictions = predictionsPath
      ? readPredictions(isAbsolute(predictionsPath) ? predictionsPath : resolve(root, predictionsPath))
      : undefined;
    const outcome = await runAuto({
      root,
      config,
      suiteName,
      trials,
      predictions,
      complete: predictions ? undefined : commandModelExecutor(),
      expVersion: expContractFor(root)?.version ?? null,
    });
    if (rest.flags.json === true) {
      console.log(JSON.stringify({ ...outcome, status: undefined }, null, 2));
    } else {
      console.log(
        `${suiteName}: pass-all ${outcome.summary.pass_all.passed}/${outcome.summary.pass_all.total} (${(outcome.summary.pass_all.rate * 100).toFixed(1)}%)`,
      );
      for (const [name, info] of Object.entries(outcome.summary.checks)) {
        console.log(
          `  ${name}: ${info.passed}/${info.total} (${(info.rate * 100).toFixed(0)}%)${info.saturated ? " saturated — retirement candidate" : ""}`,
        );
      }
      console.log(`run: ${outcome.runDir}`);
      console.log(`suggestions: ${outcome.suggestions} (not labels)`);
      if (outcome.report.written) console.log(`report: ${outcome.report.path}`);
      else console.warn(outcome.report.warning ?? "report is off");
      console.log(formatStatus(outcome.status));
    }
    return;
  }

  if (command === "validate") {
    await cmdValidate(root, config, rest);
    return;
  }

  if (command === "report") {
    const runName = flagString(rest, "run");
    let loaded: { summary: any; rows: any[] } | null;
    if (runName) {
      const dir = join(root, "evals", "runs", runName);
      if (!existsSync(join(dir, "summary.json")))
        throw new Refused(`run not found: ${runName} (available: ${listRuns(root).join(", ") || "none"})`);
      loaded = {
        summary: JSON.parse(readFileSync(join(dir, "summary.json"), "utf8")),
        rows: existsSync(join(dir, "results.jsonl"))
          ? readFileSync(join(dir, "results.jsonl"), "utf8")
              .split("\n")
              .filter((line) => line.trim())
              .map((line) => JSON.parse(line))
          : [],
      };
    } else {
      loaded = latestRun(root);
    }
    if (!loaded) throw new Refused("no runs yet; run `evals run` first");
    const result = writeReport(root, loaded.summary, loaded.rows, config);
    if (!result.written) {
      console.warn(result.warning);
      return;
    }
    console.log(`wrote ${result.path}`);
    return;
  }

  if (command === "status") {
    const report = buildStatus(root, config);
    console.log(rest.flags.json === true ? JSON.stringify(report, null, 2) : formatStatus(report));
    return;
  }

  if (command === "add-open-note") {
    // Small helper for scripts/tests; the browser page is the normal writer.
    const trace = rest.positionals[0];
    const note = rest.positionals[1];
    if (!trace || !note) throw new Refused("add-open-note needs <trace> <note>");
    addOpenNote(root, {
      trace,
      note,
      annotator: flagString(rest, "annotator") ?? process.env.USER ?? "maintainer",
      at: new Date().toISOString(),
    });
    return;
  }

  throw new Refused(`unknown command: ${command}\n\n${USAGE}`);
}

main(process.argv.slice(2)).catch((error) => {
  if (error instanceof Refused) die(error.message);
  die(error?.stack ?? String(error));
});
