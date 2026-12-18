import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { commandModelExecutor } from "../templates/evals/lib/executor.ts";
import { promptSha256 } from "../templates/evals/lib/judges.ts";
import {
  checkContextConsistency,
  createJudgeCheck,
  judgeInput,
  loadJudge,
  parseJudgeResponse,
  predictionCheck,
} from "../templates/evals/lib/judges.ts";
import { Refused } from "../templates/evals/lib/types.ts";
import { setupProject, tempDir } from "./helpers.mjs";

test("parseJudgeResponse is strictly binary; ambiguous text is a Fail with evidence", () => {
  assert.deepEqual(parseJudgeResponse("PASS"), { verdict: "pass", evidence: "PASS" });
  assert.equal(parseJudgeResponse("The answer is fail.").verdict, "fail");
  assert.equal(parseJudgeResponse("maybe").verdict, "fail");
  assert.match(parseJudgeResponse("maybe").evidence, /unparseable/);
  const both = parseJudgeResponse("pass or fail");
  assert.equal(both.verdict, "fail");
  assert.match(both.evidence, /unparseable/);
});

test("judgeInput uses only the configured slice and truncates at max_chars", () => {
  const record = {
    name: "j",
    check: "c",
    prompt: "p",
    prompt_sha256: "x",
    model: "m",
    date: "2026-12-18",
    split_hash: "h",
    tpr: 1,
    tnr: 1,
    counts: {},
    slice: { roles: ["user"], max_chars: 20 },
  };
  const trace = {
    kind: "trace",
    id: "t",
    messages: [
      { role: "system", content: "hidden" },
      { role: "user", content: "012345678901234567890123456789" },
    ],
    files: {},
    outcome: {},
  };
  const input = judgeInput(record, trace);
  assert.doesNotMatch(input, /hidden/);
  assert.match(input, /truncated \d+ chars/);
  const job = { kind: "job", id: "j1", dir: "/x", job: {}, files: { "a.md": "A", "b.md": "B" } };
  assert.equal(judgeInput({ ...record, slice: { files: ["b.md"] } }, job), "--- b.md ---\nB");
});

test("createJudgeCheck sends model/prompt/input to the executor and parses the reply", async () => {
  const calls = [];
  const record = {
    name: "j",
    check: "c",
    prompt: "Judge it",
    prompt_sha256: promptSha256("Judge it"),
    model: "nan/m",
    date: "2026-12-18",
    split_hash: "h",
    tpr: 0.9,
    tnr: 0.9,
    counts: {},
  };
  const check = createJudgeCheck(record, async (req) => {
    calls.push(req);
    return { text: "fail", cost_usd: 0.01, tokens: 100 };
  });
  const example = { kind: "trace", id: "t1", messages: [{ role: "user", content: "hi" }], files: {}, outcome: {} };
  const verdict = await check(example, {});
  assert.equal(verdict.verdict, "fail");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { model: "nan/m", prompt: "Judge it", input: "[user] hi" });

  const predicted = predictionCheck("c", { "c:t1": "pass" });
  assert.equal(predicted(example, {}).verdict, "pass");
  assert.match(predictionCheck("c", {})(example, {}).evidence, /missing prediction/);
});

test("commandModelExecutor sends one JSON request and parses one JSON response", async () => {
  assert.equal(commandModelExecutor(""), undefined);
  const root = tempDir();
  const script = join(root, "judge.mjs");
  writeFileSync(
    script,
    "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const req=JSON.parse(s);console.log(JSON.stringify({text:`pass ${req.model} ${req.input}`,cost_usd:0.01,tokens:7}));});",
  );
  const complete = commandModelExecutor(`${process.execPath} ${script}`);
  const response = await complete({ model: "nan/m", prompt: "p", input: "hi" });
  assert.deepEqual(response, { text: "pass nan/m hi", cost_usd: 0.01, tokens: 7 });
  const failing = commandModelExecutor("exit 2");
  await assert.rejects(() => failing({ model: "m", prompt: "p", input: "i" }), /EVALS_JUDGE_COMMAND failed \(2\)/);
  const broken = commandModelExecutor("echo not-json");
  await assert.rejects(() => broken({ model: "m", prompt: "p", input: "i" }), /invalid JSON/);
});

test("loadJudge validates required fields and checkContextConsistency flags drift and staleness", () => {
  const root = setupProject();
  const dir = join(root, "evals", "judges");
  mkdirSync(dir, { recursive: true });
  const good = {
    name: "quality",
    check: "quality",
    prompt: "Is it good?",
    prompt_sha256: promptSha256("Is it good?"),
    model: "nan/m",
    date: "2026-01-01",
    split_hash: "a".repeat(64),
    tpr: 0.9,
    tnr: 0.9,
    counts: {},
    revalidate_by: "2026-04-01",
  };
  writeFileSync(join(dir, "quality.json"), JSON.stringify(good));
  const loaded = loadJudge(root, "quality");
  assert.equal(loaded.model, "nan/m");
  assert.deepEqual(checkContextConsistency(loaded, "2026-02-01"), []);
  assert.match(checkContextConsistency(loaded, "2026-05-01").join(";"), /stale/);
  assert.match(checkContextConsistency({ ...loaded, prompt: "changed" }, "2026-02-01").join(";"), /prompt_sha256/);
  assert.equal(loadJudge(root, "missing"), null);

  const badRoot = tempDir();
  mkdirSync(join(badRoot, "evals", "judges"), { recursive: true });
  writeFileSync(join(badRoot, "evals", "judges", "bad.json"), JSON.stringify({ name: "bad" }));
  assert.throws(() => loadJudge(badRoot, "bad"), Refused);
});
