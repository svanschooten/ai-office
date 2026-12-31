# Wait for a model server, and resume all at once

Phase 29. [Roadmap](../../roadmap.md)

After [when things stop](29-when-things-stop.md), both asked for by the owner:

- **Wait:** a model server or network that is away uses up no attempts and blocks no task. The
  user is told once per backend, and the work goes on by itself when it answers again.
- **Resume all at once:** `ai-office project resume --all`, and the same in the web UI and the
  building, for the projects that a stop or crash of the office paused.

## What was decided

- A backend is waited for when a call gives up, after its retries, and the server can't be reached: no
  connection, or no answer to a look at its list of models (no key sent). A server that answers but
  does no work counts as before.
- Looks go from 5 seconds to a minute apart. The notice comes after a minute, once per wait, and at
  most once an hour for a server that comes and goes.
- What is waited for is kept in the office's state, so a restart goes on waiting.
- `resume --all` takes only the projects with the pause reason of a stop or crash.
