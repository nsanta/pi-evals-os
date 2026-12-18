import type { Check } from "../lib/types.ts";

// Pure and offline: return pass/fail plus the evidence line you cite.
// Add the failing trace id or job id to the taxonomy entry that motivated this check.
const check: Check = (example, _ctx) => {
  if (example.kind === "job") {
    const has = Object.prototype.hasOwnProperty.call(example.files, "decision.md");
    return {
      verdict: has ? "pass" : "fail",
      evidence: has ? `${example.id}: decision.md exists at the job root` : `${example.id}: decision.md is missing`,
    };
  }
  return { verdict: "pass", evidence: `${example.id}: not a job example` };
};

export default check;
