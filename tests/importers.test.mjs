import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  importFactoryJsonl,
  importGenericJsonl,
  importPiDirectory,
  parseFactoryRecord,
  parsePiSessionText,
  piProjectDirName,
} from "../templates/evals/lib/importers.ts";
import { tempDir, writePiSessionAt } from "./helpers.mjs";

const mergedRecord = {
  id: "job-001:builder",
  job_id: "job-001",
  role: "builder",
  run_id: "run-0",
  source_path: "factory/jobs/job-001",
  messages: [{ role: "user", content: "build it" }],
  files: { "build.md": "changed src/a.ts" },
  outcome: { stage: "merged", ended: "2026-12-18T10:00:00Z" },
};

test("factory export skips in-flight jobs and imports finished ones", () => {
  const inFlight = { ...mergedRecord, id: "job-028:builder", outcome: { stage: "spec" } };
  const noEnd = { ...mergedRecord, id: "job-029:builder", outcome: { stage: "merged", ended: false } };
  const missingEnded = { ...mergedRecord, id: "job-030:builder", outcome: { stage: "merged" } };
  const { imported, skipped } = importFactoryJsonl(
    [JSON.stringify(mergedRecord), JSON.stringify(inFlight), JSON.stringify(noEnd), JSON.stringify(missingEnded)].join("\n"),
  );
  assert.deepEqual(
    imported.map((row) => row.id),
    ["job-001:builder"],
  );
  assert.equal(skipped.length, 3);
  assert.match(skipped[0].reason, /stage spec/);
  assert.match(skipped[1].reason, /no ended/);
  assert.match(skipped[2].reason, /no ended/);
  assert.equal(imported[0].source, "factory");
});

test("factory export fails loud on invalid JSON or missing outcome", () => {
  assert.throws(() => importFactoryJsonl("{not json"), /invalid JSON/);
  assert.throws(() => parseFactoryRecord({ id: "x", messages: [] }), /outcome must be an object/);
  assert.throws(
    () =>
      parseFactoryRecord({
        id: "x",
        messages: [{ role: "user", content: 4 }],
        outcome: { stage: "merged", ended: "2026-12-18T00:00:00Z" },
      }),
    /content must be a string/,
  );
  assert.throws(() => parseFactoryRecord({ id: "", messages: [], outcome: { stage: "merged" } }), /non-empty string/);
});

test("generic jsonl import normalizes optional fields", () => {
  const rows = importGenericJsonl(JSON.stringify({ id: "x", messages: [{ role: "tool", content: "ok" }] }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, "jsonl");
  assert.deepEqual(rows[0].files, {});
  assert.deepEqual(rows[0].outcome, {});
  assert.throws(() => importGenericJsonl(JSON.stringify({ id: "x", messages: "nope" })), /messages must be an array/);
});

test("pi session parser handles string and block content and fails loud on unknown layout", () => {
  const entries = [
    { type: "session", version: 3, id: "s1", timestamp: "2026-12-18T00:00:00Z", cwd: "/home/test/proj" },
    { type: "model_change", id: "m1", provider: "nan", modelId: "x" },
    {
      type: "message",
      id: "e1",
      timestamp: "2026-12-18T00:00:01Z",
      message: {
        role: "user",
        content: [
          { type: "text", text: "hello" },
          { type: "toolCall", name: "read", arguments: { path: "a.ts" } },
        ],
      },
    },
    { type: "message", id: "e2", message: { role: "assistant", content: "done" } },
  ];
  const parsed = parsePiSessionText(entries.map((e) => JSON.stringify(e)).join("\n"), "run-0");
  assert.equal(parsed.header.version, 3);
  assert.equal(parsed.messages.length, 2);
  assert.match(parsed.messages[0].content, /hello/);
  assert.match(parsed.messages[0].content, /\[tool read\]/);
  assert.deepEqual(parsed.messages[0].toolCalls, ["read"]);
  assert.equal(parsed.messages[0].segment, "run-0");

  assert.throws(() => parsePiSessionText(JSON.stringify({ type: "not-session" })), /unrecognized layout/);
  assert.throws(() => parsePiSessionText(JSON.stringify({ type: "session", version: 99 })), /unsupported layout version/);
  assert.throws(() => parsePiSessionText(""), /empty file/);
  assert.throws(
    () =>
      parsePiSessionText([JSON.stringify({ type: "session", version: 3 }), JSON.stringify({ type: "message", message: {} })].join("\n")),
    /unrecognized message layout/,
  );
});

test("pi import merges resumed run-N segments into one trace, skips in-flight and empty sessions", () => {
  const root = tempDir();
  const project = "/home/test/proj";
  const projectDirName = piProjectDirName(project);
  assert.equal(projectDirName, "--home-test-proj--");
  const header = (id) => ({ type: "session", version: 3, id, timestamp: "2026-12-18T00:00:00Z", cwd: project });
  const msg = (role, content) => ({ type: "message", message: { role, content } });
  writePiSessionAt(root, {
    projectDirName,
    session: "sess-a",
    child: "child-1",
    run: "run-0",
    entries: [header("a0"), msg("user", "first")],
  });
  writePiSessionAt(root, {
    projectDirName,
    session: "sess-a",
    child: "child-1",
    run: "run-1",
    entries: [header("a1"), msg("assistant", "resumed")],
  });
  writePiSessionAt(root, {
    projectDirName,
    session: "sess-a",
    child: "child-2",
    run: "run-0",
    entries: [header("b0"), msg("user", "in flight")],
    trailingNewline: false,
  });
  writePiSessionAt(root, {
    projectDirName,
    session: "sess-a",
    child: "child-3",
    run: "run-0",
    entries: [header("c0")],
  });
  const { imported, skipped } = importPiDirectory({ sessionsDir: root, project });
  assert.equal(imported.length, 1);
  assert.equal(imported[0].id, "pi:sess-a/child-1");
  assert.deepEqual(imported[0].segments, ["run-0", "run-1"]);
  assert.deepEqual(
    imported[0].messages.map((m) => `${m.segment}:${m.role}:${m.content}`),
    ["run-0:user:first", "run-1:assistant:resumed"],
  );
  assert.equal(skipped.length, 2);
  assert.match(skipped.find((s) => s.id.endsWith("child-2")).reason, /in flight/);
  assert.match(skipped.find((s) => s.id.endsWith("child-3")).reason, /no messages/);
  assert.throws(() => importPiDirectory({ sessionsDir: root, project: "/home/test/other" }), /project folder not found/);
});

test("pi import with no matching files returns nothing (but missing project folder throws)", () => {
  const root = tempDir();
  mkdirSync(join(root, "--home-test-proj--"), { recursive: true });
  const { imported, skipped } = importPiDirectory({ sessionsDir: root, project: "/home/test/proj" });
  assert.deepEqual(imported, []);
  assert.deepEqual(skipped, []);
});
