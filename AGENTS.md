# pi-evals-os

A pi package for evals: error analysis on real traces, a per-project failure taxonomy,
binary code assertions and validated LLM judges, and a private coding-agent benchmark.
Sibling of `../pi-factory-os`, which is its first consumer.

EGM artifact directory: docs/designs

## Where things stand

- `docs/designs/evals.md` is the design record (Goldfish pass 1 answered; ledger in
  `docs/designs/egm/evals/evals-resolve.md`).
- The v0.1.0 package is implemented: deterministic CLI and scaffold under
  `templates/evals/`, live-session extension `extensions/evals.ts`, installer
  extension `extensions/evals-install.ts`, skills, offline tests, README and npm
  publish metadata. `npm run check` passes.
- Next for release: commit and tag `v0.1.0`, push, then `npm publish`.
- Next product work runs in `../pi-factory-os`: Phase 0 hand error analysis of 30–50
  job traces → `docs/designs/egm/evals/failure-taxonomy.md`, and `job trace export`
  as the factory-side session reader consumed by `evals trace import factory`.
  Phases 0–2 (taxonomy, viewer, static checks + baseline) precede the private
  benchmark and validated judges in this package.

## Conventions (inherited from the factory repo)

- Node >= 22.18, TypeScript run directly by Node (erasable syntax, no build step),
  tests offline, prompts/skills in Git.
- Design docs go through EGM (`/egm-draft`, `/egm-review`, `/egm-resolve`); artifacts
  land under `docs/designs/egm/<slug>/`.
