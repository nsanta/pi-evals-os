# Changelog

## 0.1.0 - 2026-12-18

- Initial publish: `pi-evals-os` as a pi package with two extensions (`evals` and `evals-install`), the `evals` and `evals-install` skills, and the project scaffold under `templates/evals/`.
- Live-session extension: `/evals` subcommands (`status`, `flag`, `annotate`, `stop`, `run`, `report`, `help`) and model tools (`evals_status`, `evals_trace_list`, `evals_run`, `evals_report`), closing its annotation server on shutdown.
- Deterministic CLI: trace importers (`factory`, opt-in `pi`, `jsonl`), redaction on import, localhost token-guarded annotation page, label/manifest stores, judge validation math, budget-capped runner with trials and pass-all/per-check reporting, HTML facts report via optional `pi-artifact-forger`, status and saturation, scaffold installer.
- `/evals-install` scaffolder refreshes `bin/` and `lib/` byte-identically, keeps adapted project files, updates `.gitignore` and factory `protected_paths`.
- 40+ offline tests covering importers, redaction, stores, validation, judges, runner/budget, annotation server security, report, status, install, CLI and the live extension.
