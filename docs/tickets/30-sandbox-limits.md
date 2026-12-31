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
