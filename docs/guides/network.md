# What programs of your workers can reach

Set it for the office under **Settings, Office**, or for one position in its template. The key is `execution.network`.

| Value | Reaches |
|---|---|
| `none`, the default | No network |
| `egress` | The internet, but not your router, other computers in the house or this one |
| `own_network` | The internet, your own network and, with bubblewrap, all of this computer |

## The internet only

- It needs Linux with `nft` (package `nftables`), and with bubblewrap also `slirp4netns`. With Podman, rootless Docker or on a Mac the office can't guarantee it yet: such programs don't run there, and say why.
- When [the office itself runs in a container](../operations.md#in-a-container), `nft` has to be in that image and on the host. The office's own image doesn't have it.
- It has no IPv6, as computers at home have public addresses there.
- Names are looked up at Quad9, unless you [turn that off](#who-looks-up-names).
- Code with internet can still send files of its project out. Leave it at `none` where that matters.

## Who looks up names

A program with the internet only asks somebody which address belongs to a name such as `example.com`. You choose who, with `execution.quad9` under **Settings, Office** or:

```bash
ai-office office quad9 off
```

| `quad9` | Who looks up | What it means |
|---|---|---|
| on, at first | Quad9 (`9.9.9.9`), a public service | Quad9 sees the names. Names of devices in your house don't work. |
| off | The name server this computer uses itself | Your router or provider sees the names. A program can look up the devices in your house by their full name, such as `nas.fritz.box`, but not reach them. |

It takes a restart of the office, as the other settings of the sandbox do.

With Quad9 off, a program may reach that name server on port 53, and nothing else of it. The office takes it from `/etc/resolv.conf`. Where a sandbox can't reach it, nothing runs and the result says why; the office never goes back to Quad9 by itself. That happens:

- **In WSL, with Docker.** WSL's own name server (`10.255.255.254`) doesn't answer there. With bubblewrap it does.
- **With a name server on this computer** at an address that starts with `127.`. The one of systemd-resolved, as on Ubuntu, is no problem: the office takes the server that it asks itself.
- **With only an IPv6 address.**

Turn Quad9 on again, or put the address of a name server that can be reached, such as your router's, in `/etc/resolv.conf`. WSL writes that file itself, unless `/etc/wsl.conf` has `generateResolvConf = false` under `[network]`.

## Your own network too

The office asks for a yes when you choose it. For a position, that yes is for the template as it is then. After you change its file by hand, or with a template from a project's folder, give it again:

```bash
ai-office position allow-network <id>
```

Until then, no program with a network runs for that position.

To take the yes back, press **Take back your yes** at the position in the web UI or the building, or:

```bash
ai-office position allow-network <id> --withdraw
```

That goes for its earlier versions too, which workers hired before may still have. It counts from the next program; one that runs now goes on.

## With the office in a container

`egress` works from the office's own image, over the Docker socket you give it: `nft` is in the image, and the office's container needs no other rights. Two things differ, as the office only sees its container's network:

- It doesn't know the addresses of the computer around it. Private ones are always refused, but if that computer has a **public** address, as a rented server does, programs can reach what it serves there.
- With Quad9 off, it asks the name server that Docker gave the container. In a Docker network of your own that is `127.0.0.11`, which a sandbox can't reach, so then nothing runs.
