// Redaction runs on import, before any trace text is written to disk. Patterns cover
// common credentials, bearer tokens, private keys and user home paths.

import type { Message, TraceRecord } from "./types.ts";

interface RedactionRule {
  name: string;
  pattern: RegExp;
  replace: string;
}

const RULES: RedactionRule[] = [
  {
    name: "private-key",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: "[REDACTED PRIVATE KEY]",
  },
  { name: "github-token", pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g, replace: "[REDACTED GITHUB TOKEN]" },
  { name: "github-pat", pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, replace: "[REDACTED GITHUB TOKEN]" },
  { name: "openai-key", pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}\b/g, replace: "[REDACTED API KEY]" },
  { name: "anthropic-key", pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g, replace: "[REDACTED API KEY]" },
  { name: "aws-key", pattern: /\bAKIA[0-9A-Z]{16}\b/g, replace: "[REDACTED AWS KEY]" },
  { name: "slack-token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, replace: "[REDACTED SLACK TOKEN]" },
  { name: "bearer", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi, replace: "Bearer [REDACTED]" },
  {
    name: "env-secret",
    pattern: /\b([A-Z][A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|KEY))\s*=\s*([^\s"'`]+)/g,
    replace: "$1=[REDACTED]",
  },
  { name: "home-path", pattern: /(?:\/home\/|\/Users\/)[^/\s"'`:]+/g, replace: "~" },
];

export interface RedactionResult {
  text: string;
  hits: Record<string, number>;
}

export function redactText(text: string): RedactionResult {
  let out = text;
  const hits: Record<string, number> = {};
  for (const rule of RULES) {
    const matches = out.match(rule.pattern);
    if (!matches?.length) continue;
    hits[rule.name] = (hits[rule.name] ?? 0) + matches.length;
    out = out.replace(rule.pattern, rule.replace);
  }
  return { text: out, hits };
}

function redactUnknown(value: unknown, hits: Record<string, number>): unknown {
  if (typeof value === "string") {
    const result = redactText(value);
    mergeHits(hits, result.hits);
    return result.text;
  }
  if (Array.isArray(value)) return value.map((item) => redactUnknown(item, hits));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = redactUnknown(item, hits);
    return out;
  }
  return value;
}

function mergeHits(target: Record<string, number>, source: Record<string, number>): void {
  for (const [key, count] of Object.entries(source)) target[key] = (target[key] ?? 0) + count;
}

export function redactMessages(
  messages: Message[],
  hits: Record<string, number> = {},
): { messages: Message[]; hits: Record<string, number> } {
  const out = messages.map((message) => {
    const content = redactText(message.content);
    mergeHits(hits, content.hits);
    const next: Message = { ...message, content: content.text };
    if (message.toolCalls) {
      next.toolCalls = message.toolCalls.map((call) => {
        const redacted = redactText(call);
        mergeHits(hits, redacted.hits);
        return redacted.text;
      });
    }
    return next;
  });
  return { messages: out, hits };
}

export function redactTraceFields(trace: Omit<TraceRecord, "text_sha256"> & { text_sha256?: string }): {
  trace: Omit<TraceRecord, "text_sha256">;
  hits: Record<string, number>;
} {
  const hits: Record<string, number> = {};
  const messages = redactMessages(trace.messages, hits).messages;
  const files: Record<string, string> = {};
  for (const [path, body] of Object.entries(trace.files)) {
    const result = redactText(body);
    mergeHits(hits, result.hits);
    files[path] = result.text;
  }
  const outcome = redactUnknown(trace.outcome, hits) as TraceRecord["outcome"];
  const sourcePath = trace.source_path === undefined ? undefined : redactText(trace.source_path).text;
  const sessionPath = trace.session_path === undefined ? undefined : redactText(trace.session_path).text;
  return {
    trace: { ...trace, messages, files, outcome, source_path: sourcePath, session_path: sessionPath },
    hits,
  };
}
