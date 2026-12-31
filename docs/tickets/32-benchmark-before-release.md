# A small benchmark before each release

Phase 32. [Roadmap](../roadmap.md)

The tests in CI use a model that is made up, so they can't see that real models do worse after a
change ([review of 0.8.0](../archive/review-of-0.8.0.md)).

- A few short tests that differ, with one cheap cloud model and one small model on the PC, compared
  with the release before.
- Results differ by chance: say how large a difference has to be before it means something.
- Not in CI by itself: it costs money, and the model on the PC isn't there. It becomes a step of the
  release tickets, with a most that it may cost, set by the owner.
