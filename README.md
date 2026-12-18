# pi-evals-os

A pi package for evaluating AI agents and coding agents: error analysis over real
traces, a per-project failure taxonomy, binary pass/fail checks and validated judges,
and a private benchmark. Installed into any project (optionally beside
`pi-factory-os`), with the factory as its first trace source.

**Status:** design record, nothing implemented yet. The design, the web/FAQ research
and the Goldfish review live under `docs/designs/`:

- `docs/designs/evals.md` — the design: what the sources agree on, what already exists
  in `../pi-factory-os`, options, package shape, phases 0–5, risks, cost, decisions.
- `docs/designs/egm/evals/evals-review.md` — Goldfish pass 1 report (3 reviewers,
  3 Blocker / 20 Major / 11 Nit).
- `docs/designs/egm/evals/evals-resolve.md` — resolution ledger (all 34 settled).

**Next step:** Phase 0 — a hand-run error analysis on 30–50 factory traces, no code:
write open notes, then axial-code them into `docs/designs/egm/evals/failure-taxonomy.md`.
Phases 0–2 run in `../pi-factory-os`; this package is extracted at the Phase 2 gate.

**Name:** `pi-evals-os` is free on npm as of 2026-12-18 (`pi-evals` is a different
package by wayne930242, used as the sandboxed trial runner behind an adapter).
