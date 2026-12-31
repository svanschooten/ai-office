# MCP servers that the office runs itself

Phase 32. [Roadmap](../roadmap.md)

**An MCP server that is a program, without a bridge** (2026-12-31). It is the fourth step of
[ADR-033](../decisions/033-connections.md), designed there and not built.

What was decided stays: it runs in a container of its own, and never on the computer itself. It sees
no project, no home folder and no key but its own. Its version is fixed. The office shows the whole
command and what it may reach, and asks. Without Docker or Podman there are none.

To design first, with the owner's yes, as the decision doesn't say it:

- **Reaching a program on your computer,** such as Blender, Godot or Foundry VTT. The decision only
  knows no network, or a network with your own in it. Can a server get one address and port, and
  nothing else? And from WSL, a program in Windows?
- **Where the program comes from:** most are started with `npx` or `uvx`, which download at each start.
  With a fixed version it is fetched once, when you add it.
- **A server that needs files,** such as the folder of a game. It sees none now. A folder that you
  choose, or not at all?
- When it starts and stops, what it may use of memory and processor, and what you see when it fails.

Try it with the three above before it is called done. In the CLI first, then the web UI and the
building.
