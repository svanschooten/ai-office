# @svanschooten/ai-office-contract

The HTTP API of [AI.Office](https://github.com/svanschooten/ai-office) as data and types: everything a client needs to talk to the daemon, whatever it runs on. It has no dependencies and uses no Node modules, so it works in a browser as well as in Node.

## What it holds

- `openapi.json`: the OpenAPI 3.1 description of `/api/v1`, generated from the daemon's routes. The daemon also serves it at `GET /api/v1/openapi.json`.
- `ApiClient`: a method for every route (`getHealth`, `getProjects`, `postProjects`, …) with the types of what each takes and returns, generated from `openapi.json`. It leaves open how a request travels.
- `FetchApiClient`: `ApiClient` over `fetch`, ready to use. It builds the URLs, sends JSON, turns error answers into `ApiRequestError` and no answer into `UnreachableError`, applies timeouts and cancellation, `If-Match` and `ETag`s, refuses redirects and follows the event stream.
- What every client shares: `FrameParser` for server-sent events and `allPages` for lists.

## Using it

In a browser served by the daemon, signed in with its session cookie:

```ts
import { allPages, FetchApiClient } from '@svanschooten/ai-office-contract';

const api = new FetchApiClient({
  headers: () => ({ 'x-requested-with': 'ai-office-web' }),
});
const projects = await allPages(query => api.getProjects(query));

for await (const frame of api.stream({}, abort.signal)) {
  console.log(JSON.parse(frame.data ?? 'null'));
}
```

Anywhere else, name the daemon and send a token:

```ts
const api = new FetchApiClient({
  baseUrl: 'https://office.example:5300',
  headers: () => ({ authorization: `Bearer ${token}` }),
});
```

Every method takes, last, the options of one request: `timeoutMs` (60 seconds by default), `ifMatch` and `onVersion` for versions, and `signal` to cancel it. A cancelled request throws the signal's reason, not `UnreachableError`, so giving up is not taken for a daemon that is down; so does `stream` when its signal aborts.

The answers are not checked unless you ask: pass `validate`, which throws if an answer isn't what its request should give, and that answer becomes an `InvalidAnswerError`. It is told the `method`, the `path` as sent (`/projects/p_1/plan`) and the `route` as `openapi.json` names it (`/projects/{id}/plan`), the key to look a schema up by. What it returns, unless `undefined`, is what the caller gets, so a schema's defaults and transforms apply. An empty answer, such as a 204, reaches it as `undefined`:

```ts
const api = new FetchApiClient({
  validate: (answer, { method, route }) =>
    schemaFor(method, route)?.parse(answer),
});
```

To connect differently, override `connection()`: it returns, for each request, the origin, the headers and the `fetch` to use. The `ai-office` CLI does this to reach the daemon over its Unix socket or over HTTPS pinned to the daemon's certificate.

## Versions

The contract is generated together with the daemon and shares its version: use the same version of both. See the [API reference](https://github.com/svanschooten/ai-office/blob/master/docs/api.md), the [event catalogue](https://github.com/svanschooten/ai-office/blob/master/docs/events.md), and the [README](https://github.com/svanschooten/ai-office/blob/master/README.md#authentication) for authentication.

## License

MIT
