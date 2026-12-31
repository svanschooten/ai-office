# The full audit

Phase 30. [Roadmap](../roadmap.md)

**The whole office,** by the design of [the short audit](../archive/tickets/28-audit.md#design), and a pull request
for each finding. Also the limits that [the threat model](../threat-model.md#what-it-does-not-promise)
still names: which of them can go, such as code that fills your disk, usage that a provider
doesn't report, and text of workers that the CEO reads unmarked.

Also to look at, from the [review of 0.8.0](../archive/review-of-0.8.0.md):

- **What a service says of its own tools:** a tool that says that it only reads doesn't ask first once
  you turn it on. Should the office say then that it can't check that, or always start with asking?
- **How long links that were found count,** for the file tools: ten seconds now.
- **Container images by digest,** so that the same version is always the same image. Then somebody has
  to bring newer ones in, with each release.
