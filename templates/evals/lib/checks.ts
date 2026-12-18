// Code assertions: pure `Check` functions loaded from evals/checks/<name>.ts.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { paths } from "./store.ts";
import { Refused } from "./types.ts";
import type { Check } from "./types.ts";

export function checkFile(root: string, name: string): string {
  return join(paths(root).checks, `${name}.ts`);
}

export async function loadCheckFile(file: string): Promise<Check> {
  if (!existsSync(file)) throw new Refused(`check file not found: ${file}`);
  let mod: Record<string, unknown>;
  try {
    mod = (await import(`${pathToFileURL(file).href}?t=${Date.now()}`)) as Record<string, unknown>;
  } catch (e: any) {
    throw new Refused(`check ${file}: failed to load: ${e.message}`);
  }
  const candidate = mod.default ?? mod.check;
  if (typeof candidate !== "function") {
    throw new Refused(`check ${file}: must export a default function (example, ctx) => { verdict, evidence }`);
  }
  return candidate as Check;
}

export function listCheckNames(root: string): string[] {
  const dir = paths(root).checks;
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".ts") && !file.startsWith("_"))
    .map((file) => file.slice(0, -3))
    .sort();
}

export async function loadChecks(root: string, names: string[]): Promise<Record<string, Check>> {
  const out: Record<string, Check> = {};
  for (const name of names) out[name] = await loadCheckFile(checkFile(root, name));
  return out;
}

export const CHECK_TEMPLATE = `import type { Check } from "../lib/types.ts";

// Pure and offline: return pass/fail plus the evidence line you cite.
// Add the failing trace id or job id to the taxonomy entry that motivated this check.
const check: Check = (example, _ctx) => {
  if (example.kind === "job") {
    const has = Object.prototype.hasOwnProperty.call(example.files, "decision.md");
    return {
      verdict: has ? "pass" : "fail",
      evidence: has ? \`\${example.id}: decision.md exists at the job root\` : \`\${example.id}: decision.md is missing\`,
    };
  }
  return { verdict: "pass", evidence: \`\${example.id}: not a job example\` };
};

export default check;
`;

export function writeCheck(root: string, name: string, body?: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Refused(`check name must be kebab-case: ${name}`);
  const target = checkFile(root, name);
  if (existsSync(target)) throw new Refused(`${target}: already exists`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, body ?? CHECK_TEMPLATE, "utf8");
  return target;
}

export function readCheck(root: string, name: string): string {
  return readFileSync(checkFile(root, name), "utf8");
}
