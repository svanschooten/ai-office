# ADR-027: Settings Managed From Clients

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-12-10

## Context

Backends, position templates, message templates and `config.yaml` are
already reloaded while the daemon runs, and backends and position templates
have API routes. But `config.yaml` can only be changed in the file, a backend
can't be removed, seven settings need a restart that nothing performs
safely, and the web UI has no page for any of it. A new user has to edit YAML
before the office does anything. The full proposal is in
[design/SETTINGS.md](../../design/SETTINGS.md).

## Decision

- The files stay the source of truth. The API writes the same files, through
  the same schema checks and the same apply step as the file watcher, and
  keeps comments and key order.
- `GET` and `PATCH /settings` manage `config.yaml`. An `admin`
  may change all of it (changed 2026-12-25): what gives agents or others more
  reach is refused until the request names what the user agreed to (`?confirm=`), for
  every client alike. Paths can't be used to reach other files: names are
  edited as a list, a log folder must be new, empty or the office's, and an
  embedding model folder must be in the home's `models/`.
- New `server` settings from a client are on trial for two minutes after the
  restart, as a mistake there can keep every client out: without a *keep* from
  one that got through, the previous ones come back, also in the file. Edits
  of the file itself are not on trial, since whoever makes them can correct
  them, and a server that restarts unattended must not go back by itself.
- A change applies between turns. A setting is reported as applied only if
  the running office follows it; the others are saved and marked as needing a
  restart.
- `GET` and `PATCH /ceo` set the CEO's backend and model, which no route
  changes today.
- `POST /office/restart` stops giving out turns, waits until none is running
  (or for `shutdown.timeout_seconds` with `now`), and starts the daemon
  again: through systemd's restart policy, by starting a new copy of itself,
  or by the container's restart policy. Work between turns is already
  recovered from `office.db`.
- A backend can be removed only when nothing uses it; the refusal names what
  does.
- Keys can be set through the API, never read back.
- A guided "connect a provider" flow uses API keys for Anthropic and OpenAI,
  not account sign-in.

## Consequences

- An office can be set up and run from the web UI alone.
- Two writers, the API and a person with an editor, change the same files.
  `ETag`s on the routes and the watcher's "nothing changed" check keep them
  from overwriting each other unseen.
- A restart from a hosted web UI depends on how the local daemon was
  started; the client has to say when it won't come back by itself.
