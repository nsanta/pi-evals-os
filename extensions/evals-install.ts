/**
 * /evals-install: put the eval scaffold (`evals/`) into this project.
 *
 * The deterministic part is the CLI's `install`: copy `evals/bin` and `evals/lib`
 * byte for byte, create project-owned files only when missing, add the gitignore
 * lines, and protect the taxonomy/checks/judges/config in `factory/config.json` when
 * a factory is installed. The judgment part — choosing trace sources, adapting the
 * taxonomy, adding checks — belongs to the `evals-install` skill.
 *
 * Re-running refreshes `bin/` and `lib/` and keeps everything the project adapted.
 * `--check` reports the plan and writes nothing. Nothing is written without the
 * command being run; on session start the extension only hints once in a project
 * without `evals/`.
 */

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { formatInstallPlan, installEvals, planInstall } from "../templates/evals/lib/install.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PACKAGE_ROOT = ROOT;

let hinted = false;

export function parseArgs(args: string): { check: boolean } {
  const out = { check: false };
  for (const flag of args.trim().split(/\s+/).filter(Boolean)) {
    if (flag === "--check") out.check = true;
    else throw new Error(`unknown flag ${flag}. Usage: /evals-install [--check]`);
  }
  return out;
}

export function installBrief(root: string, dryRun: boolean): string {
  const where = join(root, "evals");
  const state = dryRun ? "would be installed" : "has been installed";
  return (
    `Load the \`evals-install\` skill and finish adapting ${where} (the scaffold ${state}).\n\n` +
    `Work in the project root. Set the trace source in evals/config.json (factory, opt-in pi sessions, or jsonl), ` +
    `fill evals/taxonomy.md from real traces, add checks with evals/bin/evals check add, add the AGENTS.md section, ` +
    `verify with evals/bin/evals status, and commit. Do not start a judge or spend model budget before a taxonomy and labels exist.`
  );
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (_event, ctx) => {
    if (hinted || !ctx.hasUI) return;
    if (existsSync(join(ctx.cwd, "evals", "config.json"))) return;
    hinted = true;
    ctx.ui.notify("No evals/ scaffold in this project. Run /evals-install to add the error-analysis and eval loop.", "info");
  });

  pi.registerCommand("evals-install", {
    description:
      "Put the eval scaffold in this project: evals/ (CLI, lib, config, taxonomy, checks, judges, datasets, annotation manifest); --check reports only",
    handler: async (args, ctx) => {
      const note = (message: string, type: "info" | "warning" | "error") => {
        ctx.ui.notify(message, type);
        if (!ctx.hasUI) console.log(message);
      };
      let flags: { check: boolean };
      try {
        flags = parseArgs(args);
      } catch (e) {
        note(e instanceof Error ? e.message : String(e), "error");
        return;
      }
      try {
        const root = ctx.cwd;
        if (flags.check) {
          const plan = planInstall(root, PACKAGE_ROOT);
          note(formatInstallPlan({ ...plan, dry_run: true, root }), "info");
          return;
        }
        const result = installEvals({ root, packageRoot: PACKAGE_ROOT });
        note(formatInstallPlan(result), "info");
        if (!flags.check) {
          pi.sendMessage({ customType: "evals-install", content: installBrief(root, false), display: true }, { triggerTurn: true });
        }
      } catch (e) {
        note(`/evals-install failed: ${e instanceof Error ? e.message : String(e)}`, "error");
      }
    },
  });
}
