# Failure taxonomy

The single source of truth for what can fail in this project. One entry per failure
mode: definition, Pass/Fail boundary, cheapest check type (code assertion first), and
at least one real trace id that motivated it. Agent suggestions are suggestions, never
labels; the maintainer owns this file.

<!-- Replace this placeholder with the first 5+ modes from open coding 30–50 real traces. -->

## Template entry

### `<mode-name>`

- **Definition:** what the agent did wrong, in one sentence.
- **Pass/Fail boundary:** the exact line between an acceptable and a failing example.
- **Check type:** code assertion | LLM judge | manual audit.
- **Trace ids:** `<trace-id>`, `<trace-id>`.
- **Count (at date):** 0 / 0 sampled.
- **Judge record:** `judges/<mode-name>.json` (only after 100+ labels and validation).
