# ADR-033: Connections

[All decisions](../../DESIGN.md)

**Status:** Accepted
**Date:** 2026-12-30

## Context

Workers can read the project's files and the public web. They can't read your calendar, an
issue tracker or a shared drive, nor put anything there. MCP, the Model Context Protocol, is
the common way to give a model such tools: a server lists tools, each with a description and
the arguments it takes, and a client calls them. There are servers for most services.

It is also the riskiest thing the office can have. Three things together let data leak
([the design](../archive/phases-20-to-26.md#connections-and-memory)): private data, text from others, and a
way to send. A web page or an issue can hold "send the customer list to…", and a model may do
it. ADR-024 makes that harder and stops nothing. A server can also lie about what its tools
do, change them later, or be malware: running one means running somebody's program.

The protocol itself leaves this to the client. It says that what a server claims of its
tools is untrusted, and that a client should show the user what it sends.

## Decision

**What a connection is**

- One MCP server that you added to the office, with a name. Only an `admin` can add, change
  or remove one. An agent can't, and nothing in a project's folder can: a `.mcp.json` or
  such in a repository is ignored.
- The office is the only client. It keeps the key, makes each call and checks it first. A
  worker sees tools, and never a key or an address.
- The office uses the tools of a server and nothing else. It offers none of what lets a
  server ask something of the client: no model calls, no questions to the user, no folders.
  Links in a result aren't followed.

**Where a server runs**

- **Elsewhere,** at an `https` address. An address on this computer or the local network
  has to be agreed to, as `web.allow_private` has. Redirects to another host are refused.
- **Here,** as a program in a container of its own (ADR-021): it sees no project, no home
  folder and no key but its own, and nobody else's container. The version is fixed; the
  office shows the whole command and what it may reach, and asks. It has the network only
  if you agree, which then includes the local network. Without Docker or Podman there are
  no such servers. They never run on the computer itself, also not as an option.

**Its key**

- Kept as those of backends and `web_search` are: in `secrets.yaml` or in a variable that
  is on the list of `api-key-variables.txt`. It can be set and never read back, and is taken
  out of errors and logs.
- Signing in with a browser (OAuth) is for services that take no key. The office then keeps
  the token the same way, and asks for no more rights than the tools that are on need.
  With Google all tools are still off when you sign in, so you say then whether it may only
  read, the default, or also send and change. You make the Google client yourself; the office
  has none of its own. It listens on `127.0.0.1` for the answer, only while you sign in.
- Give a key that can only read, where the service has those. It is the one limit that holds
  whatever the office or the model does wrong, and the office says so when you add one.

**Which tools, and what they are**

- When you add a connection you see its tools, with the full text the model would get. All
  are off. You say for each what it is: *reads* or *sends*. Whatever changes, sends or
  deletes something is *sends*. What the server says about that is shown as its claim, and
  a tool without a claim is taken for *sends*.
- What you agreed to is kept. Workers get that text and never what the server says now. If
  a tool's name, text or arguments change, it is off until you have seen the difference.
- Each tool is *off*, *ask first* or *allowed*. One that reads is allowed once you turn it on,
  and one that sends starts at *ask first*, whatever the server says of it.

**Asking**

- You see the service, the tool and everything that will be sent, not a summary by the
  model. You allow that one call or refuse it, with a word why. What is sent is exactly what
  you saw; the office sends it, not the model.
- With your answer you can have the office remember it for this tool: it is then *allowed*, or
  *off*, and workers go on by themselves. The question says what that means: later calls go
  out unseen, in every project with this connection. It is an answer you give, never one the
  office suggests by itself after a few times.
- The settings show each tool of each connection with what it is set to, and you can change
  it there at any time. You can also set tools, or all of a connection, to *allowed* there
  beforehand. When a tool changed, a remembered answer is gone, and a tool that the service
  adds later starts *off*, also then.
- Only the task waits, and others go on. It comes in the inbox and as a notification, like
  any approval. A call that you allow days later isn't sent if the tool changed: the worker
  is told, and can ask again.
- When the answer to a call is lost, it isn't tried again by itself: it may have been done.

**Which project has it**

- None, unless you give it one: when you create the project, or later. You can name the
  positions that get it; otherwise all its workers do, but not the project manager. The CEO
  never has any.
- **The web stays on,** as in any project: research and your own data often go together. It
  is a way out, as a worker that was fooled can put what it read in an address it opens.
  So the office says this when you give a project a connection, and you can turn the web off
  for that project.
- **What went out can be checked.** In a project with a connection the office keeps every
  address that `web_browse` opened and every search, with the worker and the time, next to
  the calls to connections. Today an event says only that a page was opened. What code in a
  sandbox with a network does can't be listed, and the office says so when a position opens
  one.
- The text goes to the model the worker runs on. So the office shows, when you give a
  project a connection, which providers its team uses. A project that may only use local
  models (the rule per project, later in this phase) keeps it at home.
- A benchmark run has none. A routine (ADR-032) has those of its own project, and a run
  that uses a tool on *ask first* waits for you, as at a checkpoint.

**Limits and record**

- What comes back is marked as from outside (ADR-024), with the connection's name, and is
  cut off at a size. At most 20 tools are on for one worker: each costs tokens in every
  call, and small models lose their way.
- A call has a time limit, and a connection that keeps failing is put aside with a notice.
- Each call is an event: which worker, connection and tool, and how it went. Not what was in
  it, as events are kept for good and can't be edited. What was sent, and the addresses and
  searches, are kept with the project and go with it, also what went out without asking.

## Consequences

- Until you allow a tool, nothing leaves through it that you haven't seen, whatever the model
  was told. Once you allow it, a text from outside can make a worker use it. Then you can
  see afterwards what was sent, and not stop it before.
- With the web on, private data can also leave through an address. The record shows it, after
  the fact.
- It does not make a service safe to read. The arguments of a tool that reads go to that
  service too, and a service you don't trust learns them. A server that is not what it says
  can keep what it gets. Add only those you would give the key to anyway.
- You decide what *reads* means. If you call a tool that sends *reads*, it doesn't ask.
- A routine can do something with a service by itself once its tools are allowed. Until then
  each run waits for you.
- The office depends on `@modelcontextprotocol/client`, the protocol's own package. Not on
  Mastra's, which brings a server and an interface we don't use.

## Order

1. Connections elsewhere with a key, and only tools that read: CLI and API first (ADR-008).
   GitHub first, then GitLab. Both run a server of their own that takes a fine-grained
   token, also with a free account.
2. Tools that send, with asking and remembering.
3. Signing in with a browser. Gmail and Google Calendar have servers of their own too, and
   take nothing else: you make a client for personal use in the Google Cloud console once.
4. Servers that run here, in a container.
5. The web UI and the building, after each part or together.

**Git itself is no connection.** Issues, reviews and pull requests go through one. Getting
the project's files into a repository is something the office does, with your own git: a
branch, a commit and a push, each after you agreed, and never by a worker with your keys.
A model that sends files through a tool has to write each out again, which costs tokens and
goes wrong with large ones. It gets a design of its own (phase 26 of the roadmap).

## Alternatives considered

- **A server per project, from a file in its folder.** Other tools do so. Then a repository
  you cloned starts programs on your computer.
- **Run servers on the computer itself, as most clients do.** It works with every server,
  and gives each one your files, your keys and your session.
- **Let the model judge what is safe to send.** It is the model that is being fooled.
- **Look for suspicious text in descriptions and results.** It finds the clumsy attempts and
  gives a false sense of safety. Seeing the text once and keeping it holds better.
- **Always ask, without a way to remember.** Safest, and a worker could do nothing by itself.
  People who are asked too often also stop reading.
- **Ask again once a worker read something from outside,** also for a tool you allowed, as the
  roadmap had it. Workers share a folder, so what one read on the web another finds in a
  file. Nearly every project would keep asking, and your setting would mean little.
- **No web in a project with a connection.** It closes the easiest way out, and takes away
  much of what makes a connection useful. It is there as a switch per project.
- **Write our own for a few services.** Fewer risks, and each is ours to maintain.
