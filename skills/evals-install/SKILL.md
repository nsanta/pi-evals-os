---
name: evals-install
description: "Adapt a freshly scaffolded eval loop (evals/) to this project after /evals-install ran: set the trace source, fill the failure taxonomy from real traces, add code checks, configure a required budget cap, add the AGENTS.md section, verify, and commit."
---

# Adapt the evals scaffold to this project

`/evals-install` copied `evals/bin/` and `evals/lib/` (the deterministic CLI) into this
project, created `evals/config.json`, `evals/taxonomy.md`, an example check and
dataset, and `evals/annotations/manifest.jsonl` only when missing, added the gitignore
lines, and — when a `factory/` exists — added `evals/taxonomy.md`, `evals/checks/`,
`evals/judges/` and `evals/config.json` to `factory/config.json`'s `protected_paths`.
Re-running refreshes `bin/` and `lib/` and keeps everything you adapt.

Work in the project root on the current branch. Never put trace text, raw transcripts
or labels in Git: only `config.json`, `bin/`, `lib/`, `taxonomy.md`, `checks/`,
`judges/`, `datasets/` and `annotations/manifest.jsonl` are committed.

## 1. Trace source (`evals/config.json`)

Imports are opt-in. Enable only the source this project actually has:

- `sources.factory` (a `pi-factory-os` project): set `enabled: true` and point
  `command` at `factory/bin/job trace export` (the single owner of the session
  layout). Import with `evals/bin/evals trace import factory`.
  In-flight jobs are skipped with a message.
- `sources.pi` (any other project): set `enabled: true` and `project` to this project's
  absolute path (or pass `--project`). Import with `evals/bin/evals trace import pi`.
  This reads `~/.pi/agent/sessions/--<encoded-cwd>--/<session>/<child>/run-N/session.jsonl`,
  fails loud on an unrecognized layout, and merges resumed `run-N` segments into one
  trace. Redaction runs on import; traces land in `evals/traces/` (mode 0600, gitignored).
- `sources.jsonl`: explicit escape hatch for a fixture or another exporter.

Set `sources.pi.enabled` back to `false` (or leave it) unless the user wants pi
sessions imported; ask before importing another project's sessions.

## 2. Failure taxonomy (`evals/taxonomy.md`)

This is the maintainer's ground truth. Follow the FAQ's order: open-code 30–50 real
traces first ("what would make a user unhappy?"), then axial-code into 5+ failure
modes with a definition, a Pass/Fail boundary, 2+ trace ids and the cheapest check
type (code assertion before judge). **Do not** let an agent invent categories or write
labels; suggestions stay suggestions. Run `evals/bin/evals annotate` (or `/evals
annotate` in a pi session) and point the user at the URL (localhost, ephemeral port,
per-session token; keyboard only: `j`/`k` move, `p` Pass, `f` Fail, `o` open note,
`s` split; Stop button or `/evals stop` stops the server).

## 3. Code assertions (`evals/checks/`)

Add a pure offline check for each taxonomy mode that code can decide:
`evals/bin/evals check add <name>`, then implement `(example, ctx) => { verdict,
evidence }` over `job`, `trace` or `task` examples. No free-form score, no weighted
composite: pass/fail plus the evidence line. A check that needs a model is a judge,
not a check.

## 4. Budget cap and judges (`evals/config.json`, `evals/judges/`)

`budget.max_usd` or `budget.max_tokens` is **required** before any model call:
`evals run` with judges and `evals validate` without a predictions file refuse to
spend when both are null. Set the cap with the user before the first spend; the
numeric ceiling is a user decision. A judge exists only for a failure mode with
100–200 labels (≥100 total, ≥15 Pass and ≥15 Fail in dev and in test, split
10–20/40–45/40–45); a mode with fewer examples gets no judge. Validate with
`evals/bin/evals validate <judge> --predictions <file>` (offline math) or with
`EVALS_JUDGE_COMMAND` configured (model call under the cap); the record
`evals/judges/<judge>.json` stores model, prompt hash, split hash, date and TPR/TNR
on the untouched test split. `evals status` flags stale or invalid records.

## 5. Suites and runs (`evals/config.json`, `evals/datasets/`)

Point suites at real trace/job ids or task trials. `evals/bin/evals run --suite
<name> [--trials k]` writes `evals/runs/<timestamp>/{results.jsonl,summary.json,config.json}`
with commit SHA, model routing, judge versions and budget totals. Degraded task
trials (worktree runner) are marked unscored: never report pass@1/pass^k from them.
`evals/bin/evals report` renders `evals/report.html` from the facts via the
pi-artifact-forger contract; it stays off with a warning when the optional dependency
is absent. `evals/bin/evals status` reports per-check rates, saturation (retirement
candidate) and judge readiness.

## 6. `AGENTS.md`

Add a short section saying where `evals/` lives, that the factory gate never runs
evals, the commands (`evals trace import ...`, `evals annotate`, `evals run`,
`evals validate`, `evals status`, `evals report`), that `evals/config.json` holds the
required budget cap, and that `evals/taxonomy.md`, `checks/`, `judges/` and
`config.json` are ground truth / protected.

## 7. Verify and commit

Run `evals/bin/evals status`, `evals/bin/evals check list`, and an import smoke test
(on a fixture or `--check`), then commit the scaffold and adaptations. Do not commit
`evals/traces/`, `evals/annotations/open.jsonl`, `evals/annotations/labels.jsonl`,
`evals/annotations/suggestions.jsonl`, `evals/runs/` or `evals/report.html`.
