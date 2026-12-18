// The optional `pi-evals exp` sandboxed benchmark runner adapter: minimum version
// 0.14.0, contract-checked at startup, failing loud on drift. The pilot falls back
// to the factory's worktree runner (marked degraded and unscored) when this runner
// is absent or Docker is unavailable.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { Refused } from "./types.ts";

export const EXP_MIN_VERSION = "0.14.0";

export interface ExpPackage {
  dir: string;
  version: string;
  binPath: string;
}

export interface ExpContract {
  version: string;
  binPath: string;
  help: string;
}

export function parseSemver(version: string): [number, number, number] {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!match) throw new Refused(`pi-evals exp: unparsable version ${JSON.stringify(version)}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function versionAtLeast(version: string, minimum: string): boolean {
  const [a, b, c] = parseSemver(version);
  const [x, y, z] = parseSemver(minimum);
  return a > x || (a === x && (b > y || (b === y && c >= z)));
}

export function resolveExpPackage(root: string): ExpPackage | null {
  try {
    const req = createRequire(join(root, "package.json"));
    const pkgPath = req.resolve("pi-evals/package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string; bin?: string | Record<string, string> };
    if (typeof pkg.version !== "string") return null;
    const binField = typeof pkg.bin === "string" ? pkg.bin : (pkg.bin?.["pi-evals"] ?? Object.values(pkg.bin ?? {})[0]);
    if (!binField) return null;
    const dir = dirname(pkgPath);
    const binPath = isAbsolute(binField) ? binField : resolve(dir, binField);
    return { dir, version: pkg.version, binPath };
  } catch {
    return null;
  }
}

export interface ExpProbeOptions {
  pkg: ExpPackage;
  help?: string;
  probe?: (pkg: ExpPackage) => string;
}

function defaultProbe(pkg: ExpPackage): string {
  if (!existsSync(pkg.binPath)) throw new Refused(`pi-evals exp: binary not found: ${pkg.binPath}`);
  const result = spawnSync(pkg.binPath, ["--help"], { encoding: "utf8", timeout: 10_000, maxBuffer: 4 * 1024 * 1024 });
  if (result.error) throw new Refused(`pi-evals exp: contract check failed: ${result.error.message}`);
  return `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
}

export function checkExpContract(options: ExpProbeOptions): ExpContract {
  const { pkg } = options;
  if (!versionAtLeast(pkg.version, EXP_MIN_VERSION)) {
    throw new Refused(`pi-evals exp: version ${pkg.version} is older than the minimum ${EXP_MIN_VERSION}`);
  }
  if (!existsSync(pkg.binPath)) throw new Refused(`pi-evals exp: binary not found: ${pkg.binPath}`);
  const help = options.help ?? (options.probe ? options.probe(pkg) : defaultProbe(pkg));
  if (!/\bexp\b/.test(help)) {
    throw new Refused("pi-evals exp: CLI contract drift: `--help` does not name the exp runner");
  }
  if (!/suite|task/i.test(help)) {
    throw new Refused("pi-evals exp: CLI contract drift: `--help` names neither suite nor task");
  }
  return { version: pkg.version, binPath: pkg.binPath, help };
}

/** Check the installed exp package; null when absent, refuse on a present-but-drifted contract. */
export function expContractFor(root: string): ExpContract | null {
  const pkg = resolveExpPackage(root);
  if (!pkg) return null;
  return checkExpContract({ pkg });
}
