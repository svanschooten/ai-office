# What happens when the PC, WSL or a model stops

Phase 29. [Roadmap](../../roadmap.md)

**What happens when** WSL or Windows stops, the PC sleeps, a model server goes away or
the power fails: tried, fixed where needed, and written down.

Done, with [a guide](../../guides/when-things-stop.md). Decided:

- Time asleep doesn't count: for limits on model calls the office uses a clock that stands still during sleep, and it looks at what is due at least once a minute.
- What the office says is saved must survive a power failure, so the database and the save points wait for the disk. A write to the database takes about 7 ms instead of less than 1.
- After a crash, projects stay paused until you resume them, as before.
- The office removes locks that git left in its save points, never those in your own repository.

A model server that is away for longer than about two minutes is [waited for](29-wait-and-resume.md).
