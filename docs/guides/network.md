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
- Names are looked up at Quad9 (`9.9.9.9`), so names of devices in your house don't work. Quad9 sees which names a program asks for.
- Code with internet can still send files of its project out. Leave it at `none` where that matters.

## Your own network too

The office asks for a yes when you choose it. For a position, that yes is for the template as it is then. After you change its file by hand, or with a template from a project's folder, give it again:

```bash
ai-office position allow-network <id>
```

Until then, no program with a network runs for that position.
