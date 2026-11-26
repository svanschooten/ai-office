# 052 · Authorization scopes and audit

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 5 · API | P0 | Security | S | S3 |

## Goal

Tokens are limited to what their client needs, and every change made through the API is attributable.

## Tasks

- [ ] Scopes:

  | Scope | Allows | Typical holder |
  |---|---|---|
  | `read` | status, projects, workers, boards, inbox, events | dashboards, a future game view |
  | `interact` | send messages to agents, answer questions | Flet, game |
  | `approve` | submit, approve, reject, pause, resume and archive projects; set budgets | you, the CLI |
  | `admin` | backends, positions, tokens, stopping the daemon | CLI on the host |

- [ ] A `requireScope()` middleware on every route. The scope per route is declared next to the route and included in OpenAPI (`security`).
- [ ] Optional project restriction: `projects: [id…]` on a token limits it to those projects.
- [ ] Every change made through the API emits an `api.mutation` event (token name, route, resource ID, result) to the event log ([022](022-event-log.md)).
- [ ] A test that walks the router fails if any route has no scope declared.
- [ ] A position template grants tools, so writing one needs `admin` wherever it happens: `POST /api/v1/positions`, and a `PATCH /api/v1/projects/:id/team-proposal` whose operations carry an inline `template` (the other proposal operations need `approve`).

## Acceptance criteria

- A `read` token gets 403 on approve, send and admin routes.
- `events export` shows who approved each plan.

## Related

- Depends on: [051](051-authentication.md), [022](022-event-log.md)
