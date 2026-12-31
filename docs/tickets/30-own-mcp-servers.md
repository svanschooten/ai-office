# Your own MCP server, easier to add

Phase 30. [Roadmap](../roadmap.md)

**Connections that come ready-made, and MCP servers of your own, apart from each other**
(2026-12-31). A server of your own now hides behind "Another address" at the end of a list, and
the [guide](../guides/connections.md) has one paragraph about it.

- **The form has two parts:** *Ready-made* (GitHub, GitLab, Gmail, Google Calendar) and *Your own MCP
  server*. The building too, and the help of the CLI.
- **Help with the address:** what it looks like, when to say that it is on your own network, and that
  from WSL `127.0.0.1` is usually not the Windows it runs in. When it can't be reached, the error
  says so as well.
- **Servers without an address:** many are a program that the AI tool starts itself, such as several
  for Blender, Godot and Foundry VTT. A bridge such as
  [Supergateway](https://github.com/supercorp-ai/supergateway) gives one an address. Try that with the
  office first, with one of these, and write down only what worked. The bridge listens on this
  computer only, as whoever reaches it can use the server.
- **What the guide warns of:** a tool that runs code in Blender or Godot runs it on your computer,
  outside the sandbox. Keep such a tool on *ask first*.
- **The tutorial** gets a short part on connections, a ready-made one first. The website gets a line.

Servers that the office starts itself come [in 1.1.0](32-mcp-servers-here.md).
