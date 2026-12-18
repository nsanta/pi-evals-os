# Judges

One validated binary judge per failure mode: `judges/<name>.json` records the prompt,
model, prompt hash, date, split hash and test TPR/TNR from `evals validate <name>`.
Keep the judge prompt next to it as `judges/<name>.prompt.md` when validating.

A failure mode needs at least 100 labels with at least 15 Pass and 15 Fail in dev and
in test before a judge can be validated; otherwise it stays a code assertion or a
manual audit. Generated judge records are committed; trace text and labels stay local.
