# The threat model

Phase 28. [Roadmap](../roadmap.md)

**[The threat model](#design)** first: the tests and the audit go by it.

## Design

One document that says per threat what the office promises: a hostile model, project, web
page or connected service, a worker that is taken over, a provider that can't be trusted.
And what it doesn't: somebody with your account, the administrator of the computer, or
hands on an unlocked one. It draws the lines between the office, the sandbox, the computer,
the providers and the connections. Each promise has a test where that is possible. The
[short version](../../README.md#security-model) stays in the README.

## As built

[docs/threat-model.md](../threat-model.md). It counts a hostile model and a worker that is
taken over as one threat, and adds somebody who reaches the API or the web UI. Only what the
code does is a promise there; where it falls short, it is under what isn't promised. The page
ends with the promises that have no test, for [a hostile worker](28-hostile-worker.md).
