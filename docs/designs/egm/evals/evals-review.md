# Goldfish Review Report

- Target: /home/nicolas/projects/pi-factory-os/docs/designs/evals.md
- Range: full file
- Mode: review
- Date: 2026-12-18T13:14:40.430Z
- Reviewers:
  - zoom_out (ok, 29 tool calls) (retried once after a rate limit) (standard: zoom-out-standard) — Usage: 18 calls, 47222 in, 489216 cache, 13749 out, 82 s, model nan/deepseek-v4-flash
  - design_critic (ok, 18 tool calls) (retried once after a rate limit) (standard: feature-spec-standard) — Usage: 13 calls, 33523 in, 247808 cache, 12821 out, 77 s, model nan/deepseek-v4-flash
  - codebase_details (ok, 40 tool calls, cap reached) (retried once after a rate limit) — Usage: 22 calls, 81044 in, 1211008 cache, 19064 out, 110 s, model nan/deepseek-v4-flash

## zoom_out (ok, 29 tool calls, retried once after a rate limit)

Severity: Major
Scope: Whole document — title, "Options"/Recommendation (94–133), "The isolated package (`pi-evals-os`)" (134–188), "Decisions" #1 (301–303)
Description: The root problem named in the doc is the factory's own blind spot — "the offline tests never call a model", so `agents/`, `skills/`, `prompts/` are edited with only a full job run as feedback, and nobody has the factory's failure modes as a counted list. The answer given is a new standalone product: its own repository and npm name, a CLI with ~9 subcommands, two skills, two extensions, a local annotation server + page, an installer, validated judges, a dataset format, and a second consumer project. That packaging decision is taken before any error analysis has run and is justified only by speculative reuse ("the loop is not factory-specific — every project with a coding agent needs the same loop"; "any of the other projects on this machine can use it").
Rationale: This is the exact failure the document itself names as "the classic failure of eval tooling (a platform built before anyone did error analysis)" — the mitigation offered is only that the *code* waits for Phase 0, not the structural decision. The simplest path that solves the stated problem now is Phases 0 and 2 in this repo: a hand-written taxonomy (already planned, zero code) plus a handful of offline checks over `factory/jobs/` living beside the existing offline suite (`tests/`, `factory/lib/`), reported with the `job summary`/report machinery already here. That yields the baseline rates and the taxonomy for both the factory and `review-next` (which is a factory install — `import factory` covers it). Decide the package split as a separate design doc *after* Phase 2 shows the loop's shape and a second project actually demands it; promoting scripts into a package later is mechanical, building the package first is not reversible structure.

Severity: Major
Scope: "Pieces" table (162–172), "Runner rules" (174–187), "What lands in a target project" (140–160), Phase 2 (223–235), Phase 3 (236–252)
Description: The package's central abstraction is defined three incompatible ways. `evals/checks/` is "code assertions, one file per check: (trace) => pass|fail + evidence"; Phase 2's checks are "pure functions over a job folder"; Phase 3 grades a benchmark task by running hidden tests in a sandbox; and the runner rules say a suite is "a list of examples (trace ids or benchmark tasks) plus its checks" with a report schema of "pass/fail per check + pass-all". No single sentence defines what an example is, what a check receives, or what a check returns across those three kinds.
Rationale: This is the one interface the whole package is built on (importer → annotation → checks → judges → suites → report), and the design leaves it implied per phase. Pin it once at the top of "Runner rules": e.g. a check is `(example, context) => {verdict: pass|fail, evidence}` where `example` is a normalized trace record proof to a job folder or a task run, and say how each of the three kinds resolves into that. Without it, Phase 1's `checks/` schema will be designed against traces and Phase 2/3 will bolt on two new shapes.

Severity: Major
Scope: "Pieces" — Annotation UI row (167), Phase 1 (212–222)
Description: The component the doc calls "the FAQ's 'single most impactful investment'" has its architecture left open: "React/Vite if reused from the dashboard, otherwise a single served HTML". No decision, no reuse check, and Phase 1 budgets 3–5 days for it.
Rationale: This repo already contains the pieces the choice should be made against: a local server with a port convention (`factory/bin/dashboard`, `config.json` `ports: {base, step}`), a React + shadcn/ui/Tailwind app under `dashboard/` with a committed bundle and a build the gate verifies, and pi-artifact-forger's design system already used for every generated page. A design doc must pick one and say why — either reuse the dashboard's server and shell (and its design system) or state explicitly that the annotation page is a single served HTML with no build, and record what is rejected and why. Leaving it to the implementer at Phase 1 is how a third frontend stack ends up in the repo.

Severity: Major
Scope: "Pieces" — Trace importer row (168), Phase 1 (212–222), "What is already here" (63–68)
Description: `import factory` and `import pi` promise to read `~/.pi/agent/sessions/.../<run id>/run-N/session.jsonl` plus `job.json` inside a *separate* package, while `factory/lib/cost.ts` (`sessionsDir()`, glob `*/**/run-*/session.jsonl`) and `lib/usage.ts` already own that layout — and `DESIGN.md` states plainly that "the session layout isn't a documented interface, so a pi or pi-subagents update could break this".
Rationale: The design says "no re-implementing session capture" but silently re-implements session *reading*, doubling the fragile knowledge in two codebases that will drift the first time pi-subagents changes its folder shape. Reuse instead: give the factory one reader it already needs internally (a `job trace export` / `job show`-style JSONL of the job's files, run ids, outcome metadata and child session paths) and have the importer consume that; if the package must read sessions directly, share the one parsing module rather than writing a second one.

Severity: Major
Scope: Rule 4 (42), "Runner rules" (181–184), Phase 4 (253–264), Phase 5 (265–275)
Description: The label volume the design requires has no source in the corpus it describes. Rule 4 and `evals validate` demand 100–200 labeled examples per judged failure mode, split (10–20 / 40–45 / 40–45) with "≥30 pass and ≥30 fail labels in dev and in test", while the corpus is quoted as 27–30 jobs and 43 rounds, and Phase 5 speaks of "validated judges over a fixed 100-example set".
Rationale: Either the unit of an "example" is per stage / per round (then say so and do the arithmetic: ~30 jobs × ~5 stages, 43 review rounds, ~210 child sessions — still thin for 100–200 per mode, and a failure mode like "approver misses a protected-path edit" has ~30 occurrences total), or the floor is infeasible and Phase 4's acceptance can never be met. Reconcile the three numbers (100–200, 40–45 per split, 30+30, "100-example set") into one requirement and state what a failure mode with fewer examples does (capability mode vs. no judge at all).

Severity: Major
Scope: "What lands in a target project (`evals/`)" (140–160), "Decisions" #1 (301–303)
Description: The placement and ownership of `evals/` inside a factory project is unspecified. `DESIGN.md`'s split is "package vs. `factory/`" and `factory/` is refreshed by `/factory-install`; `evals/` is a new top-level project directory the doc never connects to that convention: whether `/factory-install` creates it, whether `evals/config.json` is refreshed or kept, whether the committed `taxonomy.md` and `checks/` join `protected_paths` (today only `factory/checks.sh`, `config.json`, `project.md`), and whether the factory's gate validates `evals/` at all.
Rationale: The ground truth of the eval loop sits in `evals/taxonomy.md`, `evals/checks/` and `evals/judges/` — files the *graded agents* have write tools for. Pattern consistency with the factory's protected-path rule ("a branch that edits the project's review notes must fail the gate") says the taxonomy and check definitions are protected too. Say where `evals/` sits relative to `factory/`, who writes it (CLI only, like `job` for `job.json`), and what the gate/`protected_paths`/install do with it.

Severity: Major
Scope: "Decisions" #2 (304–307), Phase 3 (236–252), "What is deliberately not built" (297)
Description: Two benchmark runners are specified before a single pilot run — a `pi-evals exp` adapter "when Docker is available" and a "worktree runner" fallback — and neither reuses the thing this repo already has for exactly that job: the factory's own git-worktree-per-job plus gate ran a builder in a clean tree of the base commit 26 times.
Rationale: YAGNI. Phase 3's acceptance is literally "one pilot run of the factory's builder". Start with one runner (the factory's existing worktree path, or `exp` if Docker is present on this machine), record what the pilot actually needed, and add the second only when the pilot hits the missing-dependency case. Writing a generic worktree sandbox runner for arbitrary projects is the largest piece of new infrastructure in the doc and nothing yet demands it.

Severity: Nit
Scope: "Decisions" #3 (308–311)
Description: `review-next` is pulled in as a second trace source in Phase 1 "to prove the 'any project' claim early".
Rationale: The only proven claim in Phase 1 is that the factory's own loop can be run at all. A second install spends scarce Phase 1 days on generality for a consumer whose needs are unknown; keep it as a Phase 2 or later check once the factory taxonomy exists.

Severity: Nit
Scope: "Pieces" — Extension `extensions/evals.ts` row (170); Phase 1 (212–222)
Description: A pi extension with `/evals flag` and `/evals status` is specified as a command surface for work the CLI (`evals trace import|list|show`, `evals status`) already does, and its "reads existing session files" duplicates the importer's reader again.
Rationale: YAGNI on the surface: `evals status` is already a CLI command, and "flag this session for review" is one CLI call or a marker file. Add the extension when there is a reason it must run inside a live pi session; shipping a second entry point in Phase 1 means two surfaces to keep in step.

Severity: Nit
Scope: "What is already here, and what is missing" (61–68), Phase 0 (193–211)
Description: The corpus counts are stale and internally contradictory: "27 job folders (26 merged, 1 rejected)" followed by "The 27 merged PRs are ready-made benchmark tasks"; the tree actually holds 30 job folders (26 merged, 1 rejected, 3 at `intake`), 12 jobs have a `round-2/` directory (not "8 jobs needed a second round") and 4 reach round 3.
Rationale: Phase 0's sampling plan and Phase 3's seed set are sized from these numbers, and "26 merged, 1 rejected" cannot also be "27 merged PRs". Re-derive them (or label them "as of 2026-12-18") so the benchmark seed count and the rejected-job inclusion are unambiguous.

Severity: Nit
Scope: "What lands in a target project (`evals/`)" (140–160) — committed vs. gitignored split
Description: `annotations/` (open codes and human labels) is gitignored with `traces/` and `runs/`, while `judges/<name>.json` is committed with its TPR/TNR validation record.
Rationale: Human labels are not the sensitive trace text — the trace text is, and it is already kept out of git — yet the label file is the ground truth every committed judge record is measured against. Without the labels a committed judge cannot be re-validated or its record reproduced after a clean checkout. Either commit `annotations/` (it holds ids, verdicts, notes and an annotator id, no transcript text) or state that judge records carry their own hashed label set and are reproducible without the label store.

## design_critic (ok, 18 tool calls, retried once after a rate limit)

Severity: Blocker
Scope: whole document (lines 1–333; no Risks & Mitigations section; scattered cons at 100–113, 128–130, 244–246, 314–316)
Description: The standard requires the spec to explicitly call out its own constraints — failure modes, security implications, scalability limits, and their mitigations. This document has a non-goals table ("What is deliberately not built", 282–297) and an open-items note, but no risk analysis: nothing on the sensitivity of transcripts held at rest under `evals/traces/` (line 53 defers redaction to "on export", so the local store and the annotation UI work on raw session text that includes shell output), nothing on the annotation server (`no cloud, no auth`, line 169) having no stated bind address, exposure of another project's traces (`review-next`, line 307) or label-file integrity, nothing on storage/render limits for 200+ child transcripts, and no failure-mode analysis for the benchmark sandbox, the judge lifecycle, or the importer.
Rationale: A fresh engineer cannot see what this design risks. Add a Risks & Mitigations section: trace-data handling (at-rest scope, localhost-only bind, redaction point, cross-project consent), sandbox leak risk, judge drift/revalidation, importer fragility, per-run cost overrun, and the maintenance burden of a second repository/package — each with a concrete mitigation.

Severity: Major
Scope: Phases 3–4 (lines 236–262) and "Still open" (lines 314–316)
Description: The only phases that spend money have no cost estimate, and the design explicitly defers "the cost ceiling per eval run and per benchmark trial". The repo already holds measured figures this doc could use (`DESIGN.md`: builders averaged 25M tokens per run, an orchestrator re-sending a 329k context 677 times; `docs/plans/07-session-token-economics.md`; `job.json` `cost_usd`/`model_spend` across the 27 merged jobs), yet the doc only writes "~$ and hours" (line 90).
Rationale: 10–15 tasks × 3 trials × (builder or whole factory), plus judge validation over 100–200 examples on "strongest model first", is an unbounded spend the maintainer cannot approve. Add an order-of-magnitude estimate per benchmark trial and per judge validation derived from the measured job costs, and state that a hard budget cap exists in `evals/config.json` before Phase 3's pilot and Phase 4's first judge; the "decide when it spends money" deferral is not a limit.

Severity: Major
Scope: Rules table line 42; Runner rules lines 183–185; Phase 4 lines 253–262; Phase 5 line 267
Description: The label-count arithmetic contradicts itself three ways. Line 42: 100–200 examples split 10–20 / 40–45 / 40–45 (sums to 90–110, not 100–200). Line 183: `evals validate` requires "≥30 pass and ≥30 fail labels in dev and in test" — at least 60 labels per split and 120 total, which no 40–45 split can hold. Line 267: the regression suite is a "fixed 100-example set" that contains the validated judges.
Rationale: These numbers define the gate the tooling enforces and the human effort Phase 4 costs; an engineer implementing `evals validate` or planning the labeling session cannot satisfy all three. Reconcile once: total label count per judged mode, split sizes, and the exact `evals validate` threshold, and make Phase 4 and Phase 5 use the same numbers.

Severity: Major
Scope: "What lands in a target project" lines 145–160
Description: `judges/` (with the TPR/TNR validation record) and `datasets/` are committed, but `annotations/` (the ground-truth labels) and `traces/` are gitignored. The test-set TPR/TNR and split hash recorded in `judges/<name>.json` therefore cannot be re-derived by a second person, a fresh session, or a later re-label date.
Rationale: Rule 3 exists to stop judges being "trusted on vibes"; committing only the verdict makes the trusted artifact an unfalsifiable claim. Commit a label manifest (ids, split, verdict, annotator, timestamp, and a hash of the text — no trace text) so `evals validate` recomputes the split hash and TPR/TNR from the repository, and say explicitly that the numbers are only re-verifiable where the traces exist.

Severity: Major
Scope: Options lines 128–130; Phase 3 lines 244–246; Decisions line 305–306
Description: Phase 3 demands a clean copy of the base tree with future git history removed, no network, and no access to the hidden tests or the original repo, with a pre-trial sandbox probe and a transcript leak audit. The fallback "worktree runner where Docker is absent" shares the host filesystem, the network, the repository's git history and the hidden tests themselves, so every one of those guarantees is void in the fallback and the doc never says so.
Rationale: A suite that silently degrades from sandboxed to unscored produces inflated pass rates and leak-contaminated benchmarks. Define what the worktree runner does and does not guarantee, mark its trials as degraded and not comparable to sandboxed ones, and either require Docker for any reported `pass@1`/`pass^k` or restrict the worktree runner to unscored development runs.

Severity: Major
Scope: Lines 65–68; Pieces line 167
Description: The importer (`import factory`, `import pi`) builds on the `~/.pi/agent/sessions/<project>/<run id>/run-N/session.jsonl` layout and on the `job.json` `runs[role]` mapping, but `DESIGN.md` states plainly that "The session layout isn't a documented interface, so a pi or pi-subagents update could break this." Here that fragility is inherited with no mitigation and no mention of live jobs whose session file is still being written.
Rationale: The substrate of Phases 0–3 (trace → job attribution) can break on a pi upgrade with no diagnostic. Add it to the risk section, and to Phase 1 acceptance: a fixture captured from a real session tree, an explicit fail-loud error when the layout is unrecognized, and a stated behaviour for in-flight jobs.

Severity: Major
Scope: Phase 5 lines 267–271
Description: `factory-regression` is specified to "run when a PR changes `agents/`, `skills/`, `prompts/` or `factory/lib/`" while `DESIGN.md` states "Nothing runs in GitHub Actions or on a schedule: the factory runs on your machine, on your model plan, when you start it." No mechanism, owner or reminder is named for that trigger, and the suite is explicitly kept out of `factory/checks.sh` and out of `/factory run`.
Rationale: A suite whose trigger does not exist never runs, and the prompt-change feedback loop (the main motivation, gap table line 87) stays unclosed. Name the trigger — e.g. `job sync`/the skill prints "run factory-regression" when `git diff --name-only` touches those paths, plus a step in the documented manual checklist — and state that the deterministic halves stay runnable offline for `npm test`.

Severity: Major
Scope: Lines 65–68 and 76
Description: The evidence baseline is stale and self-contradictory. Line 65 says "27 job folders under `factory/jobs/` (26 merged, 1 rejected)"; the directory today holds 30 folders (`001`–`030`): 27 merged, 1 rejected (`009`), and 2 still at stage `spec` (`028`, `029`). Line 76 then says "The 27 merged PRs". The other counts (`43 round-*` directories, `210` child transcripts, "8 jobs needed a second round, 4 needed a third", `review-next` 19 folders / 220 transcripts) are similarly undated snapshots.
Rationale: Phase 0's sampling and Phase 3's "start with 10–15" derive from these numbers, and a reader cannot tell an in-flight job (whose trace is half-written) from a merged one. Re-derive the counts, date them, note which jobs are excluded and why, and name the command that reproduces each figure.

Severity: Major
Scope: Layout tree lines 142–160; Pieces table lines 164–172; "isolated package" lines 134–138
Description: The CLI is placed at `evals/bin/evals` "like `factory/bin/job`" (i.e. inside the target project's `evals/`, line 166) but the target-project tree has no `bin/` entry at all, and it is unspecified what the package owns versus what `/evals-install` copies into a project, what an upgrade refreshes, and what it refuses to overwrite — the factory's own answer is spelled out in `DESIGN.md` ("The package": `factory/bin/*` refreshed, `config.json`/`checks.sh`/`project.md` kept, version in `factory/VERSION`). Additionally the CLI exposes an `install` subcommand overlapping the `/evals-install` skill + extension without saying which one scaffolds and which one adapts.
Rationale: Without the package-vs-project split, `/evals-install` and its upgrader are unimplementable and two projects will diverge. Add a package/project table for `pi-evals-os` mirroring `DESIGN.md`, place `bin/` in the tree, and assign the deterministic scaffolding to the CLI and the judgment to the skill.

Severity: Major
Scope: Whole document (no goals/success-metrics section; acceptance per phase at 208–210, 219–221, 231–234, 249–251, 262)
Description: Per-phase acceptance checks that artifacts exist (a taxonomy, a viewer, a check run, 10 tasks, a validation record) but the document never states a measurable outcome the eval loop must deliver, nor a criterion for whether `pi-evals-os` earns its maintenance as a second repository and package.
Rationale: The core principle requires a reader to confirm the design's value, and the audit standard asks for success metrics. Add measurable targets (e.g. prompt change validated in under N minutes for under $M; 30 traces reviewed in under an hour replacing JSONL by hand; the specific decisions the loop must serve) and a revisit criterion (e.g. if after Phase 3 the factory's own PR gate does not cite a regression run, drop the package or fold the loop into `factory/`).

Severity: Nit
Scope: Options lines 94–133; Sources line 30
Description: The Alternatives section evaluates only A (inside the factory) and B (isolated package), plus pi-evals as "complementary". There is no rejected alternative for extending or contributing to `pi-evals` upstream instead of shipping a near-namesake `pi-evals-os`, no alternative row for `promptfoo`/`inspect_ai` (their rejection rationale sits in Sources, line 30), and no null option ("do Phase 0 only").
Rationale: The standard's mandatory-alternatives rule asks that every viable path be listed with a reason for rejection. Two of the three missing ones already have the rationale in the document — move or repeat it under Options so the rejection is part of the trade-off record.

Severity: Nit
Scope: Lines 16 and 320
Description: Both citations point at `../evals-faq.pdf`, which resolves to `docs/evals-faq.pdf`; no such file exists in the repo (docs/ holds `designs/` and `plans/`). Every page citation (p.6, p.12–14, p.26–27, …) therefore points at a file a fresh reader cannot open.
Rationale: Page-pinned claims are only checkable if the artifact is reachable. Commit the PDF, point at its real location, or drop page numbers in favour of the linked web text.

Severity: Nit
Scope: Layout line 154; Pieces line 172
Description: "Report → `evals report` → HTML via `pi-artifact-forger`" is stated without the pieces the factory needed for the same job: who writes the narrative (a model? which setting? at what cost?), that the script renders the facts and validates the page (`DESIGN.md` "Reports are projections"), and whether `pi-artifact-forger` becomes a dependency of `pi-evals-os` or is optional per project.
Rationale: Otherwise this repeats the boilerplate/mis-transcription risk the factory's report design already solved, and adds an undeclared cross-package dependency. State the render/write split and the dependency resolution rule.

Severity: Nit
Scope: Lines 126–131, 305–306
Description: `pi-evals exp` (a third-party npm package, v0.14.0 read on 2026-12-18) is adopted as the sandbox backend with no version floor or pin, no contract test, and no statement of what happens when upstream changes its task format or stops maintaining it.
Rationale: The repo's precedent for `pi-artifact-forger` is to resolve the installed package and refuse silently diverging (`DESIGN.md`, "The design contract comes from a dependency"); apply the same rule here — a minimum version, a check that fails loudly when `exp`'s interface drifts, and the recorded version in run metadata.

## codebase_details (ok, 40 tool calls, cap reached, retried once after a rate limit)

Severity: Blocker
Scope: evals.md lines 89–92 ("Already satisfied and out of scope: prompts are in Git; `shared/formats` are checked by the gate…")
Description: The document states that ``shared/formats` are checked by the gate` as already-true current state. No such thing exists: `grep` for `shared/formats` matches only this paragraph, `templates/factory/project.md` has no `## Shared formats and upstreams` section, and `templates/factory/bin/gate.ts` writes `round-N/checks.md` from `checks.sh` plus `protected_paths` only. The nearest thing is the *proposed, unimplemented* G5 of `docs/designs/coherence-guards.md`, which is an agent-read section (`spec-writer`, `reviewer-code`, `approver`), never a gate check.
Rationale: This is the justification for excluding coherence from the eval scope; a reader inherits a false statement about what the guardrails cover and will not add a check for a rule that is not enforced anywhere. Either drop the clause or say "shared formats are not yet a guardrail (`coherence-guards.md` G5, proposed)".

Severity: Blocker
Scope: evals.md line 228–229 (Phase 2 example check "`decision.md` exists per round")
Description: `decision.md` is not a per-round artifact. It is a single file at the job folder root, written by the approver (`agents/approver.md`: "You write exactly one file, `<job folder>/decision.md`"; `skills/factory/SKILL.md:73`); round folders hold only `checks.md`, `checks.log`, `review-*.md` (verified in jobs 001 and 006, which have root-level `decision.md` and `round-1..3/` with no decision file).
Rationale: A deterministic check specified this way can never pass on any historical job, or will look for a path that doesn't exist. State the check against the real layout (one `decision.md` per job, keyed to the last round) or define a new per-round record first.

Severity: Major
Scope: evals.md line 71 ("`egm.spec.passes[].tally`, `egm.resolve` ledger counts")
Description: `job.json` has no `egm.resolve`. The resolve ledger counts live at `egm.spec.resolve` (`APPLIED`/`CONTESTED`/`OPEN`/`DECLINED` with `Blocker`/`Major`/`Nit` tallies, see job 027's `job.json`); `egm` holds only `spec` and `review`.
Rationale: The trace importer is being scoped from this field list; a wrong path sends the implementer to a missing object. Correct it to `egm.spec.resolve`.

Severity: Major
Scope: evals.md line 76 ("The 27 merged PRs are ready-made benchmark tasks")
Description: The repo has 26 merged job folders and 1 rejected (`009-respawn-a-child-that`, PR #82 closed), so 26 merged PRs — which is what line 65 itself says ("27 job folders … 26 merged, 1 rejected").
Rationale: Internal contradiction plus an overcount of the seed benchmark pool; Phase 3 ("start with 10–15") is unaffected in principle but any later reader quoting "27 merged PRs" mis-states the data. Say 26 merged PRs.

Severity: Major
Scope: evals.md lines 228–229 ("`job.json` shell counts match the EGM report headers")
Description: "shell counts" names no field, script, or doc concept anywhere in the repo (the only other hits for "shell" are unrelated: "shell-first execution" in `harness-upgrades.md`, shell tools in `external-call-budget.md`). The comparable job-vs-report quantity is `egm.spec.passes[].tally` (Blocker/Major/Nit) against the EGM report headers.
Rationale: The check is unimplementable as written. Replace with the real fields (`egm.spec.passes[].tally` vs the `egm/spec-<n>.md` header, or `egm.spec.resolve` counts vs `egm/spec-resolve.md`).

Severity: Major
Scope: evals.md lines 39–41 (Rule 4 split) and lines 183–186 (`evals validate` thresholds)
Description: Rule 4 says "Label 100–200 examples … split train/dev/test (10–20 / 40–45 / 40–45)" and the runner rule requires "≥30 pass and ≥30 fail labels in dev and in test" (≥60 dev labels, ≥60 test labels). The two cannot hold together: read as counts the three splits sum to 90–110, not 100–200; read as percentages, dev is 10–40 examples at 100–200 total — always fewer than the 60 dev labels `validate` demands, and the test split only reaches 60 labels at the top of the range.
Rationale: This is the promotion gate for every judge; as written no judge can ever be validated. Either state the split as percentages and drop the ≥30/≥30 floor for dev (or raise the dev size and the label total to match), or state the floors per failure mode and size the label set from them.

Severity: Nit
Scope: evals.md lines 65–67 ("27 job folders … 43 `round-*` directories, 210 child `session.jsonl` transcripts")
Description: The counts are a point-in-time snapshot that is already stale: `factory/jobs/` now holds 30 folders (jobs 028, 029, 030 in `stage: "spec"`, started 2026-12-18T13:07Z, all same day as the doc) and the session folder holds 219 `run-0/session.jsonl` transcripts. The 26/1, 43-round and 8-second-round/4-third-round figures all still check out for the 27 finished jobs.
Rationale: A reader running Phase 0/2 against "all 27 historical jobs" needs to know these numbers are as-of the doc date, not live. Mark them "as of 2026-12-18" or write "the 27 finished jobs (26 merged, 1 rejected)".

Severity: Nit
Scope: evals.md lines 143–160 (`evals/` tree) vs line 164 (Pieces: CLI `evals/bin/evals`)
Description: The tree claimed to be "what lands in a target project (`evals/`)" lists no `bin/` or `lib/` for the CLI, yet the Pieces table places the CLI at `evals/bin/evals` and the commit/gitignore list ("Committed: `config.json`, `taxonomy.md`, `checks/`, `judges/`, `datasets/`") omits the scripts.
Rationale: The CLI is the one piece that must be copied and committed into every project (like `factory/bin/*`, which `/factory-install` refreshes on every run); leaving it out of the tree and the committed list leaves its install/sync rule undefined.

Severity: Nit
Scope: evals.md lines 267–270 (`factory-regression` trigger paths)
Description: The trigger list is "a PR changes `agents/`, `skills/`, `prompts/` or `factory/lib/`". It omits `extensions/` (`extensions/factory-gate.ts`, `factory-budget.ts`, `factory-trim.ts` all change what a job's agents do) and, in this repo's layout, `templates/factory/bin/` (`job.ts`, `gate.ts`) whose copies under `factory/bin/` are synced, not edited.
Rationale: A change to the nudge/budget/tool-trim extensions or the spine scripts can change job outcomes with no eval run. Add `extensions/` and `templates/factory/` to the trigger list.
