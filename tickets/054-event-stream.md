# 054 · Event stream (SSE and WebSocket)

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 5 · API | P0 | API | M | No realtime interface |

## Problem

Clients can only poll. Every frontend option (web, Flet, game) and `ai-office office watch` need live updates about workers, messages, queues and projects.

## Goal

One event schema delivered over SSE and WebSocket, which clients can resume from where they left off. Commands go over REST, state changes come back over the stream.

## Tasks

- [ ] `GET /api/v1/events` (SSE) and `GET /api/v1/ws` (WebSocket) stream rows from the event log ([022](022-event-log.md)) as `{ seq, ts, type, project_id, worker_id, data }`.
- [ ] Resume: `?since=<seq>` or SSE `Last-Event-ID` replays missed events, then continues live.
- [ ] Filters: `?project=&types=worker.*,message.*`. Events are filtered by the token's scopes and projects.
- [ ] Heartbeats (comment line or ping) every 15 seconds. Slow clients are disconnected once a buffer limit is reached; they can resume.
- [ ] WebSocket: server → client events only in the MVP. Commands still go over REST, which keeps a single path for validation and auth.
- [ ] Derived **snapshot** endpoints so clients can draw the initial state before streaming: `GET /api/v1/office/snapshot` (projects, workers with state and location data, queue depths).
- [ ] Documented in OpenAPI and an AsyncAPI-style markdown event catalogue.

## Acceptance criteria

- `curl -N -H "Authorization: Bearer …" /api/v1/events` shows a project's lifecycle live.
- Reconnecting with `Last-Event-ID` doesn't lose or duplicate events.

## Related

- Depends on: [022](022-event-log.md), [050](050-api-v1-contract.md), [051](051-authentication.md)
- Blocks: [062](062-cli-live-commands.md)
