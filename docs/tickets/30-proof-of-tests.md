# Proof that the tests notice

Phase 30. [Roadmap](../roadmap.md)

`npm run test:security-fixes` takes a protection away and looks whether a test fails. It is only
run by hand, so nobody notices when a test stops doing its work ([review of 0.8.0](../archive/review-of-0.8.0.md)).

- **Run it in CI each week, before each release and by a button,** not on each pull request: it
  takes over half an hour. When something isn't noticed, the run fails and says what.
- **Add what it doesn't take away yet:** the rules of the network that only reaches the internet,
  the rule on where a project's text may go, the marks around text from outside, the chain of the
  event log, connections, and the content policy of the web UI.
- **A lowest coverage for `packages/core` and the tools,** as the runtime, the agents and the CLI
  have. Start from what it is today, so that it can only get better.

Before [the full audit](30-full-audit.md), which leans on these tests.
