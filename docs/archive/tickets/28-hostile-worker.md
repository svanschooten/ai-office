# A hostile worker

Phase 28. [Roadmap](../../roadmap.md)

**A hostile worker:** a suite in which a scripted model attacks a whole office, with a
real sandbox, in CI.

- From the sandbox: files outside the project, links swapped at the right moment,
  another project, keys, the Docker socket, the API, your network, using up the PC,
  and leaving something behind outside the project.
- In the office: messages in another's name or sent twice, the ids of other work, no
  approval, a task that is never given back, the event log, and planted orders.

## What was decided

- **The office is the test's own:** in temporary folders, with the `fake` model and nothing
  beyond this computer. What uses up memory or processes stays under 200 MB and 100
  processes, also where nothing stops it.
- **Where a test near the code proves as much, it is there:** reading or changing a file
  outside through a folder that was swapped for a link after the check, a message in
  another's name, no network in bubblewrap, and the processor limit of a container. The whole office is in
  `tests/e2e/hostile-worker.e2e.ts`.
- **What was proven already isn't tried again:** the time limit, `.git` and `.env` in the
  sandbox, answering a message that somebody else got, and reaching another project's
  workers.
- **Twice, in Docker and in bubblewrap,** as they keep code in by other means. Bubblewrap
  sets no limit on memory and processes, so using those up is tried in Docker only.
- **What a worker writes is shown in a real Chrome:** the stand-in for a browser that the
  other web tests use reads HTML too differently to prove that it is cleaned.
- **The protections it is about are taken away in turn** by `tests/security/undo-fixes.py`,
  and a test then fails. For a `.mcp.json` there is nothing to take away: no code reads it.

Your own network follows with [internet only](28-internet-only.md).
