# Resolve: `evals.md`, Goldfish pass 1

PASS: 1

Report: `evals-review.md` (`zoom_out`, `design_critic`, `codebase_details`; 3 Blocker, 20 Major, 11 Nit). Settled 2026-12-18. Verdicts are APPLIED (the document changed), CONTESTED (right in part, with the reason recorded in the document), DECLINED (understood and not taken, with the reason) and OPEN (a follow-up outside this record).

## zoom_out

| # | Severity | Finding | Verdict |
|---|---|---|---|
| 1 | Major | Packaging decision taken before any error analysis ran; do Phases 0 and 2 in this repo first, split the package only after Phase 2 shows the loop's shape | APPLIED (in part) — Phases 0–2 now run in this repo with no package; package extraction is a gate after Phase 2 with a revisit criterion (fold into `factory/` if no second consumer wants it). The name/home choice is kept (`pi-evals-os`, `../pi-evals-os`): reserving a name and a target shape commits no code |
| 2 | Major | The check abstraction is defined three incompatible ways (trace check vs job-folder check vs benchmark hidden tests) | APPLIED — one `Check = (example, ctx) => {verdict, evidence}` and a three-variant `Example` (`trace`, `job`, `task`) pinned under Runner rules, with each of the three kinds resolved into it |
| 3 | Major | Annotation UI architecture left open (React dashboard vs single HTML) | APPLIED — decided: a single local served HTML page with no build; rejecting dashboard reuse and a third frontend build, with the reasons recorded |
| 4 | Major | `import factory` re-implements the session reader `factory/lib` already owns, against an undocumented layout | APPLIED — `job trace export` in `factory/lib` is the single reader; the importer consumes its JSONL; a non-factory `import pi` fails loud on unknown layout |
| 5 | Major | Label volume (100–200; 10–20/40–45/40–45; ≥30+30 per split) has no source in a 27-job corpus | APPLIED — one rule: 100–200 labels per judged mode, split 10–20/40–45/40–45, minimum 100 labels with ≥15 Pass and ≥15 Fail in dev and in test; a mode with fewer than 100 examples gets no judge (stays code or manual) |
| 6 | Major | Placement and ownership of `evals/` in a factory project unspecified | APPLIED — `evals/` is the project's own top-level dir; the gate never runs or validates it; taxonomy/checks/judges/config join `protected_paths` via `/evals-install`; the CLI is the only writer of runs and manifest |
| 7 | Major | Two benchmark runners specified before a pilot | APPLIED — one runner in the pilot: `pi-evals exp` when Docker is present, else the factory's existing worktree-plus-gate path (marked degraded, unscored); no generic worktree runner built |
| 8 | Nit | `review-next` pulled into Phase 1 | APPLIED (in part) — `review-next` stays in scope (maintainer decision) but moves to the Phase 2 gate as the second-consumer test, not a Phase 1 dependency |
| 9 | Nit | Live-session extension duplicates CLI work | APPLIED — extension deferred out of Phase 1; `/evals flag` is a CLI call or marker file until an in-session reason exists |
| 10 | Nit | Corpus counts stale and self-contradictory (27 vs 30 folders, 27 merged PRs vs 26 merged) | APPLIED — recounted and dated 2026-12-18: 30 folders (26 merged, 1 rejected, 3 in `spec`), 26 merged PRs, 43 round dirs, 226 session files; in-flight jobs excluded from baselines |
| 11 | Nit | `annotations/` gitignored while `judges/` is committed, so the record is unfalsifiable | APPLIED — `annotations/manifest.jsonl` committed (id, check, verdict, split, annotator, at, text_sha256, no trace text); `validate` recomputes split hash and TPR/TNR from it |

## design_critic

| # | Severity | Finding | Verdict |
|---|---|---|---|
| 1 | Blocker | No Risks & Mitigations section: transcript text at rest, unauthenticated local server, cross-project traces, sandbox leaks, judge drift, cost overrun, second-repo burden | APPLIED — a Risks and mitigations table with ten rows and a concrete mitigation each (0600 trace dirs, redaction on import, 127.0.0.1 + ephemeral port + per-session token, per-project stores, pinned judge records, required budget cap, gated extraction) |
| 2 | Major | Phases 3–4 spend money with no estimate; the cost ceiling is deferred | APPLIED — a Cost section uses the measured 25M-token builder / 0.6M reviewer / 470M whole-run figures, gives an order of magnitude for the benchmark and judge validation, and makes a required cap in `config.json` a prerequisite for any spend; the numeric figure stays open to set before the first pilot |
| 3 | Major | Label-count arithmetic contradicts itself three ways | APPLIED — same single rule as zoom_out #5; Phase 4, `evals validate` and Phase 5 all use it |
| 4 | Major | Judge TPR/TNR cannot be re-derived because labels are gitignored | APPLIED — committed label manifest with per-example text hash; report states re-deriving from text needs the local traces |
| 5 | Major | The worktree fallback voids every sandbox guarantee and is never marked degraded | APPLIED — worktree trials are degraded and unscored; `pass@1` and `pass^k` come only from the sandboxed path |
| 6 | Major | Importer fragility inherited with no mitigation; in-flight jobs half-written | APPLIED — risk row; Phase 1 acceptance requires a real-session fixture, fail-loud on unknown layout, and skipping in-flight jobs |
| 7 | Major | `factory-regression` has no trigger mechanism, and is kept out of `checks.sh` | APPLIED — deterministic `factory-static` runs in CI (a step in `.github/workflows/test.yml`, which already runs lint/format/test — `DESIGN.md:174`'s "nothing runs in GitHub Actions" is about the factory itself); the model-backed `factory-regression` gets a named local trigger: a line printed by `job sync`/the factory skill and the PR checklist |
| 8 | Major | Evidence baseline stale and self-contradictory | APPLIED — same recount as zoom_out #10; the command that reproduces each figure is named |
| 9 | Major | Package-vs-project split unspecified; CLI missing from the target tree; `install` subcommand overlaps `/evals-install` | APPLIED — package/project table mirroring `DESIGN.md`; `bin/` and `lib/` added to the tree and the committed list; deterministic scaffolding is the CLI's, judgment is the skill's |
| 10 | Major | No goals/success metrics or revisit criterion | APPLIED — Goals and success criteria section: six measurable targets, including the Phase 2 and Phase 3 revisit criteria |
| 11 | Nit | Alternatives missing (extend `pi-evals` upstream, `promptfoo`/`inspect_ai`, null option) | APPLIED — Options is now a five-row table (A inside factory, B package now rejected as order, C upstream `pi-evals`, D promptfoo/inspect_ai, E Phase 0 only) with reasons |
| 12 | Nit | Citations point at `../evals-faq.pdf`, which is not in the repo | APPLIED — Sources states the PDF is a local copy beside the repo and gives the web text URL; page numbers stay, labelled as the PDF's. Committing the 8.8 MB PDF is DECLINED |
| 13 | Nit | Report piece lacks the render/write split, model/cost and dependency rule | APPLIED — `evals report` renders and validates the facts; prose is a model-written agent file; `pi-artifact-forger` is an optional dependency resolved the way `/factory-install` resolves its contract |
| 14 | Nit | `pi-evals exp` adopted with no version floor, pin or contract test | APPLIED — minimum 0.14.0, contract check fails loud on drift, version recorded in run metadata |

## codebase_details

| # | Severity | Finding | Verdict |
|---|---|---|---|
| 1 | Blocker | The doc claims `shared/formats` are checked by the gate; no such check exists (`coherence-guards.md` G5 is proposed) | APPLIED — the false claim is removed; the doc now says shared formats are **not** enforced by the gate and names G5 as proposed |
| 2 | Blocker | Phase 2 example check "`decision.md` exists per round" is wrong (one file at the job root) | APPLIED — corrected in both the corpus description and the Phase 2 check: one `decision.md` at the job root per finished job |
| 3 | Major | `job.json` has no `egm.resolve`; the ledger counts live at `egm.spec.resolve` | APPLIED — corrected to `egm.spec.resolve` with its four buckets and severity tallies |
| 4 | Major | "The 27 merged PRs" contradicts 26 merged folders | APPLIED — 26 merged PRs; 1 rejected, 3 in `spec` named separately |
| 5 | Major | "`job.json` shell counts match the EGM report headers" names no real field | APPLIED — replaced with `egm.spec.passes[].tally` vs the `egm/spec-<n>.md` header, and `egm.spec.resolve` counts vs `egm/spec-resolve.md` |
| 6 | Major | Label thresholds (≥30 Pass and ≥30 Fail in dev and in test) cannot hold with a 40–45 split of 100–200 | APPLIED — reconciled rule (≥100 total, ≥15 Pass and ≥15 Fail in dev and in test; 30–50 each only at the top of the range "when possible", FAQ p.14) |
| 7 | Nit | Counts are a snapshot and already stale (30 folders, in-flight jobs, 219→226 sessions) | APPLIED — counts dated 2026-12-18 and grouped as "27 finished" vs "3 in `spec`" |
| 8 | Nit | The target tree omits `bin/` for the CLI; committed list omits scripts | APPLIED — `bin/` and `lib/` added to the tree and the committed list; the package/project table gives the refresh rule |
| 9 | Nit | Regression trigger paths omit `extensions/` and `templates/factory/` | APPLIED — both added to the trigger path list |

## Open

- The numeric cost ceiling per eval run and per benchmark trial, and the judge model set: the mechanism (a required cap in `evals/config.json`) is decided; the figures are set before the first spend (Phase 3 pilot, Phase 4 first judge).
- The extraction gate after Phase 2 decides whether `pi-evals-os` is created or the loop folds into `factory/`.
- The PDF stays outside the repo; page citations rely on the local copy or the web text.
