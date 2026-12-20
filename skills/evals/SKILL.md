---
name: evals
description: "Run the eval loop: error analysis over real traces, failure taxonomy, binary code assertions and validated LLM judges, private benchmark suites, reports and status."
---

# Run the eval loop

The loop exists to close one gap: prompts, agents and skills change with only a full
run as feedback. Work from `evals/` in the project root; the CLI is
`evals/bin/evals` (TypeScript run directly by Node, deterministic; no hidden model
calls except `run` with judges and `validate` without predictions, both under the
required budget cap in `evals/config.json`).

Inside a pi session the `evals` extension exposes the same loop: `/evals status`,
`/evals flag [note]` (snapshot this live session as a redacted trace), `/evals
annotate` / `/evals stop`, `/evals run [--suite s] [--trials k]`, `/evals report`,
and `/evals <request>` for this skill. Its tools are `evals_status`,
`evals_trace_list`, `evals_run` and `evals_report`; nothing there calls a model
outside the budget cap.

For automation use `evals auto --suite <name>` (run + suggestions + report + status)
and `evals suggest [--check a,b]` (code checks or validated judges over traces).
Suggestions live in `evals/annotations/suggestions.jsonl` and are shown in the page
as _suggestions, not labels_: only a human saves a label.

## Rules that are not optional

1. **Start with error analysis on real traces**, not infrastructure. 30–50 traces,
   one benevolent dictator (the maintainer) on the taxonomy.
2. **Open-code first, then axial-code** into `evals/taxonomy.md`: definition,
   Pass/Fail boundary, count, 2+ trace ids, cheapest check type. Label the first 30
   yourself before an agent suggests categories.
3. **Code assertions first.** A judge is the expensive last resort for failures that
   persist after the prompt is fixed.
4. **Binary Pass/Fail only.** One failure mode per judge. No generic metrics
   (helpfulness, coherence), no embedding similarity, no weighted composite. Report
   pass-all and drill down per check.
5. **Labels are human.** Never hand off open coding, taxonomy validation,
   ground-truth labels or root-cause analysis to an LLM; agent output is a suggestion,
   never a label. Labels carry an annotator id.
6. **Judge validation rule**: ≥100 labels total, ≥15 Pass and ≥15 Fail in dev and in
   test, split 10–20% train / 40–45% dev / 40–45% test. A failure mode with fewer
   than 100 available examples gets no judge (stays code or manual audit). `evals
validate` refuses to write a record otherwise; it stores split hash, model, date
   and test TPR/TNR.
7. **Budget cap**: `budget.max_usd` or `budget.max_tokens` must be positive before any
   model call; absent, `run` with judges and model-backed `validate` refuse to spend.
8. **Traces stay local**: gitignored, redacted on import, annotations server bound to
   127.0.0.1 with an ephemeral port and per-session token. Never commit trace text or
   open/label notes; commit only `annotations/manifest.jsonl`.
9. **Factory gate stays deterministic.** Never run evals from `factory/checks.sh` or
   the factory gate.
10. **Read every failure before trusting a score.** Report per check and pass-all;
    saturated checks are retirement candidates, not rankings.

## Guided loop

1. **Sample / import** — `evals trace import factory` (consumes `job trace export`),
   `evals trace import pi` (opt-in, this project named explicitly) or `jsonl`.
   In a live pi session `/evals flag [note]` snapshots the current session directly.
   List with `evals trace list`, inspect with `evals trace show <id>`.
2. **Open code** — `evals annotate` serves the keyboard-only page: `j`/`k` move,
   `p` Pass, `f` Fail, `o` open note, `s` split, Stop button. Open notes write to
   `evals/annotations/open.jsonl`; labels to `labels.jsonl` and the projection to
   `annotations/manifest.jsonl`. No trace text enters the manifest.
3. **Axial code** — update `evals/taxonomy.md`; only modes backed by real trace ids.
4. **Pick check type** — code assertion (`evals check add <name>`) unless judgment
   is unavoidable; a mode with <100 examples stays code/manual.
5. **Collect labels** — annotate to the threshold rule above.
6. **Validate judge** — add `evals/judges/<name>.prompt.md` and
   `evals/bin/evals validate <name> --predictions <file>` (offline) or with
   `EVALS_JUDGE_COMMAND` under the budget cap. Record TPR/TNR, model, split hash,
   date; iterate on disagreements before trusting test numbers.
7. **Run suite** — `evals run --suite <name> [--trials k]` or `evals auto --suite <name>`
   (also writes suggestions for human review); pass-all plus per-check
   rates, commit SHA, model routing, judge versions and budget totals under
   `evals/runs/<ts>/`. Degraded task trials are marked unscored: no pass@1/pass^k.
8. **Report / status** — `evals report` (HTML facts via pi-artifact-forger, off with
   a warning when absent) and `evals status` (label readiness, judge freshness,
   saturation/retirement candidates).
9. **Triggers** — deterministic suites run in CI; model-backed regression is a local
   run when a diff touches `agents/`, `skills/`, `prompts/`, `extensions/`,
   `templates/factory/` or `factory/lib/`. Never put a slow judge in a synchronous
   path or the factory gate.
