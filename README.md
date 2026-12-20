# pi-evals-os

A [pi](https://pi.dev) package and extension for evaluating AI agents and coding agents:
error analysis over real traces, a per-project failure taxonomy, binary pass/fail code
assertions and validated LLM judges, and a private benchmark. Installable into any
project, optionally beside `pi-factory-os`, with the factory as its first trace source.

The design record, web/FAQ research and Goldfish review live under `docs/designs/`:

- `docs/designs/evals.md` — design: rules encoded, package shape, phases 0–5, risks, cost.
- `docs/designs/egm/evals/evals-review.md` — Goldfish pass 1 review.
- `docs/designs/egm/evals/evals-resolve.md` — resolution ledger.

## Install

```sh
pi install npm:pi-evals-os@0.1.0        # from npm
pi install git:github.com/nsanta/pi-evals-os@v0.1.0   # from git
pi -e ./pi-evals-os                     # try a local checkout for one session
```

The package loads:

- `extensions/evals.ts` — live-session `/evals` command and eval tools.
- `extensions/evals-install.ts` — `/evals-install` scaffolder and first-run hint.
- `skills/evals/` and `skills/evals-install/` — the guided loop and adaptation.
- `templates/evals/` — the scaffold copied into the target project's `evals/`.

HTML reports use the optional `pi-artifact-forger` design contract; reports stay off
with a warning when it is not installed (or set `PI_EVALS_FORGER_CONTRACT` to a local
copy). Node 22.18+ is required because the CLI runs TypeScript directly.

## In a pi session

Run `/evals-install` in the project you want to evaluate (or `evals install` from the
CLI). Then `/evals`:

| Command                               | What it does                                                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `/evals <request>`                    | Loads the `evals` skill and follows the request (open coding, next check, judge validation, summary) |
| `/evals status [--json]`              | Label readiness, judge validity/staleness, latest run rates and saturation                           |
| `/evals flag [note]`                  | Snapshots the current live session as a redacted trace under `evals/traces/` for review              |
| `/evals annotate [--port n]`          | Starts the localhost-only annotation server and prints its token URL                                 |
| `/evals stop`                         | Stops the annotation server started by this session                                                  |
| `/evals run [--suite s] [--trials k]` | Runs a configured suite; writes `evals/runs/<ts>/`                                                   |
| `/evals report`                       | Renders `evals/report.html` from the latest run facts                                                |
| `/evals help`                         | Command list                                                                                         |

The model also gets four tools:

- `evals_status` — readiness, judge freshness and saturation report.
- `evals_trace_list` — imported trace summaries.
- `evals_run` — run a configured suite (judge suites need `EVALS_JUDGE_COMMAND` and a budget cap).
- `evals_report` — render the HTML facts report.

The extension shares every implementation with the project CLI (`templates/evals/lib/`):
it adds no second session reader, performs no hidden model calls, and closes its
annotation server on `/evals stop` or session shutdown.

## Quick start

```sh
# 1. Scaffold the project
/evals-install                         # or: /evals-install --check
evals/bin/evals status

# 2. Enable a trace source in evals/config.json (imports are opt-in)
#    sources.factory: connected pi-factory-os project
#    sources.pi:      this project's pi sessions (named explicitly)
#    sources.jsonl:   explicit escape hatch
evals/bin/evals trace import factory   # consumes `job trace export` JSONL
evals/bin/evals trace import pi --project "$PWD"
evals/bin/evals trace list

# 3. Review traces with the keyboard-first page
evals/bin/evals annotate               # localhost, ephemeral port, token URL
#    j/k move, p Pass, f Fail, o note, s split; Stop button or /evals stop

# 4. Add a deterministic check from the failure taxonomy
evals/bin/evals check add spec-scope   # implement (example, ctx) => {verdict, evidence}

# 5. Collect labels, validate a judge, run suites, report
evals/bin/evals suggest --check review-cites-evidence
evals/bin/evals validate quality --predictions predictions.json
evals/bin/evals run --suite factory-static --trials 3
evals/bin/evals auto --suite factory-static
evals/bin/evals status
evals/bin/evals report
```

## Rules baked into the tooling

- **Taxonomy first**: `evals/taxonomy.md` is the maintainer's ground truth; checks and
  judges come from observed failures with trace ids, not imagined ones.
- **Code assertions before judges**; judges are binary, one failure mode each.
- **Judge validation**: at least 100 labels total, at least 15 Pass and 15 Fail in dev
  and in test, split 10–20% train / 40–45% dev / 40–45% test. `evals validate` refuses
  otherwise and pins prompt hash, model, date, split hash and test TPR/TNR. Runs record
  commit SHA, versions and budget totals so scores are only compared when comparable.
- **Required budget cap**: `budget.max_usd` or `budget.max_tokens` in `evals/config.json`;
  without one, judge runs and model-backed validation refuse to spend. Judge execution
  uses the optional `EVALS_JUDGE_COMMAND` adapter (JSON request on stdin, JSON
  `{text, cost_usd, tokens}` on stdout).
- **Pass-all, not a composite score**: report pass/fail per check plus pass-all;
  degraded task trials are marked unscored (no pass@1/pass^k claim).
- **Traces stay local**: redaction runs on import; traces are written mode `0600` under
  the gitignored `evals/traces/`; the annotation server binds `127.0.0.1` only, requires
  a per-session token and localhost `Host` header, and writes only annotation files.
  Only `evals/annotations/manifest.jsonl` (no trace text) is committed. Agent/code
  output goes to `annotations/suggestions.jsonl` (gitignored) and is never a label;
  a human clicks Pass/Fail to write a label.

## Project layout

```text
evals/
  config.json          # sources, judge models, required budget cap, trials, suites
  bin/evals            # deterministic CLI (sh launcher + TS, refreshed on install)
  lib/                 # shared helpers (importers, validation, store, runner, server)
  taxonomy.md          # failure modes: definition, Pass/Fail boundary, check type, trace ids
  traces/              # imported redacted traces (gitignored, mode 0600)
  annotations/
    open.jsonl         # open-coding notes (gitignored)
    labels.jsonl       # full labels with notes (gitignored)
    suggestions.jsonl  # code/judge suggestions for human review (gitignored, never labels)
    manifest.jsonl     # committed projection: id, check, verdict, split, annotator, at, text_sha256
  checks/              # code assertions: (example, ctx) => {verdict, evidence}
  judges/              # validated judge records + prompts
  datasets/            # suites: example/task ids, splits, hidden tests
  runs/<timestamp>/    # results.jsonl, summary.json, config snapshot (gitignored)
  report.html          # generated narrative facts via pi-artifact-forger (gitignored)
```

`/evals-install` refreshes `bin/` and `lib/` byte-identically from the package and never
overwrites `config.json`, `taxonomy.md`, `checks/`, `judges/`, `datasets/` or
`annotations/manifest.jsonl`. When `factory/config.json` exists, it adds
`evals/taxonomy.md`, `evals/checks/`, `evals/judges/` and `evals/config.json` to its
`protected_paths`. The factory gate and `checks.sh` never run evals.

## CLI reference

```text
evals trace import factory [--file <jsonl>]
evals trace import pi [--project <cwd>] [--sessions-dir <dir>]
evals trace import jsonl <file>
evals trace list
evals trace show <id>
evals annotate [--port 0] [--annotator <name>]
evals check add <name>
evals check list
evals run [--suite <name>] [--trials k] [--predictions <file>] [--json]
evals auto [--suite <name>] [--trials k] [--predictions <file>] [--json]
evals suggest [--check a,b] [--predictions <file>] [--from-run <ts>|--from-latest]
evals validate <judge> [--check <failure-mode>] [--predictions <file>]
               [--model <provider/id>] [--prompt <file>] [--threshold <0..1>]
evals report [--run <timestamp>]
evals status [--json]
evals install [--check] [--package-root <dir>]

Global: --root <dir> (project root), --package-root <dir> (pi-evals-os package).
```

## Development

```sh
npm install
npm run check        # tsc --noEmit + eslint + prettier --check + node --test
npm run evals -- --help
```

The suite is offline (no model calls): importers, redaction, stores, validation math,
judges, checks, runner/budget/trials, annotation server security, report, status,
install, CLI and the live extension with a fake pi API.

## Publishing

```sh
npm run check
npm pack --dry-run   # inspect the tarball: extensions, skills, templates/evals, docs
npm publish          # publishes pi-evals-os publicly; prepublishOnly runs the checks
```

`pi-package` and `pi-extension` keywords make the package discoverable; the `pi` field
declares `extensions`, `skills` and `changelogPath`. `@earendil-works/pi-coding-agent`
and `typebox` are host-provided peer dependencies; `pi-artifact-forger` is optional.
