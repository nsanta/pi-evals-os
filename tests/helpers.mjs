// Shared test fixtures: a temp project with the evals scaffold, synthetic manifests
// and pi session files. Tests run offline; no model is ever called.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { sha256 } from "../templates/evals/lib/store.ts";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { installEvals } from "../templates/evals/lib/install.ts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export function tempDir(prefix = "evals-test-") {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function setupProject(configPatch = {}) {
  const root = tempDir();
  installEvals({ root, packageRoot: ROOT });
  const configPath = join(root, "evals", "config.json");
  const config = readJson(configPath);
  const merged = {
    ...config,
    ...configPatch,
    sources: { ...config.sources, ...(configPatch.sources ?? {}) },
    budget: { ...config.budget, ...(configPatch.budget ?? {}) },
    models: { ...config.models, ...(configPatch.models ?? {}) },
    suites: { ...config.suites, ...(configPatch.suites ?? {}) },
    annotations: { ...config.annotations, ...(configPatch.annotations ?? {}) },
  };
  writeJson(configPath, merged);
  return root;
}

export function sampleTrace(id = "trace-1", overrides = {}) {
  return {
    id,
    source: "jsonl",
    imported_at: "2026-12-18T00:00:00.000Z",
    messages: [
      { role: "user", content: "Fix the bug" },
      { role: "assistant", content: "Done" },
    ],
    files: {},
    outcome: { stage: "merged" },
    ...overrides,
  };
}

export function makeManifest({ check = "quality", total = 100, train = 15, dev = 42, test = 43, devPass = 21, testPass = 21 } = {}) {
  const rows = [];
  const add = (split, passCount, count) => {
    for (let i = 0; i < count; i += 1) {
      const verdict = i < passCount ? "pass" : "fail";
      const id = `${check}:example-${split}-${i}`;
      rows.push({
        id,
        check,
        verdict,
        split,
        annotator: "maintainer",
        at: "2026-12-18T12:00:00.000Z",
        text_sha256: sha256(id),
      });
    }
  };
  add("train", Math.ceil(train / 2), train);
  add("dev", devPass, dev);
  add("test", testPass, test);
  if (rows.length !== total) throw new Error(`manifest expects total ${total} but generated ${rows.length}`);
  return rows;
}

export function makePredictions(rows, { testPass = 21, testFail = 22, tp = 20, tn = 20 } = {}) {
  const predictions = {};
  let failsSeen = 0;
  let passesSeen = 0;
  for (const row of rows) {
    if (row.split !== "test") continue;
    if (row.verdict === "fail") {
      predictions[row.id] = failsSeen < tp ? "fail" : "pass";
      failsSeen += 1;
    } else {
      predictions[row.id] = passesSeen < tn ? "pass" : "fail";
      passesSeen += 1;
    }
  }
  if (failsSeen !== testFail || passesSeen !== testPass) {
    throw new Error(`predictions fixture mismatch: ${failsSeen} fail labels, ${passesSeen} pass labels`);
  }
  return predictions;
}

// Synchronous helper with a precomputed encoded project folder to keep fixtures simple.
export function writePiSessionAt(
  root,
  {
    projectDirName = "--home-test-proj--",
    session = "2026-12-18T00-00-00-000Z_1",
    child = "child-1",
    run = "run-0",
    entries,
    trailingNewline = true,
  },
) {
  const file = join(root, projectDirName, session, child, run, "session.jsonl");
  mkdirSync(dirname(file), { recursive: true });
  const body = entries.map((entry) => JSON.stringify(entry)).join("\n") + (trailingNewline ? "\n" : "");
  writeFileSync(file, body, "utf8");
  return file;
}
