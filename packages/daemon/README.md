# @svanschooten/ai-office-daemon

The daemon of [AI.Office](https://github.com/svanschooten/ai-office): the long-running process that holds the office. You will not usually install it yourself; `ai-office start` runs it, and the [Docker image](https://github.com/svanschooten/ai-office/blob/master/docs/operations.md) runs nothing else.

## What it holds

From lowest to highest layer; each imports only from the ones before it and from `@svanschooten/ai-office-core`:

| Layer      | Holds                                                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------------- |
| `store/`   | `office.db` (SQLite through libSQL): migrations and one repository per table                                |
| `runtime/` | The scheduler, turn runner, message service, budgets, model backends, execution sandboxes and wiki indexing |
| `tools/`   | What workers can do: files, web, code and commands                                                          |
| `agents/`  | The CEO, project managers and workers, and the `Office` that holds projects and teams                       |
| `api/`     | The HTTP server: authentication, the routes of `/api/v1`, server-sent events and WebSocket streams          |

`composition.ts` builds all of it from the configuration; `server.ts` runs it as a process.

## Running it

```bash
node node_modules/@svanschooten/ai-office-daemon/dist/server.js          # in the foreground
node node_modules/@svanschooten/ai-office-daemon/dist/server.js --check  # check the configuration and exit
```

It reads its configuration from `AI_OFFICE_HOME` (default `~/.ai-office`) and listens on `127.0.0.1:5300`. The [operations guide](https://github.com/svanschooten/ai-office/blob/master/docs/operations.md) covers running it as a service, in Docker and on another machine.

## The API

Clients reach the daemon only through its API, described by `openapi.json` in [`@svanschooten/ai-office-contract`](https://www.npmjs.com/package/@svanschooten/ai-office-contract), which also holds a client for it. See the [API reference](https://github.com/svanschooten/ai-office/blob/master/docs/api.md) and the [event catalogue](https://github.com/svanschooten/ai-office/blob/master/docs/events.md).

## License

MIT
