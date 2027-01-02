# @svanschooten/ai-office-web

The web UI of [AI.Office](https://github.com/svanschooten/ai-office): the office in a browser, what waits for you, your projects and their teams, and everything that happens, live. A Vue app that speaks to the daemon only through the API ([`@svanschooten/ai-office-contract`](../../packages/contract)), styled with the tokens of [the design language](../../design/DESIGN.md).

| View | What it shows |
|---|---|
| First steps | Where an office without projects opens: connect a model and test it, see whether the sandbox works, choose a folder and hand in a project. Each step can be skipped, and **Not now** has this browser open on the inbox from then on |
| Inbox | Decisions (team proposals, plans, staff requests) and questions from the office, to answer or dismiss |
| Projects | Every project; create one with a description and a folder, or have one worker do a small job |
| Routines | Small jobs and projects at set times: what comes up, how each run went, and add, run, pause, change or remove one |
| Project | Its brief, team proposal or plan to approve, task board, message threads (write to its project manager or the CEO) and team; pause it, change its folder after you moved it, or cancel it. A small job has what its worker wrote or asks, to answer, give more budget or make it a project |
| Workers | Everyone hired, their state, and pause, resume, terminate or change the model |
| Lessons | What earlier reviews taught: the drafts that wait, to change, approve or reject, and the lessons of the office and of each project, to add, edit, make one of several or remove |
| Memory | What the office remembers of you: the suggestions that wait, beside the words of yours they come from, the facts, to add, change or remove, and whether it may suggest any |
| Building (preview, desktop) | The office building of [design/GAME.md](../../design/GAME.md): the whole building, an elevator with a floor per project, the workers at their desks by state, chat with them, and panels for the tasks, the plan and the messages; a lobby with the directory, the mail room, a calendar with the routines and a reception for small jobs and what happened while you were away, a penthouse with the CEO, your tray and a notebook with what the office remembers of you, and floors for accounting, HR, the library, the test lab, breaks, the archive and the engine room, whose control panel also checks the office's health |
| Benchmarks | Your own benchmark results beside the published and shared ones, by test or by model. `site/` has the page that shows them on the website |
| Activity | The office's events as they happen |
| Usage | Tokens and cost by project and model, and budgets |
| Audit | The hash-chained event log and its verification |
| Settings (admin) | Backends (add, change, test, models, remove, connect Anthropic or OpenAI) and what credit is left at each, the CEO's model, position templates as a form or as YAML, message templates with a preview, the search service behind `web_search`, `config.yaml` as a form with a safe restart, the names of workers, the signed-in browsers and access tokens, the health of the office (what is wrong first), its backups (turn them on, make one, look in one) and its log |

The bell in the top bar says what you are told of while you look elsewhere, and how: a popup, a sound and the number in the title of the tab ([more](../../docs/guides/notifications.md)).

It can be added to the home screen of a phone, and told there while it is closed ([more](../../docs/deployment.md#on-your-phone)). `public/sw.js` does that, and takes what Android's share menu hands over ([ADR-044](../../docs/decisions/044-sharing-from-android.md)); it keeps no pages, answers or files. The icons in `public/icons` are drawn from `favicon.svg`.

The theme switch in the top bar picks **Cyber** or **Retro**, and light, dark or the system's mode; the browser remembers it.

## Running it

It comes with [`@svanschooten/ai-office`](https://www.npmjs.com/package/@svanschooten/ai-office), in the same version: `ai-office start --web` starts it beside the daemon and `ai-office stop` ends both. To install only this server, for instance on another machine than the daemon's:

```bash
npm install -g @svanschooten/ai-office-web
ai-office-web
```

From a clone of the repository, build it and serve it next to a running daemon:

```bash
npm run build:web
npm run start:web
```

It listens on `http://127.0.0.1:5310` and passes `/api/v1` on to the daemon of this machine, so the page and the API share one origin. `ai-office open` opens it, signed in by a link that works once, within a minute. Or sign in with a token:

```bash
ai-office token create --name web --scopes read,interact,approve,admin
```

The daemon turns either into an `HttpOnly` session cookie: the page never holds the token. The session lasts 12 hours, or with **Remember this browser** (`ai-office open --remember`) until it is unused for 30 days, a year at most. Signing out ends it; a restart of the daemon doesn't.

| Option | Environment | Default |
|---|---|---|
| `--port` | `AI_OFFICE_WEB_PORT` | `5310` |
| `--host` | `AI_OFFICE_WEB_HOST` | `127.0.0.1` |
| `--daemon` | `AI_OFFICE_DAEMON` | the daemon of this machine, else `http://127.0.0.1:5300` |
| `--allowed-host` (repeatable) | `AI_OFFICE_WEB_ALLOWED_HOSTS` (comma-separated) | `localhost`, `127.0.0.1`, `[::1]` and `--host` |
| `--tls-cert`, `--tls-key` | `AI_OFFICE_WEB_TLS_CERT`, `AI_OFFICE_WEB_TLS_KEY` | none: plain HTTP |
| `--trusted-proxy` (repeatable) | `AI_OFFICE_WEB_TRUSTED_PROXY` (comma-separated) | none |
| `--record <file>` | | none: `start --web` gives it, to find the server again |

Without `--daemon` it reads where the daemon is from `endpoint.json` in the office's folder (`AI_OFFICE_HOME`, or `~/.ai-office`), so it follows a new port, accepts only the certificate recorded there, and answers to the daemon's `server.allowed_hosts`. With `--daemon` it stays at that address.

The server answers only to the host names it knows (against DNS rebinding); add the name you reach it by to `server.allowed_hosts` (**Settings → Office → Server**), or with `--allowed-host`. For a daemon over TLS with its own certificate authority, set `NODE_EXTRA_CA_CERTS`.

### Reaching it from another machine

Signing in sends a token, so, like the daemon, the server refuses a `--host` other machines can reach unless the connection is encrypted:

- by the server itself: `--tls-cert cert.pem --tls-key key.pem`, or
- by a proxy in front of it that terminates TLS, such as Caddy: `--trusted-proxy` with the proxy's address. Plain HTTP is then answered only from that proxy and this machine.

The session cookie is `Secure` either way: browsers keep it from `localhost` and `127.0.0.1`, and from anywhere else only over HTTPS.

### Who the daemon sees

The server tells the daemon who is asking in `X-Forwarded-For`; what a browser claims there is dropped, and only a `--trusted-proxy` may pass an address on. The daemon believes that header from its own machine unless its `server.trusted_proxy` is `false`, so a web server next to it needs no setting: failed sign-ins count against each browser, not against all of them at once.

With the web server on another machine, name it in the daemon's `config.yaml` (`server.trusted_proxy: <its address>`); otherwise every browser reaches the daemon from the web server's address, and one guesser can hold off everyone's sign-in for a minute.

## Developing

```bash
npm run dev:web              # from the repository root; Vite on :5310
```

Vite passes `/api/v1` to the daemon as the server does (`AI_OFFICE_DAEMON` to point elsewhere). The contract is used from its source, and the design tokens from [`design/sheets/tokens.css`](../../design/sheets/tokens.css), their one home.

```bash
npm run lint -w clients/web
npm run build -w clients/web  # type checks first
npm test -w clients/web       # after a build: the server's tests serve it
```

CI runs these when `clients/web`, the contract or the design tokens change.

## How it works

- `src/api/client.ts`: the API over `fetch`, with the session cookie and the `X-Requested-With` header the daemon asks of cookies.
- `src/api/live.ts`: the office snapshot, then the event stream from where it left off; each event refreshes the queries it made stale (`src/api/keys.ts`), so nothing polls. A lost stream is taken up again where it ended.
- `src/lib/states.ts`: how each worker, project and task state reads: label, tone and icon. A state never relies on color alone.
- `server/serve.mjs`: the static files and the API pass-through, with no dependencies; it sets a strict Content Security Policy.

Not yet: editing a team proposal's slots before approving it (`ai-office approve team` does).
