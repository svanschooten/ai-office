# @ai-office/contract

The HTTP API of [AI.Office](https://github.com/svanschooten/ai-office) as data and types: everything a client needs to talk to the daemon, whatever it runs on. It has no dependencies and uses no Node modules, so it works in a browser as well as in Node.

## What it holds

- `openapi.json`: the OpenAPI 3.1 description of `/api/v1`, generated from the daemon's routes. The daemon also serves it at `GET /api/v1/openapi.json`.
- `ApiClient`: a method for every route (`getHealth`, `getProjects`, `postProjects`, …) with the types of what each takes and returns, generated from `openapi.json`.
- `ApiTransport`, the base the client extends, and what every transport shares: `ApiRequestError` (the daemon answered with an error), `UnreachableError` (it did not answer), `FrameParser` for the event stream and `allPages` for lists.

## Using it

`ApiClient` leaves open how a request travels: extend it with `request` and `stream`.

```ts
import {
  ApiClient,
  ApiRequest,
  answerError,
  StreamFrame,
} from '@ai-office/contract';

class MyClient extends ApiClient {
  protected async request<T>(
    method: string,
    path: string,
    { query, body }: ApiRequest = {}
  ): Promise<T> {
    // send it, throw answerError(status, text) on a failure, return the parsed JSON
  }
  async *stream(
    query: object,
    signal: AbortSignal
  ): AsyncGenerator<StreamFrame> {
    // follow GET /events as server-sent events
  }
}
```

The `ai-office` CLI is one such client.

## Versions

The contract is generated together with the daemon and shares its version: use the same version of both. See the [API reference](https://github.com/svanschooten/ai-office/blob/master/docs/api.md), the [event catalogue](https://github.com/svanschooten/ai-office/blob/master/docs/events.md), and the [README](https://github.com/svanschooten/ai-office/blob/master/README.md#authentication) for authentication.

## License

MIT
