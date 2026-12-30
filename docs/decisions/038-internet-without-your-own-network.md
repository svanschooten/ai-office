# ADR-038: Internet Without Your Own Network

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-12-30  
**Adds to:** ADR-021

## Context

Code of agents had no network, or an open one (`execution.network: egress`). Open also
meant your router, other computers in the house and, with bubblewrap, services on this
computer. Many of those have no password, as they count on nobody else being there.

A check of addresses by the office isn't enough: a name can point elsewhere after it was
checked, and a program can choose its own way out. It has to hold at the edge of the
sandbox.

## What was found

Tried on 2026-12-30 with bubblewrap 0.9.0, slirp4netns 1.2.1 and Docker 29 (Docker Desktop,
in WSL), against a server on this computer.

| Way | What it does |
|---|---|
| Routes that say *unreachable* | Not enough. A program that binds to the network card gets past the route: its packets were sent, and only stayed without an answer. |
| An `--internal` Docker network, with a proxy | Only for programs that use a proxy, and the proxy checks the addresses. |
| Rules on the computer itself | Needs root. |
| **Rules in the sandbox's own network namespace** | Hold for each packet. Making them needs rights in that namespace only, not root, and the program in the sandbox has none. |

- **bubblewrap:** a user namespace of our own may set the rules (`nft`), and `slirp4netns`
  connects it without root. bubblewrap runs inside it, and its program could not change
  the rules. Opening it takes about 0.1 second.
- **bubblewrap, past the network:** a program could open a socket to the host of a virtual
  machine (`AF_VSOCK`), such as Windows under WSL. No network rule sees that. Docker's own
  filter refuses it; bubblewrap has none.
- **Docker:** a second container sets the rules, and the sandbox joins its network
  (`--network container:`). It needs a program that sets rules, and the images of agents
  don't have one. This computer's own `nft` works, in an empty image: nothing is downloaded.
  It adds 2 to 3 seconds to a run.
- **Podman and rootless Docker:** not on the computer this was tried on. The same way should
  work, but that is not known.

## Decision

**Three values of `execution.network`, for the office and for a position**

- `none`: no network. The default, as it was.
- `egress`: the internet only.
- `own_network`: the internet, your own network and, with bubblewrap, this computer.

**What was `egress` becomes the safe one.** The owner chose this on 2026-12-30, over leaving
offices that had it as they were. The office says so once after the upgrade, in the inbox.

**`own_network` asks for your yes**

- For the office, when a client saves the setting. In `config.yaml` you write it yourself.
- For a position, for each version of its template: when a client saves it, or with
  `ai-office position allow-network`. That goes for files changed by hand and those in a
  project's folder too, which may have come with a repository. Without it, nothing with a
  network runs for that position. A later version of the office's template that was allowed,
  saved by a client, keeps the yes. You can take a yes back, for all versions at once.

**What `egress` refuses**

- For IPv4: private and link-local addresses, those of carriers and Tailscale
  (`100.64.0.0/10`), multicast, reserved ones, Azure's `168.63.129.16`, and the networks this
  computer is on when the run starts, which may have public addresses.
- All of IPv6. The computers in a house have public addresses there, so the rules can't tell
  them from the internet.
- With bubblewrap, sockets to the host of a virtual machine, and the ways to make one unseen.
  `none` refuses those too.

**Names** are looked up at Quad9 (`9.9.9.9`), over the internet. Your own resolver is often
the router, which is out of reach, and would tell the names of your devices. The owner chose
this on 2026-12-30, with a switch to turn it off (`execution.quad9`). Off, the name server of
this computer is asked, and only its port 53 is open. Where a sandbox can't reach that one,
nothing runs: the office doesn't go back to Quad9 unasked.

**Where it can't be kept, nothing runs.** The result says why. That goes for Podman and
rootless Docker until somebody has tried them, for a computer without `nft`, and for
bubblewrap without `slirp4netns`. The office never takes something wider instead.

## Consequences

**What it doesn't do**

- Code with a network can send project files to anyone, in web requests or in the names it
  looks up. This is about what it can reach, not what it can tell.
- Whoever looks up the names sees which ones that code asks for. A network that
  blocks other resolvers leaves it without names, unless Quad9 is off.
- Your router also has a public address, which the office doesn't know. What the router shows
  there, to somebody inside, stays within reach. The same goes for a port it forwards.
- A company network with public addresses, reached through a VPN, looks like the internet,
  unless this computer has an address in it.
- `own_network` with bubblewrap allows sockets to a virtual machine's host, as it does this
  computer. On processors other than x86 and ARM of 64 bits, `none` does too.
- An office in a container sets the rules with its own image, and doesn't see the public
  addresses of the computer around it.

**Accepted**

- Sites that only have IPv6 can't be reached.
- On a Mac there is no `nft`, so `egress` is refused there.
- An office with Podman that had `egress` runs no code with a network until its owner chooses.
