// Optional model adapter for judge execution: a local command receives one JSON
// request on stdin and prints one JSON response ({ text, cost_usd?, tokens? }) on
// stdout. The runner enforces the config budget cap around every call.

import { spawnSync } from "node:child_process";
import type { ModelComplete } from "./types.ts";
import { Refused } from "./types.ts";

export function commandModelExecutor(command = process.env.EVALS_JUDGE_COMMAND): ModelComplete | undefined {
  if (!command) return undefined;
  return async (req) =>
    new Promise((resolvePromise, reject) => {
      const child = spawnSync("/bin/sh", ["-c", command], {
        input: JSON.stringify(req),
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      });
      if (child.status !== 0) {
        reject(new Refused(`EVALS_JUDGE_COMMAND failed (${child.status}): ${child.stderr.trim()}`));
        return;
      }
      try {
        const parsed = JSON.parse(child.stdout);
        if (!parsed || typeof parsed.text !== "string") throw new Error("response needs a text field");
        resolvePromise(parsed);
      } catch (e: any) {
        reject(new Refused(`EVALS_JUDGE_COMMAND returned invalid JSON: ${e.message}`));
      }
    });
}
