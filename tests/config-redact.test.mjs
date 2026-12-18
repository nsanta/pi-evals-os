import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { test } from "node:test";
import { readConfig, requireBudget, validateConfig } from "../templates/evals/lib/config.ts";
import { redactText, redactTraceFields } from "../templates/evals/lib/redact.ts";
import { getTrace, saveTrace, textSha256 } from "../templates/evals/lib/store.ts";
import { Refused } from "../templates/evals/lib/types.ts";
import { sampleTrace, setupProject, writeJson } from "./helpers.mjs";

test("validateConfig fills defaults and requires a positive budget cap", () => {
  const config = validateConfig({
    version: 1,
    project: "demo",
    sources: {},
    models: {},
    budget: {},
    trials: 1,
    suites: {},
  });
  assert.equal(config.annotations.min_labels, 100);
  assert.equal(config.annotations.min_per_class, 15);
  assert.equal(config.budget.max_usd, null);
  assert.throws(() => requireBudget(config, "run with judges"), Refused);
  const capped = validateConfig({ ...config, budget: { max_usd: 2 } });
  assert.deepEqual(requireBudget(capped, "run with judges"), { max_usd: 2, max_tokens: null });
  assert.throws(() => validateConfig({ ...config, budget: { max_usd: 0 } }), /positive number/);
  assert.throws(() => validateConfig({ ...config, version: 2 }), /version must be 1/);
  assert.throws(() => validateConfig({ ...config, trials: 0 }), /trials must be a positive integer/);
});

test("readConfig reads the scaffold and rejects broken JSON", () => {
  const root = setupProject();
  assert.equal(readConfig(root).version, 1);
  writeJson(`${root}/evals/config.json`, { version: 1, project: "x", trials: 1, budget: {}, sources: {}, models: {}, suites: {} });
  assert.equal(readConfig(root).project, "x");
  writeJson(`${root}/evals/config.json`, { version: 9 });
  assert.throws(() => readConfig(root), /version must be 1/);
});

test("redactText catches planted secrets, tokens and home paths", () => {
  const planted = [
    "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345",
    "github_pat_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
    "sk-ant-abcdefghijklmnop1234",
    "sk-proj-abcdefghijklmnop1234",
    "AKIA1234567890ABCDEF",
    "xoxb-1234567890-abcdefghij",
    "Bearer abcdefghijklmnopqrstuvwxyz",
    "API_TOKEN=supersecretvalue",
    "-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----",
    "/home/alice/projects/secret",
  ].join("\n");
  const result = redactText(planted);
  assert.match(result.text, /\[REDACTED GITHUB TOKEN\]/);
  assert.match(result.text, /\[REDACTED API KEY\]/);
  assert.match(result.text, /\[REDACTED AWS KEY\]/);
  assert.match(result.text, /\[REDACTED SLACK TOKEN\]/);
  assert.match(result.text, /Bearer \[REDACTED\]/);
  assert.match(result.text, /API_TOKEN=\[REDACTED\]/);
  assert.match(result.text, /\[REDACTED PRIVATE KEY\]/);
  assert.match(result.text, /~\/projects\/secret/);
  assert.doesNotMatch(result.text, /ghp_ABC|sk-ant|AKIA1234|supersecretvalue|MIIEow|\/home\/alice/);
  assert.ok(Object.keys(result.hits).length >= 7);
});

test("saveTrace redacts on import, hashes redacted text and writes mode 0600", () => {
  const root = setupProject();
  const trace = saveTrace(
    root,
    sampleTrace("secret-trace", { messages: [{ role: "user", content: "token sk-ant-abcdefghijklmnop1234" }] }),
  );
  assert.doesNotMatch(trace.messages[0].content, /sk-ant/);
  assert.equal(trace.text_sha256, textSha256(trace));
  const stored = getTrace(root, "secret-trace");
  assert.equal(stored.text_sha256, trace.text_sha256);
  assert.ok((statSync(`${root}/evals/traces`).mode & 0o777) === 0o700 || (statSync(`${root}/evals/traces`).mode & 0o077) === 0);
});

test("redactTraceFields redacts files and outcome strings", () => {
  const { trace, hits } = redactTraceFields({
    ...sampleTrace("t"),
    files: { "a.txt": "GITHUB_TOKEN=abc123secret" },
    outcome: { note: "Bearer abcdefghijklmnopqrstuvwxyz" },
  });
  assert.match(trace.files["a.txt"], /GITHUB_TOKEN=\[REDACTED\]/);
  assert.equal(trace.outcome.note, "Bearer [REDACTED]");
  assert.ok(hits["env-secret"] >= 1);
});

test("trace storage round-trips and lists summaries", async () => {
  const root = setupProject();
  const { listTraces } = await import("../templates/evals/lib/store.ts");
  saveTrace(root, sampleTrace("a", { role: "builder" }));
  saveTrace(root, sampleTrace("b", { messages: [{ role: "user", content: "x" }] }));
  const list = listTraces(root);
  assert.equal(list.length, 2);
  assert.equal(list.find((row) => row.id === "a").role, "builder");
});
