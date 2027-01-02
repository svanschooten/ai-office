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
- **A backend and its model come from one place.** Half a choice is taken only where the
  CEO's own half agrees with it; else it is refused, and the health check says which.
- **Text that only local models saw stays on them.** Where the CEO's model is not on your own
  computer or network (as the rule on a project's text tells, ADR-036) and a worker's is,
  that worker's summaries stay on its own model, and lessons and facts of the project are
  drafted by a local one of its team. A model you name for them in `config.yaml` goes first.
- **Nothing that ships names a model.** Not the positions, not the CEO, not `backends.yaml`,
  not the summaries. `default_backend` is no longer read.
- **An office from before keeps what it did.** A `config.yaml` without `kept_models` is from
  before 0.9.0. The upgrade writes there what ran, LM Studio and `qwen3.5-4b`, for the shipped
  positions, and for a CEO without a file of its own. While `kept_models.positions` is there,
  the shipped positions read as if they named it, summaries use the worker's own model and
  lessons the lead manager's. Your own copies say what they say, and half a choice is filled
  in from the CEO as before, in your folder and in a project's. 0.8.0 hired every worker,
  through a proposal or without one, with what the position named and the CEO's for the rest:
  `default_backend`, `ollama` and `llama3` were in the code but never reached.
- **Following is your choice,** asked once when the CEO is on another model.

## Consequences

- A new office can't work until a model is connected, and says so when it starts.
- A later release that names a model in a shipped position again would move offices, and needs
  the same care as this upgrade.
