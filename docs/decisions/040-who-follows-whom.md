# ADR-040: Who Follows Whom for a Model

[All decisions](../../DESIGN.md)

**Status:** Accepted
**Date:** 2027-01-02
**Depends on:** ADR-036

## Context

Every position that came with the office named LM Studio and one model, as did the CEO, the
summaries and `default_backend`. Whoever moved the CEO to another provider still hired teams
that looked for LM Studio. Proposals fell back on the CEO, and hiring on `default_backend` and
a fixed model.

## Decision

- **One rule, in one function** (`chooseModel`): what was chosen for this hire or job, then what
  the position or the setting names, then the CEO. A project's rule on where its text may go
  (ADR-036) holds for what was followed: where it refuses the answer, the CEO's model or the one
  that read the text already is taken if that one may, and else it is refused.
- **Nothing that ships names a model.** Not the positions, not the CEO, not `backends.yaml`,
  not the summaries. `default_backend` is no longer read.
- **An office from before keeps what it did.** A `config.yaml` without `kept_models` is from
  before 0.9.0. The upgrade writes there what ran, LM Studio and `qwen3.5-4b`, for the shipped
  positions, and for a CEO without a file of its own. While `kept_models.positions` is there,
  the shipped positions read as if they named it, summaries use the worker's own model and
  lessons the lead manager's. Your own copies say what they say.
- **Following is your choice,** asked once when the CEO is on another model.

## Consequences

- A new office can't work until a model is connected, and says so when it starts.
- Summaries go to the CEO's model, also those of a worker you put on a local one. Name
  `context.summary_backend` and `summary_model`, or give the project a text rule, to keep them
  there.
- A later release that names a model in a shipped position again would move offices, and needs
  the same care as this upgrade.
