# A turn that runs again

Phase 30. [Roadmap](../roadmap.md)

When a turn fails, or the office stops in the middle of one, it runs again
([why](../decisions/019-a-turn-based-runtime-with-lanes.md)). The worker is told so, and asked to
look at what was done already. A small model may not ([review of 0.8.0](../archive/review-of-0.8.0.md)). Calls to connections are safe: they are
sent at most once.

- **First find out what happens twice:** stop the office at each point of a turn, in a test, and
  list it. Files written, messages, hand-ins, questions to you, requests for staff.
- **Then let the office notice what it can,** such as the same message for the same task from a
  turn that runs again. That needs no judgement of a model.
- What can't be noticed is written down, in the guide on when things stop.

A large rebuild, such as a journal of all effects, only if the list shows that it is needed.
