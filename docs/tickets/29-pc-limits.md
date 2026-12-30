# Limits for the PC

Phase 29. [Roadmap](../roadmap.md)

**Limits for the PC:** how many sandboxes run at once, and how much memory stays free.
Work waits for room, and says so: that looks different from work that can't start
because something is set up wrong.

## What was decided

- The limits are `scheduler.max_sandboxes` and `scheduler.min_free_memory_mb`, for the whole
  office. They are not under `execution`, because that waits for a restart, and these apply at once.
- Unset, as many sandboxes run as turns (`max_parallel_turns`, 8): one for each. 512 MB of memory
  stays free, besides the 512 MB that one more sandbox may take.
- One sandbox may always run, also with little memory free. So nothing waits for ever.
- One that waits says `room`, not `sandbox` or `capacity`. It holds no turn and no place on its
  backend meanwhile, and the time limit of its command has not begun.
- After the wait the project is searched again for files to protect, as it may have changed.
- Free memory is what Linux calls `MemAvailable`, or what is left of the limit of the container
  that the office runs in. The limit of a systemd unit is not looked at: Docker runs the
  sandboxes outside it.
