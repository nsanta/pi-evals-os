// The local annotation server: 127.0.0.1 only, ephemeral port, per-session token,
// localhost Host header required, read access only to imported traces and writes
// only to the annotation files.

import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import {
  defaultSplit,
  labelId,
  readLabels,
  readManifest,
  readOpenNotes,
  readSuggestions,
  addOpenNote,
  upsertLabel,
} from "./annotations.ts";
import { listCheckNames } from "./checks.ts";
import { readConfig } from "./config.ts";
import { listJudgeNames } from "./judges.ts";
import { ANNOTATION_PAGE } from "./page.ts";
import { getTrace, listTraces, paths } from "./store.ts";
import type { EvalsConfig, LabelRecord, VerdictKind } from "./types.ts";
import { Refused } from "./types.ts";

export interface ServerOptions {
  root: string;
  annotator?: string;
  port?: number;
  token?: string;
  now?: () => string;
}

export interface AnnotationServer {
  url: string;
  port: number;
  token: string;
  server: Server;
  close: () => Promise<void>;
}

const MAX_BODY = 1024 * 1024;

function tokenMatches(expected: string, actual: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

function hostAllowed(host: string | undefined): boolean {
  if (!host) return false;
  const name = host.replace(/:\d+$/, "");
  return name === "127.0.0.1" || name === "localhost";
}

function send(res: ServerResponse, status: number, body: string | object, headers: Record<string, string> = {}): void {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const contentType = typeof body === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8";
  res.writeHead(status, { "content-type": contentType, "cache-control": "no-store", ...headers });
  res.end(text);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Refused("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("body must be an object");
        resolve(parsed as Record<string, unknown>);
      } catch (e: any) {
        reject(new Refused(`invalid JSON body: ${e.message}`));
      }
    });
    req.on("error", reject);
  });
}

function annotationChecks(root: string, config: EvalsConfig): string[] {
  const names = new Set<string>([...listCheckNames(root), ...listJudgeNames(root)]);
  for (const [name, suite] of Object.entries(config.suites)) {
    for (const check of suite.checks ?? []) names.add(check);
    if (!suite.checks?.length) names.add(name);
  }
  return [...names].sort();
}

export function startAnnotationServer(options: ServerOptions): Promise<AnnotationServer> {
  const root = options.root;
  const token = options.token ?? randomBytes(24).toString("hex");
  const annotator = options.annotator ?? "maintainer";
  const now = options.now ?? (() => new Date().toISOString());
  const config = readConfig(root);

  let closing: Promise<void> | null = null;
  let closeFn: () => Promise<void> = () => Promise.resolve();
  const server = createServer(async (req, res) => {
    try {
      if (!hostAllowed(req.headers.host)) {
        send(res, 403, { error: "forbidden host" });
        return;
      }
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
      const headerToken = typeof req.headers["x-evals-token"] === "string" ? req.headers["x-evals-token"] : "";
      const supplied = headerToken || url.searchParams.get("token") || "";
      if (!supplied || !tokenMatches(token, supplied)) {
        send(res, 401, { error: "unauthorized" });
        return;
      }
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        send(res, 200, ANNOTATION_PAGE, { "content-type": "text/html; charset=utf-8" });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/state") {
        const labels = readLabels(root);
        const manifest = readManifest(root);
        const open = readOpenNotes(root);
        const labelsByTrace = new Map<string, Record<string, LabelRecord>>();
        for (const label of labels) {
          const bucket = labelsByTrace.get(label.trace) ?? {};
          bucket[label.check] = label;
          labelsByTrace.set(label.trace, bucket);
        }
        const traces = listTraces(root).map((summary) => ({
          ...summary,
          labels: labelsByTrace.get(summary.id) ?? {},
          openNotes: open.filter((note) => note.trace === summary.id),
        }));
        send(res, 200, {
          traces,
          checks: annotationChecks(root, config),
          progress: {
            traces: traces.length,
            labels: manifest.length,
            annotated: traces.filter((trace) => Object.keys(trace.labels).length > 0).length,
          },
        });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/trace") {
        const id = url.searchParams.get("id");
        if (!id) {
          send(res, 400, { error: "id is required" });
          return;
        }
        let trace;
        try {
          trace = getTrace(root, id);
        } catch (e: any) {
          send(res, 404, { error: e.message });
          return;
        }
        const labels = readLabels(root).filter((label) => label.trace === id);
        const labelsByCheck: Record<string, LabelRecord> = {};
        for (const label of labels) labelsByCheck[label.check] = label;
        const openNotes = readOpenNotes(root).filter((note) => note.trace === id);
        const suggestions = readSuggestions(root).filter((row) => row.trace === id);
        send(res, 200, { ...trace, labels: labelsByCheck, openNotes, suggestions });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/open") {
        const body = await readJsonBody(req);
        const traceId = typeof body.trace === "string" ? body.trace : "";
        const note = typeof body.note === "string" ? body.note.trim() : "";
        if (!traceId || !note) {
          send(res, 400, { error: "trace and note are required" });
          return;
        }
        try {
          getTrace(root, traceId);
        } catch {
          send(res, 404, { error: `trace not found: ${traceId}` });
          return;
        }
        const record = { trace: traceId, note, annotator, at: now() };
        addOpenNote(root, record);
        send(res, 200, { ok: true, note: record });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/label") {
        const body = await readJsonBody(req);
        const traceId = typeof body.trace === "string" ? body.trace : "";
        const check = typeof body.check === "string" ? body.check.trim() : "";
        const verdict = body.verdict;
        if (!traceId || !check || (verdict !== "pass" && verdict !== "fail")) {
          send(res, 400, { error: "trace, check and verdict (pass|fail) are required" });
          return;
        }
        let trace;
        try {
          trace = getTrace(root, traceId);
        } catch {
          send(res, 404, { error: `trace not found: ${traceId}` });
          return;
        }
        const id = labelId(check, traceId);
        const requestedSplit = body.split;
        if (requestedSplit !== undefined && requestedSplit !== "train" && requestedSplit !== "dev" && requestedSplit !== "test") {
          send(res, 400, { error: "split must be train, dev or test" });
          return;
        }
        const label: LabelRecord = {
          id,
          trace: traceId,
          check,
          verdict: verdict as VerdictKind,
          split: requestedSplit ?? defaultSplit(id),
          annotator,
          at: now(),
          text_sha256: trace.text_sha256,
        };
        if (typeof body.note === "string" && body.note.trim()) label.note = body.note.trim();
        upsertLabel(root, label);
        send(res, 200, { ok: true, label });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/stop") {
        send(res, 200, { ok: true });
        void closeFn();
        return;
      }
      send(res, 404, { error: "not found" });
    } catch (e: any) {
      if (e instanceof Refused) send(res, 400, { error: e.message });
      else send(res, 500, { error: e?.message ?? "internal error" });
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("could not determine annotation server address"));
        return;
      }
      const close = (): Promise<void> => {
        if (!closing) {
          closing = new Promise<void>((done) => {
            if (!server.listening) done();
            else {
              server.close(() => done());
              server.closeAllConnections?.();
            }
          });
        }
        return closing;
      };
      closeFn = close;
      resolve({
        url: `http://127.0.0.1:${address.port}/?token=${token}`,
        port: address.port,
        token,
        server,
        close,
      });
    });
  });
}

export function annotationPaths(root: string) {
  return paths(root);
}
