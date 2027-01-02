# Limits for every sandbox

Phase 30. [Roadmap](../roadmap.md)

What the container sandbox has and others don't, or what was never tried ([review of 0.8.0](../archive/review-of-0.8.0.md)).

- **Bubblewrap without limits:** it sets none on memory, processor or processes, as
  [the threat model](../threat-model.md#what-it-does-not-promise) says. Find out whether systemd
  can set them without root, also in WSL. Where it can't, the office keeps saying so.
- **The same rights whatever the office runs as:** each bubblewrap sandbox gives up all rights by
  itself, as the one that only reaches the internet does.
- **The trial of ways around the network** runs in CI for containers as well, not only for
  bubblewrap. By hand it was refused on Docker 29 (2026-12-31). Podman was not tried.

What code writes to your disk is part of [the full audit](30-full-audit.md).

## What came of it

- **systemd can, without root,** where the user's own systemd runs: also in WSL with `systemd=true`. That one can stop while the rest goes on, as it did on a PC in WSL, so the office looks before each run, and its status says what has no limit.
- **Ways around the network:** sockets to the host of a virtual machine (directly, by a 32-bit program, or as x32) and `io_uring` are tried in CI by programs that make the calls themselves, in Docker and bubblewrap. Podman isn't tried: nothing with `egress` runs there yet.
- **Left behind:** a bubblewrap that is killed right after it made the process inside leaves it waiting for ever. The office now ends such a one, after a run and at its next start, by a mark in its arguments. When the office itself was killed while a sandbox started, the program in it ran on; it now waits until the office says go, which comes only once it would die with the office.
