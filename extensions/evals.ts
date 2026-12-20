/**
 * The live-session eval extension.
 *
 * `/evals <anything>` loads the `evals` skill for interactive requests, while the
 * deterministic subcommands stay fast and local:
 *
 *   /evals status [--json]           label readiness, judge freshness, saturation
 *   /evals flag [note]               snapshot this session as a redacted trace for review
 *   /evals annotate [--port n]       serve the local keyboard-only annotation page
 *   /evals stop                      stop the annotation server started here
 *   /evals run [--suite s] [--trials k]  run a suite; judges need EVALS_JUDGE_COMMAND and a budget cap
 *   /evals report                    render evals/report.html from the latest run
 *   /evals help                      this command list
 *
 * The model also gets four tools: `evals_status`, `evals_trace_list`, `evals_run`
 * and `evals_report`. Everything runs through the project's installed `evals/lib`,
 * the same deterministic code as `evals/bin/evals`; the extension adds no second
 * session reader (it normalizes the live session entries in memory) and no hidden
 * model calls. The annotation server is the only session-scoped resource and is
 * closed on `/evals stop` and `session_shutdown`.
 */

import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readConfig, findProjectRoot } from "../templates/evals/lib/config.ts";
import { commandModelExecutor } from "../templates/evals/lib/executor.ts";
import { expContractFor } from "../templates/evals/lib/exp.ts";
import { parsePiEntries } from "../templates/evals/lib/importers.ts";
import { collectSuggestions, runAuto, suggestionsFromRows } from "../templates/evals/lib/automation.ts";
import { writeReport } from "../templates/evals/lib/report.ts";
import { latestRun, runSuite } from "../templates/evals/lib/runner.ts";
import { startAnnotationServer, type AnnotationServer } from "../templates/evals/lib/server.ts";
import { buildStatus, formatStatus } from "../templates/evals/lib/status.ts";
import { listTraces, saveTrace } from "../templates/evals/lib/store.ts";
import type { EvalsConfig, RunSummary } from "../templates/evals/lib/types.ts";
import { Refused } from "../templates/evals/lib/types.ts";

export const USAGE = `Usage: /evals [subcommand]

  /evals                         load the evals skill for your request
  /evals status [--json]         label readiness, judge freshness, saturation
  /evals flag [note]             snapshot this live session as a redacted trace
  /evals annotate [--port n]     serve the local annotation page (127.0.0.1, token)
  /evals stop                    stop the annotation server
  /evals run [--suite s] [--trials k]  run a configured suite
  /evals auto [--suite s] [--trials k]  run, suggest, report and report status
  /evals suggest [--check a,b]   write review suggestions (never labels)
  /evals report                  render evals/report.html from the latest run
  /evals help                    show this help

Anything else is sent to the model with the evals skill loaded.`;

export interface ParsedEvalsCommand {
  subcommand: string;
  args: string[];
  raw: string;
}

const SUBCOMMANDS = new Set(["status", "flag", "annotate", "stop", "run", "auto", "suggest", "report", "help"]);

export function parseEvalsCommand(args: string): ParsedEvalsCommand {
  const raw = args.trim();
  if (!raw) return { subcommand: "", args: [], raw: "" };
  const tokens = raw.split(/\s+/);
  const first = tokens[0]!.toLowerCase();
  if (SUBCOMMANDS.has(first)) return { subcommand: first, args: tokens.slice(1), raw };
  return { subcommand: "ask", args: tokens, raw };
}

function projectRoot(ctx: ExtensionContext): string {
  try {
    return findProjectRoot(ctx.cwd);
  } catch {
    throw new Refused(`No evals/ scaffold found from ${ctx.cwd}. Run /evals-install first.`);
  }
}

function parseFlags(args: string[]): { positionals: string[]; flags: Record<string, string | true> } {
  const positionals: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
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

function flagValue(flags: Record<string, string | true>, key: string): string | undefined {
  const value = flags[key];
  return typeof value === "string" ? value : undefined;
}

function statusText(config: EvalsConfig, root: string, json: boolean, today?: string): string {
  const report = buildStatus(root, config, today);
  return json ? JSON.stringify(report, null, 2) : formatStatus(report);
}

function traceListText(root: string): string {
  const traces = listTraces(root);
  if (!traces.length) return "no imported traces";
  return traces
    .map((trace) =>
      [trace.id, trace.source, trace.job_id ?? "-", trace.role ?? "-", `${trace.messages} msg`, String(trace.outcome?.stage ?? "-")].join(
        "\t",
      ),
    )
    .join("\n");
}

function snapshotLiveSession(ctx: ExtensionContext, root: string, note: string): string {
  const messages = parsePiEntries(ctx.sessionManager.getBranch(), "live");
  if (!messages.length) throw new Refused("this session has no messages yet");
  const sessionId = ctx.sessionManager.getSessionId();
  const header = ctx.sessionManager.getHeader();
  const now = new Date().toISOString();
  const model = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
  const trace = saveTrace(root, {
    id: `pi-live:${sessionId}`,
    source: "pi",
    imported_at: now,
    project: header?.cwd ?? ctx.cwd,
    role: "live",
    run_id: sessionId,
    session_path: ctx.sessionManager.getSessionFile(),
    messages,
    files: {},
    outcome: {
      stage: "flagged",
      flagged: true,
      ...(note ? { note } : {}),
      ...(model ? { model } : {}),
      started: header?.timestamp,
      ended: now,
    },
  });
  return trace.id;
}

function summaryLine(summary: RunSummary): string {
  const lines = [
    `${summary.suite}: pass-all ${summary.pass_all.passed}/${summary.pass_all.total} (${(summary.pass_all.rate * 100).toFixed(1)}%)`,
  ];
  for (const [name, info] of Object.entries(summary.checks)) {
    lines.push(
      `  ${name}: ${info.passed}/${info.total} (${(info.rate * 100).toFixed(0)}%)${info.saturated ? " saturated — retirement candidate" : ""}`,
    );
  }
  if (summary.degraded) lines.push("  degraded runner: task trials are unscored");
  return lines.join("\n");
}

export default function evalsExtension(pi: ExtensionAPI) {
  let annotationServer: AnnotationServer | null = null;

  const note = (ctx: ExtensionContext, message: string, type: "info" | "warning" | "error" = "info") => {
    ctx.ui.notify(message, type);
    if (!ctx.hasUI) console.log(message);
  };

  const stopAnnotation = async (ctx: ExtensionContext): Promise<void> => {
    if (!annotationServer) return;
    const server = annotationServer;
    annotationServer = null;
    await server.close();
    ctx.ui.setStatus("evals", undefined);
    note(ctx, "evals annotation server stopped");
  };

  const toolText = (text: string, details: Record<string, unknown> = {}, isError = false) => ({
    content: [{ type: "text" as const, text }],
    details,
    ...(isError ? { isError: true } : {}),
  });

  const toolError = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    return toolText(`evals: ${message}`, { error: message }, true);
  };

  pi.on("session_shutdown", async () => {
    if (annotationServer) {
      const server = annotationServer;
      annotationServer = null;
      await server.close();
    }
  });

  pi.registerTool({
    name: "evals_status",
    label: "Evals Status",
    description: "Report eval label readiness, judge validity/staleness and saturated checks for this project.",
    promptSnippet: "Show eval status: label counts, judge validation freshness, saturation and retirement candidates",
    promptGuidelines: [
      "Use evals_status before proposing a new judge or check: fewer than 100 labels or 15 per class means no judge yet.",
      "Never present a check as validated unless evals_status reports its judge ok; run /evals-install if evals/ is missing.",
    ],
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
      try {
        const root = projectRoot(ctx);
        const report = buildStatus(root, readConfig(root));
        return toolText(formatStatus(report), { report });
      } catch (e) {
        return toolError(e);
      }
    },
  });

  pi.registerTool({
    name: "evals_trace_list",
    label: "Evals Trace List",
    description: "List imported normalized eval traces for this project with source, role, message count, stage and hash prefix.",
    promptSnippet: "List imported eval traces (ids, source, role, messages, outcome stage)",
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
      try {
        const root = projectRoot(ctx);
        const traces = listTraces(root);
        return toolText(traceListText(root), { traces });
      } catch (e) {
        return toolError(e);
      }
    },
  });

  pi.registerTool({
    name: "evals_run",
    label: "Evals Run",
    description:
      "Run one eval suite over its examples, recording results and per-check rates under evals/runs/. Judge suites need EVALS_JUDGE_COMMAND and a positive budget cap in evals/config.json.",
    promptSnippet: "Run an eval suite and report pass-all plus per-check rates; failures are listed for reading",
    promptGuidelines: [
      "Run evals only after a suite exists; never run a model-backed judge suite without the budget cap in evals/config.json.",
      "Read every failing evidence line before drawing a conclusion about a prompt change.",
    ],
    parameters: Type.Object({
      suite: Type.Optional(Type.String({ description: "Configured suite name; defaults to the only configured suite" })),
      trials: Type.Optional(Type.Number({ description: "Positive integer number of trials (default: suite/config trials)" })),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      try {
        const root = projectRoot(ctx);
        const config = readConfig(root);
        const suiteName = params.suite ?? (Object.keys(config.suites).length === 1 ? Object.keys(config.suites)[0] : undefined);
        if (!suiteName) throw new Refused(`pass suite; configured suites: ${Object.keys(config.suites).join(", ") || "none"}`);
        if (params.trials !== undefined && (!Number.isInteger(params.trials) || params.trials < 1)) {
          throw new Refused("trials must be a positive integer");
        }
        const complete = commandModelExecutor();
        const expVersion = expContractFor(root)?.version ?? null;
        const output = await runSuite({ root, config, suiteName, trials: params.trials, complete, expVersion });
        return toolText(`${summaryLine(output.summary)}\nrun: ${output.runDir}`, { summary: output.summary, runDir: output.runDir });
      } catch (e) {
        return toolError(e);
      }
    },
  });

  pi.registerTool({
    name: "evals_report",
    label: "Evals Report",
    description:
      "Render evals/report.html from the latest run facts using the pi-artifact-forger contract; off with a warning when absent.",
    promptSnippet: "Render the HTML facts report from the latest eval run",
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
      try {
        const root = projectRoot(ctx);
        const config = readConfig(root);
        const latest = latestRun(root);
        if (!latest) throw new Refused("no runs yet; run an eval suite first");
        const result = writeReport(root, latest.summary, latest.rows, config);
        if (!result.written) return toolText(result.warning ?? "report is off", { written: false, warning: result.warning });
        return toolText(`wrote ${result.path}`, { written: true, path: result.path });
      } catch (e) {
        return toolError(e);
      }
    },
  });

  pi.registerCommand("evals", {
    description: "Eval loop: status, flag this session, annotate, run suite, report — or load the evals skill for anything else",
    getArgumentCompletions: (prefix) => {
      const options = ["status", "flag", "annotate", "stop", "run", "auto", "suggest", "report", "help"].filter((name) =>
        name.startsWith(prefix.trim()),
      );
      return options.length ? options.map((value) => ({ value, label: value })) : null;
    },
    handler: async (args, ctx) => {
      const parsed = parseEvalsCommand(args);
      try {
        if (parsed.subcommand === "ask") {
          const brief =
            `Load the \`evals\` skill and follow it for this request. Work from the repo root; never commit trace text.\n\n` +
            `Request: ${parsed.raw}`;
          if (!ctx.hasUI) console.log(brief);
          pi.sendMessage({ customType: "evals", content: brief, display: true }, { triggerTurn: true });
          return;
        }
        if (parsed.subcommand === "help") {
          note(ctx, USAGE);
          return;
        }
        if (parsed.subcommand === "status") {
          const root = projectRoot(ctx);
          const { flags } = parseFlags(parsed.args);
          note(ctx, statusText(readConfig(root), root, flags.json === true));
          return;
        }
        if (parsed.subcommand === "flag") {
          const root = projectRoot(ctx);
          const noteText = parsed.args.join(" ").trim();
          const traceId = snapshotLiveSession(ctx, root, noteText);
          const at = new Date().toISOString();
          pi.appendEntry("evals-flag", { trace_id: traceId, note: noteText || undefined, at });
          note(ctx, `flagged ${traceId} for review (redacted); open /evals annotate to label it`);
          return;
        }
        if (parsed.subcommand === "annotate") {
          const root = projectRoot(ctx);
          if (annotationServer) {
            note(ctx, `annotation server already running: ${annotationServer.url}`);
            return;
          }
          const { flags } = parseFlags(parsed.args);
          const portRaw = flagValue(flags, "port");
          const port = portRaw === undefined ? 0 : Number(portRaw);
          if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Refused("--port must be 0..65535");
          const annotator = flagValue(flags, "annotator") ?? process.env.USER ?? "maintainer";
          const server = await startAnnotationServer({ root, port, annotator });
          annotationServer = server;
          ctx.ui.setStatus("evals", `annotate ${server.url}`);
          note(ctx, `annotation server: ${server.url}\nOpen it in a browser; /evals stop or Ctrl+C stops it.`);
          return;
        }
        if (parsed.subcommand === "stop") {
          if (!annotationServer) {
            note(ctx, "no annotation server is running");
            return;
          }
          await stopAnnotation(ctx);
          return;
        }
        if (parsed.subcommand === "run") {
          const root = projectRoot(ctx);
          const config = readConfig(root);
          const { flags, positionals } = parseFlags(parsed.args);
          const suiteName =
            flagValue(flags, "suite") ??
            positionals[0] ??
            (Object.keys(config.suites).length === 1 ? Object.keys(config.suites)[0] : undefined);
          if (!suiteName) throw new Refused(`pass --suite <name>; configured: ${Object.keys(config.suites).join(", ") || "none"}`);
          const trialsRaw = flagValue(flags, "trials");
          const trials = trialsRaw === undefined ? undefined : Number(trialsRaw);
          if (trials !== undefined && (!Number.isInteger(trials) || trials < 1)) throw new Refused("--trials must be a positive integer");
          const expVersion = expContractFor(root)?.version ?? null;
          const output = await runSuite({ root, config, suiteName, trials, complete: commandModelExecutor(), expVersion });
          note(ctx, `${summaryLine(output.summary)}\nrun: ${output.runDir}`);
          return;
        }
        if (parsed.subcommand === "suggest") {
          const root = projectRoot(ctx);
          const config = readConfig(root);
          const { flags } = parseFlags(parsed.args);
          if (flags["from-latest"] === true) {
            const latest = latestRun(root);
            if (!latest) throw new Refused("no runs yet; run /evals run --suite <name> first");
            const runName = latest.dir.split(/[\\/]/).pop() ?? "latest";
            const written = suggestionsFromRows(root, latest.rows, `run:${runName}`);
            note(ctx, `${written} suggestions written (not labels)`);
            return;
          }
          const checks = flagValue(flags, "check")
            ?.split(",")
            .map((name) => name.trim())
            .filter(Boolean);
          const outcome = await collectSuggestions({ root, config, checks, complete: commandModelExecutor() });
          note(ctx, `${outcome.written} suggestions written (not labels); ${outcome.total} total`);
          return;
        }
        if (parsed.subcommand === "auto") {
          const root = projectRoot(ctx);
          const config = readConfig(root);
          const { flags, positionals } = parseFlags(parsed.args);
          const suiteName =
            flagValue(flags, "suite") ??
            positionals[0] ??
            (config.suites["factory-static"]
              ? "factory-static"
              : Object.keys(config.suites).length === 1
                ? Object.keys(config.suites)[0]
                : undefined);
          if (!suiteName) throw new Refused(`pass --suite <name>; configured: ${Object.keys(config.suites).join(", ") || "none"}`);
          const trialsRaw = flagValue(flags, "trials");
          const trials = trialsRaw === undefined ? undefined : Number(trialsRaw);
          if (trials !== undefined && (!Number.isInteger(trials) || trials < 1)) throw new Refused("--trials must be a positive integer");
          const outcome = await runAuto({
            root,
            config,
            suiteName,
            trials,
            complete: commandModelExecutor(),
            expVersion: expContractFor(root)?.version ?? null,
          });
          note(
            ctx,
            `${summaryLine(outcome.summary)}\nsuggestions: ${outcome.suggestions} (not labels)\n` +
              (outcome.report.written ? `report: ${outcome.report.path}` : (outcome.report.warning ?? "report is off")) +
              `\nrun: ${outcome.runDir}`,
            outcome.report.written ? "info" : "warning",
          );
          return;
        }
        if (parsed.subcommand === "report") {
          const root = projectRoot(ctx);
          const config = readConfig(root);
          const latest = latestRun(root);
          if (!latest) throw new Refused("no runs yet; run /evals run --suite <name> first");
          const result = writeReport(root, latest.summary, latest.rows, config);
          if (!result.written) {
            note(ctx, result.warning ?? "report is off", "warning");
            return;
          }
          note(ctx, `wrote ${result.path}`);
          return;
        }
      } catch (e) {
        note(ctx, e instanceof Error ? e.message : String(e), "error");
      }
    },
  });
}
