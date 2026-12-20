// Deterministic scaffolding for `evals install` and the `/evals-install` extension.
// Copies the CLI (`bin/` and `lib/`) byte for byte; creates project-owned files
// only when missing; keeps everything the project adapted.

import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { atomicWrite } from "./jsonl.ts";
import { Refused } from "./types.ts";

const REFRESHED = ["bin", "lib"];
const KEPT = ["config.json", "taxonomy.md", "checks", "judges", "datasets", "annotations"];
const IGNORED = [
  "/evals/traces/",
  "/evals/annotations/open.jsonl",
  "/evals/annotations/labels.jsonl",
  "/evals/annotations/suggestions.jsonl",
  "/evals/runs/",
  "/evals/report.html",
];
const PROTECTED = ["evals/taxonomy.md", "evals/checks/", "evals/judges/", "evals/config.json"];

export interface InstallPlan {
  mode: "install" | "upgrade";
  copied: string[];
  kept: string[];
  updated: string[];
  gitignore: string[];
  protected_paths: string[];
}

export interface InstallResult extends InstallPlan {
  dry_run: boolean;
  root: string;
}

export function templateDir(packageRoot: string): string {
  const candidate = join(packageRoot, "templates", "evals");
  if (existsSync(candidate)) return candidate;
  if (existsSync(join(packageRoot, "bin", "evals.ts")) && existsSync(join(packageRoot, "lib", "types.ts"))) return packageRoot;
  throw new Refused(`package templates not found under ${packageRoot}`);
}

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current).sort()) {
      if (entry.startsWith(".")) continue;
      const full = join(current, entry);
      const info = statSync(full);
      if (info.isDirectory()) walk(full);
      else out.push(relative(dir, full).split("\\").join("/"));
    }
  };
  walk(dir);
  return out;
}

function writeIfMissing(target: string, body: string | Buffer, mode?: number): boolean {
  if (existsSync(target)) return false;
  mkdirSync(dirname(target), { recursive: true });
  if (typeof body === "string") writeFileSync(target, body, mode === undefined ? undefined : { mode });
  else writeFileSync(target, body, mode === undefined ? undefined : { mode });
  return true;
}

export function planInstall(root: string, packageRoot: string): InstallPlan {
  const templates = templateDir(packageRoot);
  const evals = join(root, "evals");
  const mode: InstallPlan["mode"] = existsSync(join(evals, "config.json")) ? "upgrade" : "install";
  const copied: string[] = [];
  const updated: string[] = [];
  for (const dir of REFRESHED) {
    for (const rel of listFiles(join(templates, dir))) {
      const target = join(evals, dir, rel);
      const key = `${dir}/${rel}`;
      if (existsSync(target)) updated.push(key);
      else copied.push(key);
    }
  }
  const kept: string[] = [];
  for (const item of KEPT) {
    const src = join(templates, item);
    if (!existsSync(src)) continue;
    const info = statSync(src);
    if (info.isDirectory()) {
      for (const rel of listFiles(src)) {
        const target = join(evals, item, rel);
        if (!existsSync(target)) kept.push(`${item}/${rel}`);
      }
      if (!listFiles(src).length) kept.push(`${item}/`);
    } else if (!existsSync(join(evals, item))) {
      kept.push(item);
    }
  }
  const gitignorePath = join(root, ".gitignore");
  const existingGitignore = existsSync(gitignorePath) ? readFileSync(gitignorePath, "utf8") : "";
  const gitignore = IGNORED.filter(
    (line) =>
      !existingGitignore
        .split(/\r?\n/)
        .map((l) => l.trim())
        .includes(line),
  );
  const protected_paths = missingProtected(root);
  return { mode, copied, kept, updated, gitignore, protected_paths };
}

function missingProtected(root: string): string[] {
  const factoryConfig = join(root, "factory", "config.json");
  if (!existsSync(factoryConfig)) return [];
  try {
    const config = JSON.parse(readFileSync(factoryConfig, "utf8")) as Record<string, any>;
    const current: string[] = Array.isArray(config.protected_paths) ? config.protected_paths : [];
    return PROTECTED.filter((path) => !current.includes(path));
  } catch {
    return [];
  }
}

export function installEvals(options: { root: string; packageRoot: string; dryRun?: boolean }): InstallResult {
  const root = options.root;
  const plan = planInstall(root, options.packageRoot);
  if (options.dryRun) return { ...plan, dry_run: true, root };
  const templates = templateDir(options.packageRoot);
  const evals = join(root, "evals");
  mkdirSync(evals, { recursive: true });

  for (const dir of REFRESHED) {
    for (const rel of listFiles(join(templates, dir))) {
      const src = join(templates, dir, rel);
      const target = join(evals, dir, rel);
      mkdirSync(dirname(target), { recursive: true });
      cpSync(src, target);
      if (rel === "evals" && dir === "bin") {
        try {
          chmodSync(target, 0o755);
        } catch {
          /* best effort */
        }
      }
    }
  }

  for (const item of KEPT) {
    const src = join(templates, item);
    if (!existsSync(src)) continue;
    const info = statSync(src);
    if (info.isDirectory()) {
      for (const rel of listFiles(src)) {
        const target = join(evals, item, rel);
        writeIfMissing(target, readFileSync(join(src, rel)));
      }
      mkdirSync(join(evals, item), { recursive: true });
    } else {
      writeIfMissing(join(evals, item), readFileSync(src));
    }
  }

  if (plan.gitignore.length) {
    const gitignorePath = join(root, ".gitignore");
    const prior = existsSync(gitignorePath) ? readFileSync(gitignorePath, "utf8") : "";
    const separator = prior && !prior.endsWith("\n") ? "\n" : "";
    const block = `${prior ? "\n" : ""}# pi-evals-os: trace text stays local; the manifest stays committed\n${plan.gitignore.join("\n")}\n`;
    writeFileSync(gitignorePath, `${prior}${separator}${block}`, "utf8");
  }

  if (plan.protected_paths.length) {
    const factoryConfig = join(root, "factory", "config.json");
    const config = JSON.parse(readFileSync(factoryConfig, "utf8")) as Record<string, any>;
    const current: string[] = Array.isArray(config.protected_paths) ? config.protected_paths : [];
    config.protected_paths = [...current, ...plan.protected_paths];
    atomicWrite(factoryConfig, `${JSON.stringify(config, null, 2)}\n`);
  }

  return { ...plan, dry_run: false, root };
}

export function formatInstallPlan(result: InstallResult): string {
  const lines: string[] = [`evals install (${result.mode})${result.dry_run ? " — check only, nothing written" : ""}`];
  if (result.copied.length) lines.push(`copied: ${result.copied.join(", ")}`);
  if (result.updated.length) lines.push(`refreshed: ${result.updated.join(", ")}`);
  if (result.kept.length) lines.push(`scaffolded: ${result.kept.join(", ")}`);
  if (result.gitignore.length) lines.push(`gitignore: ${result.gitignore.join(", ")}`);
  if (result.protected_paths.length) lines.push(`factory protected_paths: ${result.protected_paths.join(", ")}`);
  if (
    !result.copied.length &&
    !result.updated.length &&
    !result.kept.length &&
    !result.gitignore.length &&
    !result.protected_paths.length
  ) {
    lines.push("nothing to do");
  }
  return lines.join("\n");
}
