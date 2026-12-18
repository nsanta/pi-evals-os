// Reading and validating evals/config.json. The budget cap mechanism lives here: a
// config without a positive cap is valid for local commands, but any model-spending
// path must call `requireBudget` and refuses to spend.

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Refused } from "./types.ts";
import type { EvalsConfig } from "./types.ts";

export const DEFAULT_CONFIG: EvalsConfig = {
  version: 1,
  project: "",
  sources: {},
  models: {},
  budget: {},
  trials: 1,
  suites: {},
  annotations: { min_labels: 100, min_per_class: 15, stale_days: 90 },
};

export function evalsDir(root: string): string {
  return join(root, "evals");
}

export function findProjectRoot(cwd: string, override?: string): string {
  if (override) return resolve(override);
  let current = resolve(cwd);
  for (;;) {
    if (existsSync(join(current, "evals", "config.json"))) return current;
    const parent = resolve(current, "..");
    if (parent === current) break;
    current = parent;
  }
  throw new Refused(`no evals/config.json found from ${cwd}; run \`evals install\` first`);
}

export function configPath(root: string): string {
  return join(root, "evals", "config.json");
}

export function readConfig(root: string): EvalsConfig {
  const path = configPath(root);
  if (!existsSync(path)) throw new Refused(`${path}: missing`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (e: any) {
    throw new Refused(`${path}: invalid JSON: ${e.message}`);
  }
  return validateConfig(raw, path);
}

export function validateConfig(raw: unknown, label = "config"): EvalsConfig {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Refused(`${label}: config must be a JSON object`);
  const input = raw as Record<string, any>;
  if (input.version !== 1) throw new Refused(`${label}: version must be 1`);
  if (typeof input.project !== "string") throw new Refused(`${label}: project must be a string`);
  const sources = input.sources ?? {};
  if (sources === null || typeof sources !== "object" || Array.isArray(sources)) throw new Refused(`${label}: sources must be an object`);
  const models = input.models ?? {};
  if (models === null || typeof models !== "object" || Array.isArray(models)) throw new Refused(`${label}: models must be an object`);
  if (typeof input.trials !== "number" || !Number.isInteger(input.trials) || input.trials < 1) {
    throw new Refused(`${label}: trials must be a positive integer`);
  }
  const budgetRaw = input.budget ?? {};
  if (budgetRaw === null || typeof budgetRaw !== "object" || Array.isArray(budgetRaw))
    throw new Refused(`${label}: budget must be an object`);
  const budget: EvalsConfig["budget"] = {};
  for (const key of ["max_usd", "max_tokens"] as const) {
    const value = budgetRaw[key];
    if (value === undefined || value === null) {
      budget[key] = null;
    } else if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      throw new Refused(`${label}: budget.${key} must be a positive number or null`);
    } else {
      budget[key] = value;
    }
  }
  const suitesRaw = input.suites ?? {};
  if (suitesRaw === null || typeof suitesRaw !== "object" || Array.isArray(suitesRaw)) {
    throw new Refused(`${label}: suites must be an object`);
  }
  const suites: EvalsConfig["suites"] = {};
  for (const [name, ref] of Object.entries(suitesRaw as Record<string, any>)) {
    if (ref === null || typeof ref !== "object" || Array.isArray(ref)) throw new Refused(`${label}: suites.${name} must be an object`);
    if (ref.checks !== undefined && (!Array.isArray(ref.checks) || ref.checks.some((c: unknown) => typeof c !== "string"))) {
      throw new Refused(`${label}: suites.${name}.checks must be an array of strings`);
    }
    if (ref.examples !== undefined && !Array.isArray(ref.examples)) {
      throw new Refused(`${label}: suites.${name}.examples must be an array`);
    }
    suites[name] = ref as EvalsConfig["suites"][string];
  }
  const annRaw = input.annotations ?? {};
  const annotations = {
    min_labels: annRaw.min_labels ?? 100,
    min_per_class: annRaw.min_per_class ?? 15,
    stale_days: annRaw.stale_days ?? 90,
  };
  for (const [key, value] of Object.entries(annotations)) {
    if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
      throw new Refused(`${label}: annotations.${key} must be a positive integer`);
    }
  }
  return {
    version: 1,
    project: input.project,
    sources: sources as EvalsConfig["sources"],
    models: models as EvalsConfig["models"],
    budget,
    trials: input.trials,
    suites,
    annotations,
  };
}

/** Refuse model spend unless a positive cap is configured. */
export function requireBudget(config: EvalsConfig, why: string): { max_usd: number | null; max_tokens: number | null } {
  const max_usd = config.budget.max_usd ?? null;
  const max_tokens = config.budget.max_tokens ?? null;
  if ((max_usd === null || max_usd <= 0) && (max_tokens === null || max_tokens <= 0)) {
    throw new Refused(`${why} refused: evals/config.json has no budget cap; set budget.max_usd or budget.max_tokens`);
  }
  return { max_usd, max_tokens };
}

export function judgeModel(config: EvalsConfig, judgeName: string): string | null {
  return config.models.judges?.[judgeName] ?? config.models.default_judge ?? null;
}
