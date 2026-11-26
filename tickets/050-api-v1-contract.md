# 050 · API v1 contract

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 5 · API | P0 | API | L | S3 (mass assignment), missing 404s, minimal OpenAPI |

## Problem

- Routes have no version and only partial validation. `PATCH /projects/:id` and `/projects/:id/team` copy the raw request body onto internal objects.
- `GET /projects/:id` for an unknown ID returns 200 with an empty body.
- Responses expose internal objects (worker config, backends including keys).
- `openapi.json` is 3 KB of JSDoc stubs. `POST /projects` and `POST /projects/project` are duplicates.
- Errors are untyped strings.

## Goal

A versioned, fully validated REST contract described by OpenAPI, which any frontend (web, Flet, game engine) and the CLI can generate a client from.

## Tasks

- [x] Prefix every route with `/api/v1`, grouped by resource: `projects`, `projects/:id/team-proposal`, `projects/:id/tasks`, `workers`, `messages` (send, list with filters, board view), `inbox`, `positions`, `backends`, `usage`, `events`, `tokens`, `office` (status, stop).
- [x] Zod schemas for every params, query and body object, and an explicit response object per resource. Updates accept only listed fields.
- [x] Generate OpenAPI 3.1 from the same schemas (for example `@asteasolutions/zod-to-openapi`). Serve it at `/api/v1/openapi.json`. A CI check fails if the committed spec is out of date.
- [x] Error format: `{ error: { code, message, details? } }` with the right status codes (400, 401, 403, 404, 409 for an invalid state transition, 422, 429).
- [x] Pagination with `?cursor=&limit=` on lists. `ETag` and `If-Match` on mutable resources to prevent lost updates.
- [x] Remove the old unversioned routes once the CLI uses the generated client ([060](060-cli-foundation.md)). Removed now, with the hand-written client moved to `/api/v1`: unversioned routes would have bypassed authentication ([051](051-authentication.md)). 060 replaces the client.

## Acceptance criteria

- Every route has a Zod schema, and no handler reads `req.body` without one (enforced by a test that walks the router).
- `openapi.json` validates and is up to date in CI.

## Related

- Depends on: [014](014-secrets-handling.md), [015](015-network-lockdown.md), [025](025-lifecycle-state-machines.md)
- Blocks: [051](051-authentication.md), [054](054-event-stream.md), [060](060-cli-foundation.md)
