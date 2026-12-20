import assert from "node:assert/strict";
import { request } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readLabels, readManifest, readOpenNotes, upsertSuggestions } from "../templates/evals/lib/annotations.ts";
import { startAnnotationServer } from "../templates/evals/lib/server.ts";
import { saveTrace } from "../templates/evals/lib/store.ts";
import { sampleTrace, setupProject } from "./helpers.mjs";

function rawGet(port, path, headers) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET", headers }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("annotation server serves the page only with the token and localhost Host, and round-trips labels", async () => {
  const root = setupProject({
    suites: { quality: { checks: ["quality"], examples: [] } },
  });
  const trace = saveTrace(root, sampleTrace("trace-1", { messages: [{ role: "user", content: "Please do the thing" }] }));
  upsertSuggestions(root, [
    {
      id: "quality:trace-1",
      trace: "trace-1",
      check: "quality",
      verdict: "fail",
      evidence: "suggested by a code check",
      source: "check:quality",
      at: "2026-12-18T11:00:00Z",
    },
  ]);
  const server = await startAnnotationServer({
    root,
    annotator: "tester",
    token: "test-token",
    port: 0,
    now: () => "2026-12-18T12:00:00.000Z",
  });
  try {
    assert.equal(server.url.startsWith("http://127.0.0.1:"), true);
    assert.match(server.url, /token=test-token/);

    const unauthorized = await fetch(`http://127.0.0.1:${server.port}/`);
    assert.equal(unauthorized.status, 401);

    const badHost = await rawGet(server.port, `/?token=test-token`, { Host: "evil.example" });
    assert.equal(badHost.status, 403);

    const page = await fetch(`http://127.0.0.1:${server.port}/?token=test-token`);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /evals — annotate/);
    assert.match(html, /keydown/);
    assert.match(html, /Sugerencias \(no son etiquetas\)/);

    const headers = { "x-evals-token": "test-token", "content-type": "application/json" };
    const state = await (await fetch(`http://127.0.0.1:${server.port}/api/state`, { headers })).json();
    assert.equal(state.traces.length, 1);
    assert.equal(state.traces[0].id, "trace-1");
    assert.ok(state.checks.includes("quality"));

    const detail = await (await fetch(`http://127.0.0.1:${server.port}/api/trace?id=trace-1`, { headers })).json();
    assert.equal(detail.messages[0].content, "Please do the thing");
    assert.equal(detail.text_sha256, trace.text_sha256);
    assert.equal(detail.suggestions.length, 1);
    assert.equal(detail.suggestions[0].source, "check:quality");

    const openRes = await fetch(`http://127.0.0.1:${server.port}/api/open`, {
      method: "POST",
      headers,
      body: JSON.stringify({ trace: "trace-1", note: "what would make a user unhappy?" }),
    });
    assert.equal(openRes.status, 200);
    const openNotes = readOpenNotes(root);
    assert.equal(openNotes.length, 1);
    assert.equal(openNotes[0].annotator, "tester");
    assert.equal(openNotes[0].at, "2026-12-18T12:00:00.000Z");

    const labelRes = await fetch(`http://127.0.0.1:${server.port}/api/label`, {
      method: "POST",
      headers,
      body: JSON.stringify({ trace: "trace-1", check: "quality", verdict: "fail", split: "dev", note: "invented requirement" }),
    });
    assert.equal(labelRes.status, 200);
    const labels = readLabels(root);
    assert.equal(labels.length, 1);
    assert.equal(labels[0].verdict, "fail");
    assert.equal(labels[0].split, "dev");
    assert.equal(labels[0].text_sha256, trace.text_sha256);
    const manifest = readManifest(root);
    assert.equal(manifest.length, 1);
    assert.equal(manifest[0].text_sha256, trace.text_sha256);
    assert.equal("note" in manifest[0], false);
    assert.doesNotMatch(readFileSync(join(root, "evals", "annotations", "manifest.jsonl"), "utf8"), /invented requirement/);

    const invalid = await fetch(`http://127.0.0.1:${server.port}/api/label`, {
      method: "POST",
      headers,
      body: JSON.stringify({ trace: "trace-1", check: "quality", verdict: "maybe" }),
    });
    assert.equal(invalid.status, 400);

    const missingTrace = await fetch(`http://127.0.0.1:${server.port}/api/trace?id=no-such`, { headers });
    assert.equal(missingTrace.status, 404);

    const stop = await fetch(`http://127.0.0.1:${server.port}/api/stop`, { method: "POST", headers });
    assert.equal(stop.status, 200);
  } finally {
    await server.close();
  }
});

test("annotation server rejects non-localhost host and oversized bodies", async () => {
  const root = setupProject();
  saveTrace(root, sampleTrace("t1"));
  const server = await startAnnotationServer({ root, token: "tok" });
  try {
    const badHost = await rawGet(server.port, "/api/state?token=tok", { Host: "192.168.1.5:1234" });
    assert.equal(badHost.status, 403);
    const ok = await rawGet(server.port, "/api/state?token=tok", { Host: `localhost:${server.port}` });
    assert.equal(ok.status, 200);
  } finally {
    await server.close();
  }
});
