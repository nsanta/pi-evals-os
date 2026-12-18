// Trace importers. `factory` consumes the normalized JSONL written by `job trace
// export`; `pi` reads session files through one fixture-pinned parser that fails loud
// on an unrecognized layout and merges a resumed child's run-N segments into one
// trace; `jsonl` is an explicit escape hatch.

import { existsSync, globSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import type { Message, MessageRole, Outcome, TraceSource } from "./types.ts";
import { Refused } from "./types.ts";

export interface SkippedTrace {
  id: string;
  reason: string;
}

export interface NormalizedInput {
  id: string;
  source: TraceSource;
  imported_at: string;
  source_path?: string;
  project?: string;
  job_id?: string;
  role?: string;
  run_id?: string;
  session_path?: string;
  messages: Message[];
  files: Record<string, string>;
  outcome: Outcome;
  segments?: string[];
}

const FINAL_STAGES = new Set(["merged", "rejected", "needs-human", "needs-info"]);

function normalizeRole(value: unknown): MessageRole {
  if (value === "system" || value === "user" || value === "assistant" || value === "tool") return value;
  return "other";
}

function requireString(value: unknown, what: string): string {
  if (typeof value !== "string" || !value) throw new Refused(`${what}: expected a non-empty string`);
  return value;
}

function normalizeMessages(value: unknown, what: string, segment?: string): Message[] {
  if (!Array.isArray(value)) throw new Refused(`${what}: messages must be an array`);
  return value.map((item, index) => {
    if (item === null || typeof item !== "object") throw new Refused(`${what}: messages[${index}] must be an object`);
    const raw = item as Record<string, any>;
    if (typeof raw.content !== "string") throw new Refused(`${what}: messages[${index}].content must be a string`);
    const message: Message = { role: normalizeRole(raw.role), content: raw.content };
    if (typeof raw.at === "string") message.at = raw.at;
    if (typeof raw.name === "string") message.name = raw.name;
    if (Array.isArray(raw.toolCalls)) message.toolCalls = raw.toolCalls.map(String);
    if (segment !== undefined) message.segment = segment;
    return message;
  });
}

function normalizeFiles(value: unknown, what: string): Record<string, string> {
  if (value === undefined) return {};
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Refused(`${what}: files must be an object`);
  const out: Record<string, string> = {};
  for (const [path, body] of Object.entries(value as Record<string, unknown>)) {
    if (typeof body !== "string") throw new Refused(`${what}: files.${path} must be a string`);
    out[path] = body;
  }
  return out;
}

export function parseFactoryRecord(raw: unknown, now = new Date().toISOString()): NormalizedInput | { skipped: SkippedTrace } {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Refused("factory export: each line must be a JSON object");
  const record = raw as Record<string, any>;
  const id = requireString(record.id, "factory export");
  const outcome = record.outcome;
  if (outcome === null || typeof outcome !== "object" || Array.isArray(outcome)) {
    throw new Refused(`factory export ${id}: outcome must be an object with the job.json outcome fields`);
  }
  if (typeof outcome.stage === "string" && !FINAL_STAGES.has(outcome.stage)) {
    return { skipped: { id, reason: `in flight (stage ${outcome.stage})` } };
  }
  if (outcome.ended === false || outcome.ended === undefined) return { skipped: { id, reason: "in flight (no ended timestamp)" } };
  return {
    id,
    source: "factory",
    imported_at: now,
    source_path: typeof record.source_path === "string" ? record.source_path : undefined,
    project: typeof record.project === "string" ? record.project : undefined,
    job_id: typeof record.job_id === "string" ? record.job_id : undefined,
    role: typeof record.role === "string" ? record.role : undefined,
    run_id: typeof record.run_id === "string" ? record.run_id : undefined,
    session_path: typeof record.session_path === "string" ? record.session_path : undefined,
    messages: normalizeMessages(record.messages, `factory export ${id}`),
    files: normalizeFiles(record.files, `factory export ${id}`),
    outcome: outcome as Outcome,
  };
}

export function importFactoryJsonl(text: string, now = new Date().toISOString()): { imported: NormalizedInput[]; skipped: SkippedTrace[] } {
  const imported: NormalizedInput[] = [];
  const skipped: SkippedTrace[] = [];
  for (const [index, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new Refused(`factory export line ${index + 1}: invalid JSON`);
    }
    const parsed = parseFactoryRecord(raw, now);
    if ("skipped" in parsed) skipped.push(parsed.skipped);
    else imported.push(parsed);
  }
  return { imported, skipped };
}

export function parseGenericRecord(raw: unknown, now = new Date().toISOString()): NormalizedInput {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Refused("jsonl trace: each line must be a JSON object");
  const record = raw as Record<string, any>;
  const id = requireString(record.id, "jsonl trace");
  const outcome = record.outcome === undefined ? {} : record.outcome;
  if (outcome === null || typeof outcome !== "object" || Array.isArray(outcome)) {
    throw new Refused(`jsonl trace ${id}: outcome must be an object`);
  }
  return {
    id,
    source: "jsonl",
    imported_at: now,
    source_path: typeof record.source_path === "string" ? record.source_path : undefined,
    project: typeof record.project === "string" ? record.project : undefined,
    job_id: typeof record.job_id === "string" ? record.job_id : undefined,
    role: typeof record.role === "string" ? record.role : undefined,
    run_id: typeof record.run_id === "string" ? record.run_id : undefined,
    session_path: typeof record.session_path === "string" ? record.session_path : undefined,
    messages: normalizeMessages(record.messages, `jsonl trace ${id}`),
    files: normalizeFiles(record.files, `jsonl trace ${id}`),
    outcome: outcome as Outcome,
  };
}

export function importGenericJsonl(text: string, now = new Date().toISOString()): NormalizedInput[] {
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line, index) => {
      try {
        return parseGenericRecord(JSON.parse(line), now);
      } catch (e: any) {
        if (e instanceof Refused) throw new Refused(`jsonl line ${index + 1}: ${e.message}`);
        throw new Refused(`jsonl line ${index + 1}: invalid JSON`);
      }
    });
}

function contentText(content: unknown, toolCalls: string[]): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content === undefined || content === null ? "" : JSON.stringify(content);
  const parts: string[] = [];
  for (const block of content) {
    if (block === null || typeof block !== "object") {
      if (typeof block === "string") parts.push(block);
      continue;
    }
    const item = block as Record<string, any>;
    if (typeof item.text === "string") {
      parts.push(item.text);
      continue;
    }
    if (item.type === "toolCall" || item.type === "tool_use" || item.type === "tool-call") {
      const name = typeof item.name === "string" ? item.name : "tool";
      toolCalls.push(name);
      const input = item.arguments ?? item.input ?? item.args ?? {};
      parts.push(`[tool ${name}] ${JSON.stringify(input)}`);
      continue;
    }
    if (item.type === "image") {
      parts.push("[image]");
      continue;
    }
    if (typeof item.type === "string") {
      parts.push(`[${item.type}]`);
    }
  }
  return parts.join("\n");
}

export interface PiHeader {
  version: number;
  id?: string;
  timestamp?: string;
  cwd?: string;
}

export function parsePiSessionHeader(raw: unknown): PiHeader {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw) || (raw as any).type !== "session") {
    throw new Refused("pi session: unrecognized layout (first entry is not a session header)");
  }
  const headerRaw = raw as Record<string, any>;
  if (headerRaw.version !== 3) throw new Refused(`pi session: unsupported layout version ${String(headerRaw.version)}`);
  return {
    version: 3,
    id: typeof headerRaw.id === "string" ? headerRaw.id : undefined,
    timestamp: typeof headerRaw.timestamp === "string" ? headerRaw.timestamp : undefined,
    cwd: typeof headerRaw.cwd === "string" ? headerRaw.cwd : undefined,
  };
}

/** One reader for pi session entries, shared by file import and the live-session flag. */
export function parsePiEntries(entries: unknown[], segment?: string): Message[] {
  const messages: Message[] = [];
  for (const [index, entry] of entries.entries()) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Refused(`pi session entry ${index + 1}: unrecognized layout`);
    }
    const item = entry as Record<string, any>;
    if (typeof item.type !== "string") throw new Refused(`pi session entry ${index + 1}: missing type`);
    if (item.type !== "message") continue;
    const msg = item.message;
    if (msg === null || typeof msg !== "object" || typeof msg.role !== "string") {
      throw new Refused(`pi session entry ${index + 1}: unrecognized message layout`);
    }
    const toolCalls: string[] = [];
    const content = contentText(msg.content, toolCalls);
    const message: Message = { role: normalizeRole(msg.role), content };
    if (typeof item.timestamp === "string") message.at = item.timestamp;
    if (typeof msg.name === "string") message.name = msg.name;
    if (toolCalls.length) message.toolCalls = toolCalls;
    if (segment !== undefined) message.segment = segment;
    messages.push(message);
  }
  return messages;
}

export function parsePiSessionText(text: string, segment?: string): { header: PiHeader; messages: Message[] } {
  const entries: unknown[] = [];
  for (const [index, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      throw new Refused(`pi session line ${index + 1}: invalid JSON`);
    }
  }
  if (!entries.length) throw new Refused("pi session: empty file");
  const header = parsePiSessionHeader(entries[0]);
  return { header, messages: parsePiEntries(entries.slice(1), segment) };
}

export function parsePiSessionFile(path: string, segment?: string): { header: PiHeader; messages: Message[] } {
  return parsePiSessionText(readFileSync(path, "utf8"), segment);
}

export function piProjectDirName(cwd: string): string {
  const encoded = cwd.replace(/^[/\\]/, "").replace(/[\\/:]/g, "-");
  return `--${encoded}--`;
}

function runNumber(dir: string): number {
  const match = /^run-(\d+)$/.exec(basename(dir));
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

export function importPiDirectory(options: { sessionsDir: string; project: string; now?: string }): {
  imported: NormalizedInput[];
  skipped: SkippedTrace[];
} {
  const now = options.now ?? new Date().toISOString();
  const projectFolder =
    options.project.startsWith("--") && options.project.endsWith("--") ? options.project : piProjectDirName(options.project);
  const projectDir = join(options.sessionsDir, projectFolder);
  if (!existsSync(projectDir)) throw new Refused(`pi sessions: project folder not found: ${projectDir}`);
  const imported: NormalizedInput[] = [];
  const skipped: SkippedTrace[] = [];
  const childDirs = new Map<string, string[]>();
  for (const rel of globSync("*/**/run-*/session.jsonl", { cwd: projectDir }).sort()) {
    const absolute = join(projectDir, rel);
    const runDir = join(absolute, "..");
    const childDir = join(runDir, "..");
    const key = relative(projectDir, childDir);
    const list = childDirs.get(key) ?? [];
    list.push(join(projectDir, rel));
    childDirs.set(key, list);
  }
  for (const [key, files] of [...childDirs.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const sorted = files.sort((a, b) => runNumber(join(a, "..")) - runNumber(join(b, "..")));
    const messages: Message[] = [];
    const segments: string[] = [];
    let header: PiHeader | undefined;
    let inFlight = false;
    for (const file of sorted) {
      const text = readFileSync(file, "utf8");
      if (text.length > 0 && !text.endsWith("\n")) {
        inFlight = true;
        break;
      }
      const segment = basename(join(file, ".."));
      const parsed = parsePiSessionText(text, segment);
      header ??= parsed.header;
      if (!parsed.messages.length) continue;
      segments.push(segment);
      messages.push(...parsed.messages);
    }
    const id = `pi:${key}`;
    if (inFlight) {
      skipped.push({ id, reason: "in flight (unterminated session file)" });
      continue;
    }
    if (!messages.length) {
      skipped.push({ id, reason: "no messages" });
      continue;
    }
    const childId = basename(join(projectDir, key));
    imported.push({
      id,
      source: "pi",
      imported_at: now,
      source_path: join(projectDir, key),
      session_path: sorted[sorted.length - 1],
      project: options.project,
      run_id: childId,
      messages,
      files: {},
      outcome: { segments, ...(header?.timestamp ? { started: header.timestamp } : {}) },
      segments,
    });
  }
  return { imported, skipped };
}

export interface ImportReport {
  imported: string[];
  skipped: SkippedTrace[];
}
