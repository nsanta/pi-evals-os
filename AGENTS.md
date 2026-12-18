# pi-evals-os

A pi package for evals: error analysis on real traces, a per-project failure taxonomy,
binary code assertions and validated LLM judges, and a private coding-agent benchmark.
Sibling of `../pi-factory-os`, which is its first consumer.

EGM artifact directory: docs/designs

## Where things stand

- `docs/designs/evals.md` is the design record (Goldfish pass 1 answered; ledger in
  `docs/designs/egm/evals/evals-resolve.md`). Nothing is implemented.
- The next step is Phase 0 in `../pi-factory-os`: hand error analysis of 30–50 job
  traces → `docs/designs/egm/evals/failure-taxonomy.md`.
- Phases 0–2 run in the factory repo; this package is extracted at the Phase 2 gate
  (revisit criterion: fold into `factory/` if no second consumer wants it).

## Conventions (inherited from the factory repo)

- Node >= 22.18, TypeScript run directly by Node (erasable syntax, no build step),
  tests offline, prompts/skills in Git.
- Design docs go through EGM (`/egm-draft`, `/egm-review`, `/egm-resolve`); artifacts
  land under `docs/designs/egm/<slug>/`.
