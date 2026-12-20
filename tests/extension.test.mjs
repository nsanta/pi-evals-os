import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import evalsExtension, { parseEvalsCommand, USAGE } from "../extensions/evals.ts";
import evalsInstallExtension from "../extensions/evals-install.ts";
import { readLabels, readSuggestions } from "../templates/evals/lib/annotations.ts";
import { getTrace, listTraces, saveTrace } from "../templates/evals/lib/store.ts";
import { ROOT, readJson, sampleTrace, setupProject, tempDir, writeJson } from "./helpers.mjs";

function fakePi() {
  const state = { commands: {}, tools: {}, events: {}, messages: [], entries: [] };
  const api = {
    on(event, handler) {
      (state.events[event] ??= []).push(handler);
    },
    registerCommand(name, options) {
      state.commands[name] = options;
    },
    registerTool(tool) {
      state.tools[tool.name] = tool;
    },
    sendMessage(message, options) {
      state.messages.push({ message, options });
    },
    appendEntry(customType, data) {
      state.entries.push({ customType, data });
    },
  };
  return { api, state };
}

function fakeCtx(root, overrides = {}) {
  const notes = [];
  const statuses = [];
  const entries = [
    { type: "model_change", id: "m1", provider: "nan", modelId: "test" },
    {
      type: "message",
      id: "e1",
      timestamp: "2026-12-18T00:00:01Z",
      message: { role: "user", content: "token sk-ant-abcdefghijklmnop1234" },
    },
    { type: "message", id: "e2", timestamp: "2026-12-18T00:00:02Z", message: { role: "assistant", content: "I changed src/a.ts" } },
  ];
  const ctx = {
    cwd: root,
    hasUI: false,
    model: { provider: "nan", id: "test" },
    ui: {
      notify(message, type) {
        notes.push({ message, type });
      },
      setStatus(key, text) {
        statuses.push({ key, text });
      },
    },
    sessionManager: {
      getBranch: () => entries,
      getSessionId: () => "session-1",
      getSessionFile: () => join(root, "session.jsonl"),
      getHeader: () => ({ type: "session", version: 3, id: "session-1", timestamp: "2026-12-18T00:00:00Z", cwd: root }),
    },
    ...overrides,
  };
  return { ctx, notes, statuses };
}

async function runTool(tool, params, ctx) {
  return tool.execute("call-1", params, undefined, undefined, ctx);
}

test("parseEvalsCommand keeps deterministic subcommands and routes anything else to the skill", () => {
  assert.deepEqual(parseEvalsCommand(""), { subcommand: "", args: [], raw: "" });
  assert.equal(parseEvalsCommand("status --json").subcommand, "status");
  assert.deepEqual(parseEvalsCommand("flag note here").args, ["note", "here"]);
  assert.equal(parseEvalsCommand("help").subcommand, "help");
  assert.equal(parseEvalsCommand("why did this job fail?").subcommand, "ask");
  assert.match(USAGE, /\/evals flag/);
});

test("evals extension registers command, tools and shutdown; routes open requests to the skill", async () => {
  const { api, state } = fakePi();
  evalsExtension(api);
  assert.ok(state.commands.evals);
  assert.deepEqual(Object.keys(state.tools).sort(), ["evals_report", "evals_run", "evals_status", "evals_trace_list"]);
  assert.equal(state.events.session_shutdown.length, 1);
  assert.ok(state.commands.evals.getArgumentCompletions("st").some((item) => item.value === "status"));

  const root = setupProject();
  const { ctx } = fakeCtx(root);
  await state.commands.evals.handler("what should I check next?", ctx);
  assert.equal(state.messages.length, 1);
  assert.equal(state.messages[0].options.triggerTurn, true);
  assert.equal(state.messages[0].message.customType, "evals");
  assert.match(state.messages[0].message.content, /Load the `evals` skill/);
  assert.match(state.messages[0].message.content, /what should I check next\?/);
});

test("/evals status reports the project and handles missing scaffold with an error", async () => {
  const { api, state } = fakePi();
  evalsExtension(api);
  const root = setupProject();
  const { ctx, notes } = fakeCtx(root);
  await state.commands.evals.handler("status --json", ctx);
  const payload = JSON.parse(notes.at(-1).message);
  assert.equal(payload.project, "");
  assert.ok(Array.isArray(payload.checks));

  const empty = tempDir();
  const missing = fakeCtx(empty);
  await state.commands.evals.handler("status", missing.ctx);
  assert.equal(missing.notes.at(-1).type, "error");
  assert.match(missing.notes.at(-1).message, /Run \/evals-install first/);
  const tool = await runTool(state.tools.evals_status, {}, missing.ctx);
  assert.equal(tool.isError, true);
  assert.match(tool.content[0].text, /evals-install/);
});

test("/evals flag snapshots the live session as a redacted trace and records an entry", async () => {
  const { api, state } = fakePi();
  evalsExtension(api);
  const root = setupProject();
  const { ctx, notes } = fakeCtx(root);
  await state.commands.evals.handler("flag invented requirement sk-ant-abcdefghijklmnop1234", ctx);
  const traceId = "pi-live:session-1";
  const trace = getTrace(root, traceId);
  assert.equal(trace.source, "pi");
  assert.equal(trace.role, "live");
  assert.equal(trace.outcome.flagged, true);
  assert.equal(trace.outcome.stage, "flagged");
  assert.equal(trace.outcome.model, "nan/test");
  assert.equal(trace.messages[0].segment, "live");
  assert.doesNotMatch(trace.messages[0].content, /sk-ant/);
  assert.doesNotMatch(String(trace.outcome.note), /sk-ant/);
  assert.match(String(trace.outcome.note), /invented requirement/);
  assert.equal(state.entries.length, 1);
  assert.equal(state.entries[0].customType, "evals-flag");
  assert.equal(state.entries[0].data.trace_id, traceId);
  assert.match(notes.at(-1).message, /flagged pi-live:session-1/);
  assert.equal(
    listTraces(root).some((row) => row.id === traceId),
    true,
  );

  const emptyCtx = fakeCtx(root, {
    sessionManager: {
      getBranch: () => [],
      getSessionId: () => "s",
      getSessionFile: () => undefined,
      getHeader: () => null,
    },
  });
  await state.commands.evals.handler("flag", emptyCtx.ctx);
  assert.equal(emptyCtx.notes.at(-1).type, "error");
  assert.match(emptyCtx.notes.at(-1).message, /no messages yet/);
});

test("/evals run, report and tools run suites and render facts", async () => {
  const { api, state } = fakePi();
  evalsExtension(api);
  const root = setupProject({
    suites: {
      smoke: { checks: ["quality"], examples: [{ kind: "trace", id: "t1" }] },
      judged: { checks: ["judge1"], examples: [{ kind: "trace", id: "t1" }] },
    },
  });
  writeFileSync(join(root, "evals", "checks", "quality.ts"), `export default () => ({ verdict: "pass", evidence: "ok" });\n`);
  writeJson(join(root, "evals", "judges", "judge1.json"), {
    name: "judge1",
    check: "quality",
    prompt: "Judge it",
    prompt_sha256: "0".repeat(64),
    model: "nan/test",
    date: "2026-12-18",
    split_hash: "a".repeat(64),
    tpr: 0.9,
    tnr: 0.9,
    counts: {},
  });
  saveTrace(root, sampleTrace("t1"));
  const { ctx, notes } = fakeCtx(root);
  const previousForger = process.env.PI_EVALS_FORGER_CONTRACT;
  process.env.PI_EVALS_FORGER_CONTRACT = "";

  await state.commands.evals.handler("run --suite smoke --trials 2", ctx);
  assert.match(notes.at(-1).message, /smoke: pass-all 2\/2 \(100\.0%\)/);
  assert.ok(existsSync(join(root, "evals", "runs")));

  const report = await state.commands.evals.handler("report", ctx);
  void report;
  assert.match(notes.at(-1).message, /HTML report is off/);

  const listed = await runTool(state.tools.evals_trace_list, {}, ctx);
  assert.match(listed.content[0].text, /t1/);
  const status = await runTool(state.tools.evals_status, {}, ctx);
  assert.match(status.content[0].text, /quality/);
  const run = await runTool(state.tools.evals_run, { suite: "smoke" }, ctx);
  assert.match(run.content[0].text, /pass-all/);
  await state.commands.evals.handler("suggest --check quality", ctx);
  assert.match(notes.at(-1).message, /1 suggestions written \(not labels\)/);
  assert.equal(readSuggestions(root).length, 1);
  assert.equal(readLabels(root).length, 0);
  await state.commands.evals.handler("auto --suite smoke", ctx);
  assert.match(notes.at(-1).message, /pass-all/);
  assert.match(notes.at(-1).message, /suggestions: 1 \(not labels\)/);
  const reportTool = await runTool(state.tools.evals_report, {}, ctx);
  assert.equal(reportTool.isError, undefined);
  assert.match(reportTool.content[0].text, /HTML report is off/);
  const missing = await runTool(state.tools.evals_run, { suite: "judged" }, ctx);
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /no budget cap/);
  if (previousForger === undefined) delete process.env.PI_EVALS_FORGER_CONTRACT;
  else process.env.PI_EVALS_FORGER_CONTRACT = previousForger;
});

test("/evals annotate starts a local server, /evals stop closes it, and shutdown closes leftovers", async () => {
  const { api, state } = fakePi();
  evalsExtension(api);
  const root = setupProject();
  const { ctx, notes, statuses } = fakeCtx(root);
  await state.commands.evals.handler("annotate", ctx);
  const message = notes.at(-1).message;
  const url = /http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]+/.exec(message)?.[0];
  assert.ok(url, message);
  assert.equal(statuses.at(-1).key, "evals");
  assert.match(statuses.at(-1).text, /annotate http:\/\/127\.0\.0\.1:/);
  const unauthorized = await fetch(url.replace(/\?.*$/, ""));
  assert.equal(unauthorized.status, 401);

  await state.commands.evals.handler("annotate", ctx);
  assert.match(notes.at(-1).message, /already running/);
  await state.commands.evals.handler("stop", ctx);
  assert.match(notes.at(-1).message, /stopped/);
  assert.equal(statuses.at(-1).text, undefined);
  await assert.rejects(() => fetch(url), /fetch failed|ECONNREFUSED/);
  await state.commands.evals.handler("stop", ctx);
  assert.match(notes.at(-1).message, /no annotation server/);

  await state.commands.evals.handler("annotate", ctx);
  await state.events.session_shutdown[0]({}, ctx);
  await assert.rejects(() => fetch(url), /fetch failed|ECONNREFUSED/);
});

test("evals-install extension reports --check, installs, and sends the adaptation brief", async () => {
  const { api, state } = fakePi();
  evalsInstallExtension(api);
  assert.ok(state.commands["evals-install"]);
  const root = tempDir();
  const { ctx, notes } = fakeCtx(root);
  await state.commands["evals-install"].handler("--check", ctx);
  assert.match(notes.at(-1).message, /check only/);
  assert.equal(existsSync(join(root, "evals")), false);
  await state.commands["evals-install"].handler("", ctx);
  assert.ok(existsSync(join(root, "evals", "config.json")));
  assert.equal(readJson(join(root, "evals", "config.json")).version, 1);
  assert.equal(state.messages.length, 1);
  assert.equal(state.messages[0].options.triggerTurn, true);
  assert.match(state.messages[0].message.content, /evals-install/);
  assert.equal(
    readFileSync(join(root, "evals", "lib", "version.ts"), "utf8"),
    readFileSync(join(ROOT, "templates", "evals", "lib", "version.ts"), "utf8"),
  );
});
