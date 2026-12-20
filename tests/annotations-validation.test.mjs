import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  addOpenNote,
  defaultSplit,
  manifestSplitHash,
  projectManifest,
  readLabels,
  readManifest,
  readOpenNotes,
  readSuggestions,
  upsertLabel,
  upsertSuggestions,
} from "../templates/evals/lib/annotations.ts";
import { buildJudgeRecord, checkJudgeRecord, confusionOnTest, labelSeries, validateManifest } from "../templates/evals/lib/validation.ts";
import { Refused } from "../templates/evals/lib/types.ts";
import { makeManifest, makePredictions, setupProject } from "./helpers.mjs";

test("annotation stores write labels and only projected fields to the committed manifest", () => {
  const root = setupProject();
  addOpenNote(root, { trace: "t1", note: "unhappy", annotator: "maintainer", at: "2026-12-18T00:00:00Z" });
  assert.equal(readOpenNotes(root).length, 1);
  const label = {
    id: "quality:t1",
    trace: "t1",
    check: "quality",
    verdict: "fail",
    split: "dev",
    annotator: "maintainer",
    at: "2026-12-18T01:00:00Z",
    text_sha256: "a".repeat(64),
    note: "invented requirement",
  };
  upsertLabel(root, label);
  upsertLabel(root, { ...label, verdict: "pass" });
  const labels = readLabels(root);
  assert.equal(labels.length, 1);
  assert.equal(labels[0].verdict, "pass");
  assert.equal(labels[0].note, "invented requirement");
  const manifest = readManifest(root);
  assert.equal(manifest.length, 1);
  assert.deepEqual(Object.keys(manifest[0]).sort(), ["annotator", "at", "check", "id", "split", "text_sha256", "verdict"]);
  assert.equal(manifest[0].verdict, "pass");
  assert.doesNotMatch(readFileSync(join(root, "evals", "annotations", "manifest.jsonl"), "utf8"), /invented requirement/);
  assert.deepEqual(projectManifest(label), {
    id: label.id,
    check: label.check,
    verdict: label.verdict,
    split: label.split,
    annotator: label.annotator,
    at: label.at,
    text_sha256: label.text_sha256,
  });
});

test("suggestions are stored locally without becoming labels or manifest rows", () => {
  const root = setupProject();
  const suggestion = {
    id: "quality:t1",
    trace: "t1",
    check: "quality",
    verdict: "fail",
    evidence: "invented requirement",
    source: "check:quality",
    at: "2026-12-18T00:00:00Z",
  };
  upsertSuggestions(root, [suggestion]);
  upsertSuggestions(root, [{ ...suggestion, verdict: "pass" }]);
  const rows = readSuggestions(root);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].verdict, "pass");
  assert.equal(rows[0].source, "check:quality");
  assert.equal(readLabels(root).length, 0);
  assert.equal(readManifest(root).length, 0);
});

test("defaultSplit lands in the allowed 10–20 / 40–45 / 40–45 bands over a sample", () => {
  const counts = { train: 0, dev: 0, test: 0 };
  for (let i = 0; i < 1000; i += 1) counts[defaultSplit(`id-${i}`)] += 1;
  assert.ok(counts.train / 1000 >= 0.1 && counts.train / 1000 <= 0.2, JSON.stringify(counts));
  assert.ok(counts.dev / 1000 >= 0.4 && counts.dev / 1000 <= 0.45, JSON.stringify(counts));
  assert.ok(counts.test / 1000 >= 0.4 && counts.test / 1000 <= 0.45, JSON.stringify(counts));
});

test("validateManifest enforces the label count, per-class and split-ratio rules", () => {
  const rows = makeManifest();
  const ok = validateManifest(rows, "quality");
  assert.equal(ok.ok, true, ok.issues.join("; "));
  assert.deepEqual(
    {
      total: ok.counts.total,
      train: ok.counts.train,
      dev: ok.counts.dev,
      test: ok.counts.test,
      dev_pass: ok.counts.dev_pass,
      dev_fail: ok.counts.dev_fail,
      test_pass: ok.counts.test_pass,
      test_fail: ok.counts.test_fail,
    },
    { total: 100, train: 15, dev: 42, test: 43, dev_pass: 21, dev_fail: 21, test_pass: 21, test_fail: 22 },
  );
  assert.equal(labelSeries(rows, "quality").ready_for_judge, true);

  const few = validateManifest(rows.slice(0, 99), "quality");
  assert.equal(few.ok, false);
  assert.ok(few.issues.some((issue) => issue.includes("need at least 100")));

  let flipped = 0;
  const classShort = rows.map((row) => {
    if (row.split === "dev" && row.verdict === "pass" && flipped < 10) {
      flipped += 1;
      return { ...row, verdict: "fail" };
    }
    return row;
  });
  const short = validateManifest(classShort, "quality");
  assert.equal(short.ok, false);
  assert.ok(short.issues.some((issue) => issue.includes("dev has") && issue.includes("Pass")));

  const badSplit = validateManifest(makeManifest({ train: 40, dev: 30, test: 30 }), "quality");
  assert.equal(badSplit.ok, false);
  assert.ok(badSplit.issues.some((issue) => issue.includes("train split")));
  assert.ok(badSplit.issues.some((issue) => issue.includes("test split")));

  const dup = validateManifest([...rows, rows[0]], "quality");
  assert.ok(dup.issues.some((issue) => issue.includes("duplicate")));
});

test("confusionOnTest computes TPR/TNR with Fail as the positive class and requires predictions", () => {
  const rows = makeManifest();
  const predictions = makePredictions(rows, { tp: 20, tn: 20 });
  const { confusion, issues } = confusionOnTest(rows, predictions);
  assert.deepEqual(issues, []);
  assert.deepEqual({ tp: confusion.tp, tn: confusion.tn, fp: confusion.fp, fn: confusion.fn }, { tp: 20, tn: 20, fp: 1, fn: 2 });
  assert.ok(Math.abs(confusion.tpr - 20 / 22) < 1e-9);
  assert.ok(Math.abs(confusion.tnr - 20 / 21) < 1e-9);
  const missing = confusionOnTest(rows, {});
  assert.equal(missing.issues.length, 43);
});

test("buildJudgeRecord pins model, prompt hash, split hash and TPR/TNR; checkJudgeRecord reproduces it", () => {
  const rows = makeManifest();
  const predictions = makePredictions(rows);
  const record = buildJudgeRecord(
    { judge: "quality-judge", check: "quality", prompt: "Does this pass?", model: "nan/test-model", date: "2026-12-18" },
    rows,
    predictions,
    { annotations: { min_labels: 100, min_per_class: 15, stale_days: 90 } },
  );
  assert.equal(record.name, "quality-judge");
  assert.equal(record.check, "quality");
  assert.equal(record.prompt_sha256.length, 64);
  assert.equal(record.split_hash, manifestSplitHash(rows));
  assert.equal(record.counts.tp, 20);
  assert.equal(record.counts.fn, 2);
  assert.equal(record.counts.tn, 20);
  assert.equal(record.counts.fp, 1);
  assert.equal(record.revalidate_by, "2027-03-18");
  const checked = checkJudgeRecord(record, rows);
  assert.equal(checked.ok, true, checked.issues.join("; "));
  assert.equal(checked.recomputed.split_hash, record.split_hash);

  const tampered = { ...record, split_hash: "0".repeat(64) };
  assert.equal(checkJudgeRecord(tampered, rows).ok, false);
  const badTpr = { ...record, tpr: 0.1 };
  assert.ok(checkJudgeRecord(badTpr, rows).issues.some((issue) => issue.includes("TPR")));

  assert.throws(() => buildJudgeRecord({ ...record, judge: "x" }, rows.slice(0, 50), predictions), Refused);
  assert.throws(
    () => buildJudgeRecord({ judge: "x", check: "quality", prompt: "p", model: "m", date: "2026-12-18" }, rows, {}),
    /missing prediction/,
  );
  assert.throws(
    () =>
      buildJudgeRecord({ judge: "x", check: "quality", prompt: "p", model: "m", date: "2026-12-18", threshold: 0.999 }, rows, predictions),
    /below its agreed threshold/,
  );
});
