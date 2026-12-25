# Event stream

Every meaningful change in the office is one event. They are kept in an append-only log and delivered live over two channels, which carry the same events:

| Channel            | Address              | Frames                                                  |
| ------------------ | -------------------- | ------------------------------------------------------- |
| Server-sent events | `GET /api/v1/events` | `id: <seq>` and `data: <event>`; `: ping` every 15 s    |
| WebSocket          | `GET /api/v1/ws`     | one JSON event per text message; ping frames every 15 s |

Commands go over the [REST API](api.md), state changes come back over the stream. A message sent to a WebSocket closes it.

## Event

```json
{
  "seq": 42,
  "ts": "2026-01-01T12:00:00.000Z",
  "type": "project.status_changed",
  "actor": "ceo",
  "project_id": "…",
  "worker_id": "…",
  "data": { "from": "analyzing", "to": "proposed" }
}
```

- `seq` increases by one per event in the log. A filtered stream skips numbers.
- `actor` is who caused it: `ceo`, `user`, `system`, `api` or `worker:<id>`.
- `project_id` and `worker_id` are present when the event is about one.
- New types and new `data` fields may be added: ignore what you don't know.

## Connecting

Authenticate with `Authorization: Bearer <token>` (scope `read`). A browser, whose `EventSource` and `WebSocket` can't send headers, first gets a single-use ticket from `POST /api/v1/auth/stream-ticket` and adds `?ticket=`. A page of another origin must be listed in `server.cors_origins`.

```bash
curl -N -H "Authorization: Bearer $AI_OFFICE_TOKEN" http://127.0.0.1:5300/api/v1/events
```

| Query                         | Meaning                                                                           |
| ----------------------------- | --------------------------------------------------------------------------------- |
| `since=<seq>`                 | Replay the events after this one, then continue live. Without it, only new events |
| `project=<id>`                | Only this project's                                                               |
| `worker=<id>`                 | Only this worker's                                                                |
| `types=worker.*,message.sent` | Only these types; `*` ends a prefix                                               |

## Resuming

Remember the `seq` of the last event you handled. After a disconnect, connect again with `since=<seq>` (an SSE client that reconnects by itself sends `Last-Event-ID`, which wins over `since`). Nothing is lost or sent twice.

A ticket works once, so a browser's `EventSource` can't reconnect by itself: it retries the same URL, its used ticket gets a 401 and it gives up (`readyState` becomes `CLOSED`). Handle `error` yourself: when the source is closed, fetch a new ticket and open a new `EventSource` with `since=<seq>` of the last event you handled.

```js
let last = snapshot.seq;
async function connect() {
  const { ticket } = await post('/api/v1/auth/stream-ticket');
  const source = new EventSource(
    `/api/v1/events?ticket=${ticket}&since=${last}`
  );
  source.onmessage = e => {
    const event = JSON.parse(e.data);
    last = event.seq;
    apply(event);
  };
  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED) setTimeout(connect, 3000);
  };
}
```

A `since` or `Last-Event-ID` after the last event in the log is answered with `409 conflict`: the client followed another log (another office, or this one before a restore). Start again from the snapshot.

To start from scratch, `GET /api/v1/office/snapshot` returns the projects, the workers, the CEO and a `seq`. A worker's location in the office is its `projectId`, `team` and `workstream` (and `lead` for a team's lead); its state is `status` and `waitReason`, and `queueDepth` counts the messages waiting for it. Its `role` tells a project manager from the other workers. The CEO is not a worker, so it is in `ceo`, with its own `status`; no `worker.status_changed` tells of it. It works from a `turn.started` with `actor: ceo` until the `turn.finished`. A token limited to projects gets no `ceo`. Draw that, then follow the stream with `since=<seq>`. The snapshot may already include a change that the stream repeats, so apply events as updates.

The server ends a stream when its token is revoked or expires (reconnecting then fails with 401), when the office stops, and when the client falls too far behind. A token can hold 20 streams.

## What a token sees

A token limited to projects receives only their events; `project=` with another project gives an empty stream, as the lists of the REST API do. `api.mutation`, `config.updated` and `position.updated` go to tokens with `admin` and no project limit.

## Catalogue

### Projects

| Type                      | When                                                                                           | `data`                                                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `project.created`         | A project was submitted                                                                        | `name?`, `rootDirectory`                                                                                      |
| `project.updated`         | A project's details changed                                                                    | `fields`                                                                                                      |
| `project.status_changed`  | A project moved to another state                                                               | `from`, `to`                                                                                                  |
| `project.paused`          | A project was paused                                                                           | none                                                                                                          |
| `project.resumed`         | A project was resumed                                                                          | none                                                                                                          |
| `project.deleted`         | A project was deleted                                                                          | none                                                                                                          |
| `project.analyzed`        | The CEO analysed a project                                                                     | `teamId`, `positions`                                                                                         |
| `project.plan_approved`   | You approved the execution plan                                                                | none                                                                                                          |
| `project.plan_rejected`   | You sent the plan back to be revised                                                           | `reason`                                                                                                      |
| `project.checks`          | The required [checks](../SCHEMAS.md#checks) ran on the result, before the project is completed | `passed` (whether none failed), `results` (each with `id`, `outcome`, `required`, `exitCode?`, `durationMs?`) |
| `project.completed`       | The lead declared the project done                                                             | none                                                                                                          |
| `project.cancelled`       | You called a project off                                                                       | none                                                                                                          |
| `project.archived`        | A project was archived                                                                         | none                                                                                                          |
| `project.status_reported` | A project manager reported                                                                     | `status`, `done`, `next`, `blockers`, `risks`                                                                 |
| `project.manager_lost`    | A project lost a manager                                                                       | `workerId`, `reason`                                                                                          |

### Tasks

| Type           | When                                        | `data`                                                                                                                                                                                                |
| -------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `task.created` | A task was put on the board                 | `taskId`, `to` (status), `owner?`                                                                                                                                                                     |
| `task.updated` | A task changed                              | `taskId`, `from?`, `to`, `owner?`                                                                                                                                                                     |
| `task.checks`  | A task's [checks](../SCHEMAS.md#checks) ran | `taskId`, `owner?`, `sentBack` (whether failed required checks sent it straight back), `results` (each with `id`, `outcome`: `passed`, `failed` or `not_run`, `required`, `exitCode?`, `durationMs?`) |

### Staff

| Type              | When                        | `data`                                          |
| ----------------- | --------------------------- | ----------------------------------------------- |
| `staff.requested` | More staff was proposed     | `requestId`, `positionId`, `count`, `replaces?` |
| `staff.approved`  | Proposed staff was approved | as `staff.requested`                            |
| `staff.rejected`  | Proposed staff was rejected | as `staff.requested`                            |

### Teams

| Type                  | When                          | `data`                                                     |
| --------------------- | ----------------------------- | ---------------------------------------------------------- |
| `team.proposed`       | A team was proposed           | `teamId`, `positions`                                      |
| `team.approved`       | A team proposal was approved  | `teamId`                                                   |
| `team.rejected`       | A team proposal was rejected  | `teamId`, `reason?`                                        |
| `team.overridden`     | You changed a proposal        | `teamId`, `operation`, `slotId?`, `templateId?`, `detail?` |
| `team.status_changed` | A team moved to another state | `teamId`, `from`, `to`                                     |
| `team.updated`        | A team's fields changed       | `teamId`, `fields`                                         |

### Workers

| Type                    | When                                                                              | `data`                        |
| ----------------------- | --------------------------------------------------------------------------------- | ----------------------------- |
| `worker.hired`          | A worker was hired                                                                | `name`, `position`, `teamId?` |
| `worker.recovered`      | A worker was brought back after a restart                                         | `name`, `position`            |
| `worker.status_changed` | A worker moved to another state                                                   | `from?`, `to`                 |
| `worker.terminated`     | A worker was terminated                                                           | `name`                        |
| `worker.reloaded`       | A worker moved to another template version, or to newer versions of its playbooks | `from?`, `to`, `playbooks?`   |

### Messages

| Type                | When                                                             | `data`                                                                                                                                                                                                                                                              |
| ------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `message.sent`      | A message was stored for its recipient                           | `messageId`, `from`, `to`, `intent`, `subject`                                                                                                                                                                                                                      |
| `message.delivered` | The recipient took a message                                     | as `message.sent`                                                                                                                                                                                                                                                   |
| `message.failed`    | A message could not be delivered or handled                      | as `message.sent`, plus `reason`; when it won't be tried again, `dead: true` and `cause`: `model` (a model call failed), `agent` (the agent failed on it some other way), `store` (the office could not read or save the turn) or `lease` (its turn never finished) |
| `message.closed`    | A notice or question in your inbox was settled without an answer | as `message.sent`, plus `status`: `cancelled` when you dismissed it, `completed` when what it told of is over. Not for every notice the office closes itself                                                                                                        |

### Turns

| Type                  | When                                      | `data`                                                                      |
| --------------------- | ----------------------------------------- | --------------------------------------------------------------------------- |
| `turn.started`        | An agent's turn began                     | `messageId`, `messageType`, `turnId?`, `messageIds?`                        |
| `turn.finished`       | A turn ended                              | as `turn.started`, plus `ok`, `durationMs`, `error?`                        |
| `turn.unbacked_claim` | An answer claimed a call that did not run | `turnId`, `unbacked` (the tools), `markup` (it held a call written as text) |

### Model calls

| Type       | When               | `data`                                                                                                                  |
| ---------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `llm.call` | A model was called | `backend`, `model`, `durationMs`, `ok`, `error?`, `inputTokens?`, `outputTokens?`, `cachedTokens?`, `cacheWriteTokens?` |

### Tools

| Type        | When                 | `data`                               |
| ----------- | -------------------- | ------------------------------------ |
| `tool.call` | A worker used a tool | `tool`, `durationMs`, `ok`, `error?` |

### Backends

| Type                  | When                                           | `data`                                 |
| --------------------- | ---------------------------------------------- | -------------------------------------- |
| `backend.unavailable` | A backend can't be used; its agents are paused | `backend`, `model?`, `reason`, `error` |
| `backend.resumed`     | Agents of a backend were resumed               | `backend`                              |

### Budgets

| Type              | When                | `data`                   |
| ----------------- | ------------------- | ------------------------ |
| `budget.exceeded` | A budget is used up | `scope`, `limit`, `used` |
| `budget.warning`  | A budget runs low   | `scope`, `limit`, `used` |

### Positions

| Type               | When                                | `data`                                                                                   |
| ------------------ | ----------------------------------- | ---------------------------------------------------------------------------------------- |
| `position.updated` | A position template changed (admin) | `positionId`, `level`, `version?` (unset when removed), `network?` (`egress`), `images?` |

### Lessons

| Type              | When                                                                       | `data`                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `lesson.proposed` | A lesson was drafted from a completed project's reviews, and waits for you | `proposalId`, `position`, `text`, `replaces` (the text of the lesson it changes)                                              |
| `lesson.dropped`  | A draft was left out, as it is much like one you turned down or removed    | `position`, `text`, `like` (the one you don't want)                                                                           |
| `lesson.approved` | You approved a draft; `lesson.changed` has what was written                | `proposalId`, `lessonId`, `drafted` (the drafted text, when you approved another)                                             |
| `lesson.rejected` | You turned a draft down                                                    | `proposalId`, `position`, `text`                                                                                              |
| `lesson.changed`  | You changed the lessons; one of the office's own has no project            | `action` (`added`, `replaced`, `edited` or `removed`), `lessonId`, `position`, `text`, `was` (the texts it took the place of) |

### Configuration

| Type                       | When                                                                                                                                                            | `data`                                                                                                                                                 |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `office.started`           | The daemon started; with `error`, it could not use the saved settings and runs with the previous value of the `refused` ones, or of all when `refused` is empty | `refused?` (names of settings), `error?`, `trial_until?` (as for `office.restarted`)                                                                   |
| `office.restarting`        | A restart was asked for: no new turns start                                                                                                                     | `when` (`quiet` waits for running turns, `now` winds them down)                                                                                        |
| `office.restarted`         | The office started again with the settings as saved; with `error`, it could not and runs with the previous value of the `refused` ones                          | `refused?` (names of settings), `error?`, `trial_until?` (new `server` settings are on trial until then)                                               |
| `office.restart_cancelled` | A restart was called off before the office stopped; turns are given out again                                                                                   | `reason` (`asked`, or `invalid_settings` when the settings saved while it waited don't load), `error?`                                                 |
| `server.trial`             | New `server` settings that were on trial are kept, or the previous ones come back                                                                               | `state` (`kept`, `undone`), `reason?` (`asked`, or `expired` when nobody kept them)                                                                    |
| `config.updated`           | Configuration changed (admin): `reload` from the file, `update` through the API                                                                                 | `file`, `key?` (a backend), `keys?` (the settings changed), `confirmed?` (those that give workers or others more reach, which you agreed to), `action` |

### API

| Type           | When                                           | `data`                                                                 |
| -------------- | ---------------------------------------------- | ---------------------------------------------------------------------- |
| `api.mutation` | A change was asked for through the API (admin) | `method`, `path`, `route`, `resourceId?`, `status`, `token`, `tokenId` |
