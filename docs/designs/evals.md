# Design: evals — an isolated eval loop, with the factory as its first trace source

Status: proposed (2026-12-18). Research and design only; nothing here is implemented.
This record lives in `pi-evals-os`; the context repo it measures and extends is
`../pi-factory-os` ("the factory repo" below).
EGM slug: `evals` (briefs, drafts, reviews and the resolve ledger live under
`docs/designs/egm/evals/`).

**Review record.** Goldfish pass 1 (2026-12-18): `zoom_out` + `design_critic` +
`codebase_details`, 3 Blocker, 20 Major, 11 Nit; report `egm/evals/evals-review.md`,
ledger `egm/evals/evals-resolve.md` (all 34 settled: 32 APPLIED, 2 APPLIED in part).

The question this answers: **do we introduce evals to `pi-factory-os`, or build an
isolated project that can be installed into any project?**

Short answer: run the loop first where the problem is, in the factory repo
(`../pi-factory-os`) — Phase 0 (a hand
error analysis, no code), Phase 1 (one trace reader plus an annotation page), Phase 2
(static checks over job folders with a baseline) — and only then extract the reusable
slice into a separate pi package, **`pi-evals-os`** (name reserved; free on npm as of
2026-12-18), with `review-next` as the first second-consumer test. The package's shape
is designed below; building it before Phase 2 has shown the loop's shape is the one
thing this record refuses to do.

## Goals and success criteria

The loop exists to close one gap: `agents/*.md`, `skills/*/SKILL.md` and `prompts/*.md`
change with only a full `/factory run` (hours, a 25M-token builder run per attempt) as
feedback. Measurable targets:

1. **Phase 0**: 30–50 traces reviewed and a failure taxonomy with counts, definitions
   and 2+ trace ids per mode.
2. **Phase 1**: 30 traces reviewed in under an hour through the annotation page, with
   keyboard only, versus opening `session.jsonl` by hand.
3. **Phase 2**: static checks over the 27 finished jobs run offline, with a recorded
   baseline failure rate per check.
4. **Phase 4**: every judge's TPR/TNR on its held-out test split is reproducible from
   the committed label manifest; no judge is trusted from a written claim.
5. **Phase 5**: a prompt/agent change is assessed in under an hour and under an
   explicit cost cap, without starting a full factory job.
6. **Revisit criterion** (after Phase 2, and again after Phase 3): if no second
   project wants the loop, fold it into `factory/` instead of extracting the package;
   if after Phase 3 the factory's own PR checklist does not cite a regression run for
   prompt/agent changes, the loop is not earning its maintenance — drop it or shrink it.

## Sources

- Hamel Husain & Shreya Shankar, *AI Evals: Everything You Need to Know* (62 pp.,
  2026-09-18). The PDF is a local copy at `../evals-faq.pdf` relative to this repo's
  root (`/home/nicolas/projects/evals-faq.pdf`, not in either repo); the same text is
  published at
  <https://hamel.dev/blog/posts/evals-faq/>. Page numbers below are the PDF's.
- Hamel Husain, *Your AI Product Needs Evals* (<https://hamel.dev/blog/posts/evals/>):
  three levels (unit assertions → human/model eval → A/B) and why assertions come first.
- Anthropic, *Demystifying evals for AI agents*
  (<https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents>): task /
  trial / grader / transcript / outcome / harness; capability vs. regression evals;
  pass@1 and pass^k; the 0-to-1 roadmap.
- *I Built a Private Agent Eval From My Own Git History*
  (<https://calltothink.com/blog/private-agent-eval-git-history/>, Sep 2026): a
  ten-task git-history benchmark and three harness bugs that looked like agent failures.
- Adjacent tooling read on 2026-12-18: `pi-evals` v0.14.0
  (<https://github.com/wayne930242/pi-evals>, npm name taken), `promptfoo` 0.128,
  `inspect_ai` (general eval runners; not pi-native, no human error-analysis loop).

## What the sources agree on

The FAQ is opinions, not universal truths, but the sources converge on a short list.
These are the rules this design encodes; "Where enforced" is where the tooling makes
them the path of least resistance.

| # | Rule | Source | Where enforced |
|---|---|---|---|
| 1 | Start with **error analysis on real traces**, not infrastructure; 30–50 traces, one "benevolent dictator" on quality. | FAQ p.6, p.8–9, p.31 | Phase 0 is hand-run; `/evals` will not open a judge before a taxonomy exists |
| 2 | Open-code first, then axial-code into a **failure taxonomy**; label the first 30 yourself before an agent suggests categories. | FAQ p.9, p.38 | `evals/taxonomy.md` is the single source; the annotation page keeps a manual-first counter |
| 3 | Evals that make judgments are **classifiers**: binary Pass/Fail, one failure mode per judge, validated against human labels. | FAQ p.21, p.24–28 | `evals/judges/<name>.json` cannot be promoted without a reproducible validation record |
| 4 | Label **100–200 examples** per judged failure mode (reuse Phase 0 labels where they match); split 10–20% train / 40–45% dev / 40–45% test; at the top of the range, 30–50 Pass and 30–50 Fail in dev and in test "when possible". | FAQ p.12–14, p.26–27 | One rule in `evals validate`: **≥100 labels total, ≥15 Pass and ≥15 Fail in dev and in test**; a mode with fewer than 100 examples in the corpus gets no judge (stays a code assertion or a manual audit) |
| 5 | Prefer **code assertions**; a judge is the expensive last resort for failures that persist after the prompt is fixed. | FAQ p.13, p.23–24 | Every taxonomy entry names its check type; code first |
| 6 | No generic metrics (helpfulness, coherence), no embedding similarity (BERTScore, ROUGE), no weighted composite score. Report a **pass-all rate** and drill down per check. | FAQ p.22, p.28–29 | Check schema has no free-form score; report schema is pass/fail per check + pass-all |
| 7 | Eval-driven development: generally **no** — write evaluators for observed errors, not imagined ones. | FAQ p.23 | Taxonomy entries cite a trace id; a new check requires an example |
| 8 | Don't hand off open coding, taxonomy validation, ground-truth labels or root-cause analysis to an LLM. | FAQ p.38–39 | Labels carry an annotator id; agent suggestions are stored as suggestions, never as labels |
| 9 | CI evals are small, curated and mostly deterministic; production sampling is asynchronous and may use judges; keep the two connected. | FAQ p.48–49 | `regression` vs `capability` suites; the factory gate stays deterministic (no judges in the critical path) |
| 10 | Eval cadence is a cost/saturation/value judgment; retire saturated evals. | FAQ p.15, p.49–51 | `evals status` reports saturation per check; retirement is a taxonomy edit |
| 11 | Guardrails (inline, deterministic) are not evaluators (async, judgment); never put a slow judge in the response path. | FAQ p.52–53 | `factory/checks.sh` and the gate stay guardrails; `evals run` is dev-time only |
| 12 | For coding agents: well-specified tasks, stable isolated environments, deterministic graders, **score the reference solution first**, grade the outcome not the path, audit transcripts for leaks. | Anthropic, calltothink, FAQ p.55 | Task schema requires a reference patch, a hidden check, a leak probe and a sandboxed runner (or an explicitly unscored run) |
| 13 | Non-determinism is real: run k trials and report **pass@1** and **pass^k**. | Anthropic | `evals run --trials k` |
| 14 | Start at 20–50 tasks from real failures, not hundreds; read transcripts before trusting scores; saturated suites are regression alarms, not rankings. | Anthropic, calltothink | Benchmark seed set is 10–15 tasks from merged PRs; `evals report` lists every failure for reading |
| 15 | Traces hold sensitive data; redact before logging; let people decide what to share. | FAQ p.18–19 | Trace text never enters git; imports are opt-in per source; the annotation server is localhost-only |
| 16 | Version prompts with the code (Git). | FAQ p.47 | Already true (`agents/*.md`); run metadata records commit SHA and judge version |

Two disagreements worth naming: the FAQ says eval-driven development is generally a
bad idea (p.23), Anthropic recommends it for planned capabilities. This record takes
the FAQ's position: evaluators come from observed failures; capability tasks come from
real merged PRs, not imagined features.

## What is already here, and what is missing

Counts are as of 2026-12-18 (re-derive with `ls factory/jobs`, `python3` over
`job.json`, `find ~/.pi/agent/sessions/--home-nicolas-projects-pi-factory-os-- -name
session.jsonl | wc -l`):

- `factory/jobs/` holds **30** job folders: **26 merged**, **1 rejected** (`009`),
  **3 still in `spec`** (`028`–`030`, started the same day, excluded from every
  historical baseline). The 27 finished jobs have **43** `round-*` directories
  (15 jobs at round 1, 8 at round 2, 4 at round 3) and **26 merged PRs** — the seed
  pool for Phase 3.
- **226** child `session.jsonl` transcripts in the project's session directory, one
  folder per `job.json` `runs[role]` id (`run-N/session.jsonl`), owned by
  `factory/lib`'s session reader (`sessionsDir()` and the `run-*/session.jsonl` glob).
- `job.json` carries the outcome metadata a trace needs: `stage`, `round`,
  `intake.{decision,risk,surfaces}`, `gate`, `reviews`, `egm.spec.passes[].tally`,
  `egm.spec.resolve` (`APPLIED`/`CONTESTED`/`OPEN`/`DECLINED` counts per severity),
  `spawned.*.resolved` models, `cost_usd`, `model_spend`, `started`/`ended`.
- Files to grade: `intake.md`, `spec.md`, `egm/spec-<n>.md`, `egm/spec-resolve.md`,
  `build.md`, `round-N/{checks.md,checks.log,review-*.md}`, `feedback-N.md`, and
  **one `decision.md` at the job root** (written by the approver; 27 of 27 finished
  jobs have one, no round folder does).
- `review-next`, a factory-installed project: 19 job folders (all merged), 220 child
  session files — the second consumer for the Phase 2 gate.

Already satisfied, out of scope: prompts live in Git; `factory/checks.sh` and the gate
are good **guardrails**; `.github/workflows/test.yml` runs `lint`, `format:check` and
`npm test` on push/PR; the spec review and reviewer agents are a process, not a
measured loop. **Not** satisfied, despite what an earlier draft of this record said:
shared formats are not enforced by the gate — that is a proposed, unimplemented
section (`coherence-guards.md` G5), read by agents at most.

| Gap | Today | Consequence |
|---|---|---|
| Failure taxonomy | none | nobody knows the factory's top failure modes as a list with counts |
| Labeled set | none | no way to measure whether a prompt change helped or hurt |
| Quality eval of agent output | the offline tests never call a model | prompts, agents and skills are edited with only a full job run as feedback |
| Judge validation | none | any LLM judge would be trusted on vibes |
| Private benchmark | none | public benchmarks don't measure this repo's conventions |
| Trace viewer | job files on disk; the dashboard lists files | reviewing 226 transcripts means opening JSONL by hand |

## Options

| Option | What it is | Verdict |
|---|---|---|
| **A — inside the factory only** (`job eval ...`, checks in `factory/lib/`, annotation in the React dashboard) | one install, uses the job format directly, no new package | Rejected as the end state: error analysis, trace viewing, labeling, judge validation and a benchmark are not factory-specific, and `pi-factory-os` already splits "package vs the project's own" (`DESIGN.md`, "The package"). Adopted **first** for Phases 0–2 |
| **B — isolated pi package now** (`pi-evals-os` before any error analysis) | one implementation for every project from day one | Rejected as the order: building the package before the loop runs is the classic eval-tooling failure this record names. The **target shape** is kept for the post-Phase-2 extraction |
| **C — contribute to the existing `pi-evals`** | extend wayne930242's package instead of shipping a near-namesake | Rejected: `pi-evals` deliberately stores derived facts only, never transcript text, so its data model excludes the core of error analysis. An adapter to its `exp` runner is the integration point, not a fork |
| **D — `promptfoo` / `inspect_ai`** | general eval runners and graders | Rejected as the system of record: neither gives a human error-analysis loop, a per-project taxonomy or a validated-judge store, and neither reads pi sessions. `promptfoo` could grade YAML task files; the missing half stays missing |
| **E — Phase 0 only** (no tooling) | a matriarch with a notebook and a markdown taxonomy | The baseline to beat: cheap and honest, and the revisit criterion can fall back to it if Phases 1–2 don't earn their keep |

**Recommendation**: Phase 0 → Phase 2 in the factory repo, one Phase 2 gate, then extract
**`pi-evals-os`** and continue with Phases 3–5 there.

## The isolated package (`pi-evals-os`) — target shape, built after the Phase 2 gate

Own repository at `../pi-evals-os`, npm name `pi-evals-os` (free on 2026-12-18). A pi
package like this repo: `package.json` with `pi.extensions` and `pi.skills`,
TypeScript run directly by Node (22.18+, erasable syntax), tests offline.

### Package vs project

Mirrors `DESIGN.md`, "The package":

| Package (installed once) | Project (`/evals-install`) |
|---|---|
| `skills/evals/SKILL.md`, `skills/evals-install/SKILL.md` (and the `prompts/` entry points) | `evals/config.json` — trace sources, judge models, suites, **a required budget cap** |
| `extensions/evals-install.ts` (scaffold + hint), plus the resolved `pi-artifact-forger` for reports | `evals/bin/*`, `evals/lib/*` — byte-identical copies, refreshed on install, like `factory/bin/*` |
| `pi-evals` (`exp` runner) as an optional dependency with a minimum version | `evals/taxonomy.md`, `evals/checks/*`, `evals/judges/*` — the project's own, never overwritten |
| the CLI's scaffolding and validation code | `evals/datasets/*`, `evals/annotations/manifest.jsonl`, `evals/runs/` |

The deterministic scaffolding belongs to the CLI (`evals install`), the judgment to
the `/evals-install` skill (like `/factory-install`): no `install` skill step
duplicates what the CLI can decide. `/factory-install` may call both as an optional
step when the project wants evals beside the factory.

### What lands in a target project (`evals/`)

```
evals/
  config.json          # trace sources, model per judge, budget cap, trials, suites
  bin/evals            # deterministic CLI (sh launcher + TS beside it, like factory/bin/job)
  lib/                 # shared helpers (importers, validation math, store)
  taxonomy.md          # failure modes: definition, Pass/Fail boundary, check type, trace ids
  traces/              # imported normalized traces (gitignored)
  annotations/
    open.jsonl         # open-coding notes: {trace, note, annotator, at} (gitignored)
    labels.jsonl       # full labels with notes (gitignored)
    manifest.jsonl     # committed: {id, check, verdict, split, annotator, at, text_sha256} — no trace text
  checks/              # code assertions: (example, ctx) => {verdict, evidence}
  judges/              # one per judged failure mode: prompt, model, validation record
  datasets/            # suites: example/task ids, splits, hidden tests (task prompts)
  runs/<timestamp>/    # results.jsonl, summary.json, config snapshot (gitignore)
  report.html          # generated narrative (pi-artifact-forger), not a fixed dashboard
```

Committed: `config.json`, `bin/`, `lib/`, `taxonomy.md`, `checks/`, `judges/`,
`datasets/`, `annotations/manifest.jsonl`. Gitignored: `traces/`, `annotations/*.jsonl`
except the manifest, `runs/`. The manifest is what makes a committed judge record
re-checkable: `evals validate` recomputes the split hash, the confusion counts and
TPR/TNR from the manifest, and says that re-deriving them from *text* needs the local
traces.

**Where it sits beside a factory project.** `evals/` is the project's own top-level
directory like `factory/`; nothing in `factory/` reads it. The factory gate never
runs evals and never validates `evals/` — a gate that called a model would stop being
a guardrail (FAQ p.52). If a project has both, `evals/taxonomy.md`,
`evals/checks/`, `evals/judges/` and `evals/config.json` are added to
`factory/config.json`'s `protected_paths` by `/evals-install` (the graded agents have
write tools for them, and the taxonomy is ground truth); the CLI is the only writer
of `evals/runs/` and of `annotations/manifest.jsonl`, like `job` for `job.json`.

**Session reading has one owner.** The importer does not parse
`~/.pi/agent/sessions/.../run-N/session.jsonl` and does not re-derive
`runs[role]` → path: `DESIGN.md` calls that layout undocumented, and `factory/lib`
already owns it. `import factory` consumes `job trace export`, a factory command
(Phase 1) that writes normalized JSONL. The package's `import pi` adapter for
non-factory projects reads sessions with a fixture-pinned parser that **fails loud**
on an unrecognized layout (never a partial trace), skips in-flight jobs (no
`ended`/`stage` not final) and marks a resumed child session as one trace with its
`run-N` segments.

### Pieces

| Piece | Shape | Job |
|---|---|---|
| CLI `evals/bin/evals` | deterministic TS + `sh` launcher | `trace import|list|show`, `annotate`, `run [--suite] [--trials k]`, `validate <judge>`, `report`, `status`, `check add`, `install`. Reflections and storage; no hidden model calls except `run --judges` / `validate` under the budget cap |
| Trace importers | adapters | `factory` (reads `job trace export` JSONL), `pi` (sessions, opt-in, redaction on import), JSONL escape hatch |
| Annotation UI | **a single local served HTML page, no build step** | The FAQ's "single most impactful investment" (p.40): render the trace in its domain form (conversation, tool calls collapsed, job files), keyboard navigation, progress ("45 of 100"), filters and clusters, Pass/Fail per failure mode + note, writes to `annotations/*.jsonl`. Bound to 127.0.0.1 only, ephemeral port, a per-session token in the URL, no cloud, no auth |
| Skill `/evals` | interactive skill, maintainer at the gates | Guided loop: sample → open code (manual first) → axial code → pick check type → collect labels → validate judge → run suite → report. Enforces the gates in the rules table |
| Skill `/evals-install` + extension | same shape as `/factory-install` | Detects trace sources, runs the CLI scaffolding, writes the `AGENTS.md` section, verification, commit |
| `extensions/evals.ts` | **not built yet** | Deferred until a reason exists to run inside a live pi session; `/evals flag` is a CLI call on a session id or a marker file until then |
| Report | `evals report` → HTML via `pi-artifact-forger` | The script renders the facts (pass-all rate, per-check rates, cost, trials, saturation) and validates the page; the prose is written by a model agent (`forger`-style, one file), never typed by the script. `pi-artifact-forger` is an optional dependency resolved the way `/factory-install` resolves its contract; the report is off with a warning when absent |

**The annotation UI decision.** Single served HTML + the CLI's tiny Node HTTP server,
no build: the page is a short-lived local tool that must work in any project without
the factory's dashboard, its React/TanStack build, its committed bundle or its gate
check. Rejected: reusing `dashboard/` (couples the package to the factory's stack and
build) and adding a third frontend build. The generated report uses
`pi-artifact-forger` instead of hand-written CSS, as the factory's reports do.

**`pi-evals exp` boundary.** Minimum version `0.14.0`; a contract check at startup
(its `suite.json`/task layout and CLI shape) fails loud on drift; the version used is
recorded in `runs/<ts>/summary.json` beside the commit SHA and judge versions.

### Runner rules

**One check interface**, pinned here so Phases 1–3 do not invent three:

```ts
type Verdict = { verdict: "pass" | "fail"; evidence: string };
type Example =
  | { kind: "trace"; id: string; messages: Message[]; files: Record<string, string>; outcome: Outcome }
  | { kind: "job"; id: string; dir: string; job: JobJson; files: Record<string, string> }
  | { kind: "task"; id: string; trial: TrialRecord };
type Check = (example: Example, ctx: CheckCtx) => Verdict | Promise<Verdict>;
```

- A **code assertion** is a `Check` over `job` or `trace`: pure, offline, returns
  pass/fail plus the evidence line it cites.
- An **LLM judge** is a `Check` over the minimal slice of a `trace` its failure mode
  needs (not the whole transcript, FAQ p.30), binary only, one failure mode per judge.
- A **benchmark grader** is a `Check` over `task`: it runs the hidden tests in the
  trial's sandbox and maps exit code + fail-to-pass tests to pass/fail, outcome only.
- A **suite** is a list of examples plus the checks that apply; the report is
  pass/fail per check and **pass-all** over the suite. No weighted composite (FAQ p.22).
- Each run records commit SHA, model routing, judge versions, `pi-evals` version and
  the config snapshot; two scores are only compared when those are known.
- `evals validate` applies rule 4 above and refuses to mark a judge validated
  otherwise; the judge record stores TPR/TNR on the untouched test split, the model,
  the date, and the split hash from `annotations/manifest.jsonl`.
- A hard budget cap (`budget.max_usd` or `budget.max_tokens`) is **required** in
  `evals/config.json` before any model call; absent, `run --judges`/`validate`/`exp`
  refuses to spend. A judge that saturates is reported by `status` as a retirement
  candidate.

## The factory as first consumer

Phases 0–2 run in the factory repo (`../pi-factory-os`) with no package; the Phase 2 gate decides extraction.

### Phase 0 — error analysis by hand (0.5–1 day)

Take 30–50 traces from the 27 finished jobs: recent merged jobs, the rejected `009`,
and the 12 jobs that needed a second or third round. Read the stage files and the
child transcript; write an open note ("what would make a user of this job unhappy?")
without root-causing. After 30 notes alone, axial-code them into a failure taxonomy
with definitions, a Pass/Fail boundary per mode, and counts.

Deliverable: `docs/designs/egm/evals/failure-taxonomy.md`. Seed candidates already
visible in the job folders and design docs (to be confirmed or dropped, not assumed):
spec invents requirements the issue did not ask for; spec review passes a Major the
builder then trips over; builder changes files it never named in `build.md`; reviewer
passes a round with no cited evidence; approver misses a protected-path edit; rework
rounds spent on the same finding; cost/time outliers for small issues.

Acceptance: ≥5 failure modes, each with a count, a definition, 2+ trace ids, and a
first guess at the cheapest check (code assertion vs. judgment).

### Phase 1 — local substrate in the factory repo (1–2 days)

Add `job trace export` to `factory/lib` (the single reader of the session layout):
one normalized JSONL record per finished job role, with the stage files, the `job.json`
outcome fields and the child session path. Write the local export to
`factory/evals/traces/` (gitignored) and stand up the no-build annotation page
(`evals/` prototype in the factory repo: the HTML, the tiny server, the JSONL stores, the
manifest writer). Import the Phase 0 traces, record the notes and labels.

Acceptance: `job trace export <job-id>` runs offline over a finished job and over a
fixture captured from a real session tree; an unrecognized layout fails loud; an
in-flight job is skipped with a message; 30 traces are reviewable in under an hour with
keyboard only; labels round-trip to `annotations/labels.jsonl` and
`annotations/manifest.jsonl`; offline tests cover the exporter, the label store and
the validation math on fixtures.

### Phase 2 — static checks over factory artifacts (1–2 days)

Five to ten deterministic checks from the taxonomy, pure functions over a job folder
(no model), for example:

- every path in the job's final diff appears in `build.md`, and every path `build.md`
  names exists in the diff;
- every reviewer verdict in `round-N/review-*.md` cites a `file:line`;
- `decision.md` exists once at the job root for every finished job (not per round);
- protected paths (`factory/checks.sh`, `factory/config.json`, `factory/project.md`)
  are touched only when `decision.md` records an approver escalation;
- `egm.spec.passes[].tally` matches the `egm/spec-<n>.md` header, and
  `egm.spec.resolve` counts match `egm/spec-resolve.md`;
- `spec.md` has an out-of-scope section.

Run them over the 27 finished jobs (skip the 3 in-flight) to record the baseline.

Acceptance: checks are pure functions tested on fixtures; a prototype
`npm run evals:static` prints per-check and pass-all rates; the baseline is recorded
in the Phase 2 note under `docs/designs/egm/evals/`.

### Gate after Phase 2 — keep or extract

Compare against the revisit criterion: do `review-next` (the second-consumer test:
`job trace export` is in its installed copy after a factory sync) and the maintainer
still want the annotation loop, judge validation and a benchmark as a shared tool?

- **Yes** → Phase 3a: scaffold `../pi-evals-os` by moving the CLI, importer, page,
  stores and validation math out of the prototype; add `/evals-install`. The factory
  keeps the `evals/` scaffold and its checks; `review-next` installs it next.
- **No** → fold the prototype into `factory/` and stop here.

### Phase 3 — private benchmark from merged PRs

Build the coding-agent task set from the factory repo's 26 merged PRs (start with 10–15):
prompt = the issue body plus acceptance criteria for hidden-test details the agent
cannot discover; base = parent commit; hidden tests = the test files changed by the PR
plus the existing suite; reference = the merge commit. Verify **base fails and the
reference passes 3/3**; drop tasks that only fail at compile time or whose tests pass
on base.

One runner for the pilot: `pi-evals exp` when Docker is present (the sandboxed path);
otherwise the factory's existing worktree-plus-gate path, and those trials are marked
**degraded and unscored** — no reported `pass@1`/`pass^k` from a runner that shares
the host network, filesystem and repository history. No generic worktree sandbox
runner is built for arbitrary projects. Sandboxed trials: clean copy of the base tree,
future git history removed, no network, no access to hidden tests or the original
repo; probe the sandbox before the first trial; audit transcripts for `git log --all`,
`reflog`, `curl`, the repo path. Grade outcome only (fail-to-pass and no regressions).

Acceptance: 10 verified tasks; reference 3/3 on each; one pilot (one task × 3 trials
first, under the budget cap) of the factory's builder or the whole factory; pass@1,
pass^k, cost, rounds and minutes recorded; every failure read before counting.

### Phase 4 — judges, only for what needs judgment

For each taxonomy mode that persists and needs judgment, one binary judge over the
minimal trace slice, strongest model first. Collect 100–200 labels (reuse Phase 0's
where they match), split 10–20 / 40–45 / 40–45, iterate on disagreements, then measure
TPR/TNR on the untouched test split and record it with the manifest hash. A mode with
fewer than 100 available examples (e.g. "approver misses a protected-path edit" —
about 30 occurrences in the finished corpus) gets **no judge**: it stays a code
assertion or a manual audit. Re-check labels when the definition or the judge model
changes.

Acceptance per judge: record in `judges/<name>.json`; reproducible TPR/TNR from the
manifest; agreed threshold; a re-label date.

### Phase 5 — suites, cadence, triggers, reports

- `factory-static`: the Phase 2 checks over a fixed example set. Deterministic, so it
  runs in CI — a step in `.github/workflows/test.yml` (or a sibling workflow) after
  `npm test`, and offline in `npm run evals:static`.
- `factory-regression`: the validated judges over the labeled set. Model-backed, so
  it never runs in `checks.sh` or in a `/factory` job. Trigger: a local
  `npm run evals:regression` (or `evals run --suite factory-regression`) when a diff
  touches `agents/`, `skills/`, `prompts/`, `extensions/`, `templates/factory/` or
  `factory/lib/`; the trigger surface is a line printed by `job sync`/the factory
  skill and the PR checklist, since CI has no model budget configured for it.
- `factory-capability`: the PR benchmark, run weekly or on model changes; saturation
  review every cycle.
- `evals report` writes the narrative artifact; DESIGN.md and this record are updated
  after the first pass.

### Phase 6 — documentation

Fold the landed pieces into `DESIGN.md`'s Pieces table, README and the `evals`
section of this record; the drift method after implementation.

### Total

Phase 0–2 is about one week, no model spend, and yields a taxonomy, a viewer, static
checks and baselines. Phase 3 is the expensive part (model runs under a cap); Phase 4
is the slow part (human labels).

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Raw transcripts at rest include shell output, secrets or another project's data | Trace text stays under a gitignored dir (`factory/evals/traces/`, `evals/traces/`) with mode 0600; redaction runs **on import** (not "on export") with patterns for tokens/keys/paths, reviewed against a planted-secret fixture (the `pi-evals` test is the model); the trace dir is excluded from the factory worktree's view |
| The annotation server is a local file-reader with no auth | Bind 127.0.0.1 only, ephemeral port, per-session random token in the URL, refuses non-localhost `Host` headers; serves only the imported traces; one-click stop; no cloud, no write path except the annotation files |
| Cross-project traces mixed in one store | One `evals/` store per project; importing another project's sessions requires naming that project explicitly; `review-next` has its own `evals/` |
| Judge drift: a model or prompt change silently moves agreement | Judge record pins model, prompt hash, date and test TPR/TNR; re-validation required when the definition or model changes; `evals status` flags stale test dates |
| Importer fragility (`session.jsonl` layout is undocumented) | One reader owned by `factory/lib` behind `job trace export`; fixture from a real session tree; fail loud on unknown layout; in-flight jobs skipped; the package adapter version-pins pi if it reads sessions directly |
| Sandbox leak or degraded runner inflating scores | `pass@1`/`pass^k` only from the sandboxed path; worktree trials marked degraded/unscored; pre-trial probe; transcript audit for history/network commands |
| Cost overrun | A required budget cap in `evals/config.json`; absent cap refuses to spend; pilot is one task × 3 trials; `runs/<ts>/summary.json` totals cost per run; the cap is a prerequisite for Phase 3 and Phase 4 |
| Label store missing or tampered with | Committed `annotations/manifest.jsonl` with per-example text hash; `evals validate` recomputes from it; labels carry annotator ids; agent output is never written as a label |
| Maintenance burden of a second repository | Extraction is gated after Phase 2; revisit criterion; no package until a second consumer asks; code contracts checked (`pi-evals exp` version floor, artifact-forger resolution) |
| Bug in the graders themselves (calltothink's three failures) | Score the reference first; treat nonzero exit / empty diff as infra failure until read; read every failure before counting; grader fixes recorded in `runs/` |

## Cost

Measured inputs already in the repo (`docs/plans/07-session-token-economics.md`,
cached token counts): a builder run ≈ 25M tokens, a reviewer ≈ 0.6M, a whole
`/factory run` in `review-next` ≈ 470M tokens over 91 child runs.

Order of magnitude:

- **Benchmark (Phase 3)**: 10–15 tasks × 3 trials = 30–45 trials. Builder-only:
  ~0.75–1.1B tokens plus the suite runs; the full factory is several times that. A
  one-task × 3-trial pilot is ≈ 75M tokens builder-only — affordable, and the reason
  to start there.
- **Judge validation (Phase 4)**: 100–200 judge calls over a small trace slice
  (5–20k tokens each) ≈ 1–4M tokens per validation on the strongest model, plus
  re-validation after definition/model changes.
- **Labels**: human time, the largest real cost — the FAQ's honest figure is
  60–80% of eval effort spent looking at data (p.7).

The cap is specified and enforced by the tooling; the number itself stays open until
the first pilot (still open below).

## What is deliberately not built

| Not taken | Why |
|---|---|
| Generic metrics (helpfulness, coherence, hallucination score) or a rubric marketplace | FAQ p.28–29: false confidence, attention pulled from the failures that matter |
| Embedding similarity / BERTScore / ROUGE as quality measures | FAQ p.29; only useful as retrieval/exploration signals |
| A single weighted composite score | FAQ p.22; hides which check changed |
| Eval-driven development as the default | FAQ p.23; evaluators come from observed errors |
| Automated prompt optimization (GEPA et al.) before validated evals | FAQ p.24, p.39: hill-climbs the wrong target; read data first |
| LLM judges in the synchronous path, in `factory/checks.sh`, or in the factory gate | FAQ p.52–53; the gate stays deterministic and offline |
| Vendored eval SaaS (LangSmith/Arize/Braintrust) as the system of record | FAQ p.44–46; the gaps are the value; local JSONL keeps traces private |
| Outsourcing annotation | FAQ p.35–37: breaks the learn-the-failure loop |
| Unstructured "generate 50 test queries" synthetic sets | FAQ p.16–17: structured dimension tuples only, and never to estimate production frequency |
| A fixed dashboard as the main deliverable | FAQ p.22: narrative + drilldown beats a wall of charts |
| Re-implementing session capture, or a second session-layout reader | pi already writes `session.jsonl`; `factory/lib` owns the layout |
| A generic worktree sandbox runner for arbitrary projects | The factory's existing worktree path is the degraded pilot runner; `pi-evals exp` is the sandboxed one |
| Reusing the factory's React dashboard for annotation, or a third frontend build | A served HTML with no build must work in any project; the dashboard couples the package to the factory |
| A live-session pi extension in Phase 1 | `/evals flag` is a CLI call or marker file until an in-session reason exists |
| Extracting `pi-evals-os` before Phase 2 | The gate after Phase 2 decides it; the revisit criterion can fold it into `factory/` |
| Extending `pi-evals` upstream instead of a separate package | It never stores trace text by design; `exp` is integrated through the adapter only |

## Decisions (2026-12-18)

1. **Name and home.** `pi-evals-os`, its own repository at `../pi-evals-os` (npm
   name free), created at the Phase 2 gate — not before. Installed standalone or
   optionally by `/factory-install`.
2. **Benchmark runner.** `pi-evals exp` (min 0.14.0, contract-checked) behind an
   adapter when Docker is present; the factory's existing worktree-plus-gate path is
   the pilot fallback, marked degraded and unscored.
3. **First trace scope.** `pi-factory-os` first; `review-next` is the second-consumer
   test at the Phase 2 gate, not a Phase 1 dependency.
4. **Benevolent dictator.** The maintainer (the user) owns the failure taxonomy,
   definitions and ground-truth labels. Agent suggestions are suggestions, never
   labels.

Still open: the numeric cost ceiling per eval run and per benchmark trial (the
mechanism — a required cap in `config.json` — is decided; the figure is set before the
first spend), and the judge model set.

## Sources

- `../evals-faq.pdf` relative to this repo's root (local copy) and <https://hamel.dev/blog/posts/evals-faq/> —
  *AI Evals: Everything You Need to Know*; pages cited inline.
- <https://hamel.dev/blog/posts/evals/> — *Your AI Product Needs Evals*.
- <https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents> — *Demystifying evals for AI agents*.
- <https://calltothink.com/blog/private-agent-eval-git-history/> — private coding-agent eval from git history.
- <https://github.com/wayne930242/pi-evals> — adjacent pi package (process telemetry + `exp` sandbox runner).
- <https://github.com/promptfoo/promptfoo>, <https://github.com/UKGovernmentBEIS/inspect_ai> — general eval runners reviewed for reuse.
- `docs/plans/07-session-token-economics.md`, `docs/designs/coherence-guards.md` —
  local cost and guardrail facts cited above.
