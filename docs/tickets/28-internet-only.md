# Internet without your own network, for agents' code

Phase 28. [Roadmap](../roadmap.md)

**Internet without your own network,** for agents' code, with an ADR.

## Design

One step is added between `none` and everything: **the internet without your own network**.
Your router, other computers and this one are then out of reach, whatever a model tries.
It becomes the meaning of an open network, and reaching your own network is a separate
choice that asks for your yes. A list of addresses that are allowed may come on top. An ADR
settles how this is enforced, for containers and for bubblewrap, and what happens to an
office that has `egress` now. It holds at the edge of the sandbox, not in a check of
addresses by the office: for IPv4 and IPv6, for a name that points elsewhere after it was
checked, and with an answer to what can leak through DNS. The office itself calls the
models, so agents' code needs no way to them.
