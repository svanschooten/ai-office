# A review of 0.8.0

[Archive](README.md) · [Roadmap](../roadmap.md)

The owner brought a review of the whole repository on 2026-12-31. Each finding was checked in the
code, and where it could be, by running it. This page keeps what became of them, so that nobody has
to look into the same thing twice.

## On the roadmap

| Finding | Where |
|---|---|
| The check that takes protections away isn't run in CI, and leaves out some; no lowest coverage for the core and the tools | [Proof that the tests notice](../tickets/30-proof-of-tests.md) |
| No limits in bubblewrap; Podman | [Limits for every sandbox](../tickets/30-sandbox-limits.md), [Internet only with Podman](../tickets/later-podman.md) |
| Work of a turn that runs again | [A turn that runs again](../tickets/30-turns-that-run-again.md) |
| The web server stops on a file that it can't read | [Small faults](../tickets/30-small-faults.md) |
| A Mac comes late | [Tests on a Mac in CI](../tickets/30-mac-in-ci.md); the round by hand stays where it is |
| What a service says of its tools, how long found links count, images by digest | [The full audit](../tickets/30-full-audit.md) |
| A limit on the size of a project that nothing sets | [Remove settings without effect](../tickets/31-remove-old-ways.md) |
| Reading part of a file, searching, moving and deleting | [Better tools for files](../tickets/32-file-tools.md) |
| No tests with real models | [A small benchmark before each release](../tickets/32-benchmark-before-release.md) |
| No preview of what was made | [See what was made](../tickets/later-preview.md) |
| Photos and files | Planned already, in phase 30 |

## Not so

| Finding | What is there |
|---|---|
| Results of connections reach the model without a mark | They are text, and all text of a connection is marked. Only an answer of the office itself, such as that you were asked, isn't |
| Docker doesn't stop sockets to the host of a virtual machine | It does: four ways were tried on Docker 29, also from 32-bit code, and all were refused |
| With `own_network`, code in bubblewrap has all rights | It runs as your user without any. Only an office that runs as root itself differs, see [Limits](../tickets/30-sandbox-limits.md) |
| The line for sandboxes spins, or waits too long, when one leaves | One that leaves makes room, so that is when to look again. Nothing spins |
| The office adds up the size of the whole project at each write | Only with a limit that nothing sets |
| The address of a connection isn't checked when you add it | Its form is checked at the API, and the office connects before it keeps it, which needs `https`. An address at home needs your yes |
| Links that lead out of a project are treated in two ways | The file tools refuse them, and in the sandbox they lead nowhere |
| The container that holds a network can end before its sandbox | It gets a minute more than the longest run, and is removed after it |
| Tasks can't depend on each other | They do, since the task board |

## Decided otherwise

- **Split the large files now:** the roadmap says who changes one takes out the part that they work on.
- **The audit in a phase of its own:** it is last in phase 30, so that it covers the new features.
- **The office as an MCP server:** [not now](tickets/29-phone-research.md), until you use a program without a
  terminal.
- **Showing a model's text word by word:** workers work by themselves, and what they did is what counts.
