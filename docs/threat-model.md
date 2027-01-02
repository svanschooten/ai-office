# The threat model

What the office promises when something in it turns against you, what keeps each promise, and which test proves it. The tests and the audit go by this page. The [short version](../README.md#security-model) is in the README; the limits of the sandbox in full are in [SCHEMAS.md](../SCHEMAS.md#execution-sandbox).

The rule behind all of it: **a model is never the thing that stops an attack.** It may be fooled, or hostile from the start. What holds has to be code of the office, the sandbox, or you.

## The lines

```mermaid
flowchart LR
    You -->|token or session| API
    subgraph Computer[Your computer]
        subgraph Office[The office: one process, your account]
            API --> Tools[Tools and file guard]
            Keys
        end
        Tools --> Project[Project folder]
        Tools --> Sandbox[Sandbox: agents' code]
        Sandbox -->|mounted| Project
        Git[Your own git]
    end
    API -->|after your yes| Git
    Office -->|project text, its key| Providers[Model providers]
    Tools -->|checked calls| Connections
    Tools -->|public addresses| Web
```

- **The office** runs as you, and can do what you can. It is trusted; no agent's code runs in it.
- **The sandbox** is not trusted. It has the project folder, and nothing else of yours.
- **The computer** is trusted: its administrator, your account, and the container engine.
- **Providers** read what they are sent. Their answers are not trusted.
- **Connections** and the web are not trusted. The office makes each call to them, never the model.

Tests are named by file. Those without a folder are in `packages/daemon/tests/`, and code without one is in `packages/daemon/src/`.

## A hostile model, or a worker that is taken over

These are one threat: the worker calls every tool it has, with the worst arguments.

| Promise | What keeps it | Test |
|---|---|---|
| It has only the tools of its position and its role | `tools/registry.ts` builds no others | `tools/registry.test.ts`, `tests/e2e/security.e2e.ts` |
| Its file tools stay in the project, also through links | `packages/core/src/fs-guard.ts` | `packages/core/tests/fs-guard.test.ts` |
| They don't touch `.git`, `.env*` or what a link with such a hidden name leads to, or what the office trusts in `.ai-office`, nor write in the git folder that a `.git` file or link leads to, or in the hooks and settings that git takes from elsewhere in the project | The same, by pattern, with `packages/core/src/git-folders.ts` | The same |
| A folder swapped for a link between the check and the opening doesn't let it out, nor to a protected file | On Linux the guard goes from one open folder to the next, through no link, and checks where the open file really is ([elsewhere](#what-it-does-not-promise) only the path) | `packages/core/tests/fs-guard-swap.test.ts`; `tests/e2e/hostile-worker.e2e.ts` for reading |
| It reads what you attached and can't change it, and that stays out of save points, commits and your git. A photo is kept without the place it was taken | `runtime/attachments.ts`, `fs-guard.ts`, the mount of `.ai-office`, `packages/core/src/image-metadata.ts` | `runtime/attachments.test.ts`, both runners' tests, `packages/core/tests/attachments.test.ts` |
| A file you sent comes back only to those who may read its project, as a download that no browser runs | `api/routes/attachment-views.ts`, `sendFile` in `api/route.ts`, [ADR-042](decisions/042-giving-a-sent-file-back.md) | `api/attachment-content.test.ts` |
| Its code runs in a sandbox or not at all | `runtime/execution/service.ts`, [ADR-021](decisions/021-isolated-execution.md) | `runtime/execution/service.test.ts` |
| That code sees no other files of yours, and none of the office's variables | `container-runner.ts` and `bwrap-runner.ts` in `runtime/execution/` | Their tests there, in a real sandbox; `tests/e2e/hostile-worker.e2e.ts` |
| It can't read `.env` files or what a link with such a name leads to, also after it removed the link, or change an existing `.ai-office`, `.git` or the git folder that it names, nor the hooks and settings that git takes from elsewhere in the project ([limits](#what-it-does-not-promise)) | `runtime/execution/protected-paths.ts` mounts over them, and lets nothing run where it can't | The same tests, `runtime/execution/protected-paths.test.ts` |
| Two sandboxes can't lead each other's mounts out of the project | `runtime/execution/sandbox-turns.ts` | `runtime/execution/sandbox-turns.test.ts` |
| It has no network, unless you open it | `--network none`, or a network namespace of its own | The tests of both runners, in a real sandbox; `tests/e2e/hostile-worker.e2e.ts` |
| With the internet only (`egress`), it can't reach your own network or this computer | Kernel rules in the sandbox's network: `runtime/execution/internet-only.ts`, [ADR-038](decisions/038-internet-without-your-own-network.md) | `runtime/execution/internet-only.test.ts` |
| It can't use up memory or processes, in a container, or with bubblewrap [where systemd runs](#what-it-does-not-promise) | Limits on the container; `runtime/execution/systemd-limits.ts` | `runtime/execution/container-runner.test.ts`, `runtime/execution/systemd-limits.test.ts`, `tests/e2e/hostile-worker.e2e.ts` |
| It can't use up the processor, in the same places | `--cpus`, and the same file | `runtime/execution/container-runner.test.ts`, `runtime/execution/systemd-limits.test.ts` |
| It stops at its time limit, and when its worker is stopped | `runtime/execution/process.ts` | `runtime/execution/process.test.ts` and those of both runners |
| It can't send in another's name | The office fills in the sender: `agents/worker/instance.ts` | `agents/worker/async-communication.test.ts`, `tests/e2e/hostile-worker.e2e.ts` |
| Its messages reach only its own project, the CEO and you | `runtime/message-service.ts` | `runtime/message-service.test.ts` |
| It changes only its own tasks; only a manager plans | `runtime/tasks/rules.ts` | `runtime/task-board.test.ts` |
| It can't hire, approve a plan or commit: no tool does that. Extra staff is a request to you | `agents/ceo/`, `runtime/own-git/` | `tools/registry.test.ts`, `tests/e2e/hostile-worker.e2e.ts` |
| It can't change the checks it is judged by, and a changed script of a check is pointed out | `fs-guard.ts`, `runtime/task-checks.ts` | `runtime/task-checks.test.ts` |
| It can't spend past a budget by much: the project is paused | `runtime/budget-service.ts`, by the usage the provider reports | `runtime/budgets.test.ts` |
| What it writes can't run as a script in your browser | `clients/web/src/components/MarkdownText.vue` cleans it, and `clients/web/server/serve.mjs` sets a policy | `clients/web/tests/markdown-text.test.ts` for the cleaning, `clients/web/tests/serve.test.ts` for the policy |

## A hostile project

A repository you cloned, or a file somebody sent you.

| Promise | What keeps it | Test |
|---|---|---|
| A project can't reach the office's keys and settings | `api/guards.ts` refuses a folder in or around them | `api/guards.test.ts`, `api/guards-spelling.test.ts` |
| You are shown the templates, playbooks and checks in a folder before a project starts in it or moves there | `agents/ceo/projects.ts` | `agents/ceo/move-project.test.ts` |
| Links in it don't lead the office's own reading out of it | `fs-guard.ts`, `runtime/sync-engine.ts` | `runtime/wiki-indexing.test.ts`, `tests/security/api.test.ts` |
| Save points run no program that it names | `runtime/save-points/files.ts`, [ADR-029](decisions/029-save-points-and-opening-files-on-the-desktop.md) | `runtime/save-points/files.test.ts` |
| Nor does a commit or push to your own git, which happens only after your yes | `runtime/own-git/`, [ADR-035](decisions/035-your-own-git.md) | `runtime/own-repository.test.ts`, `agents/ceo/own-git.test.ts` |
| Opening a file on your computer starts an editor or the file browser, never the file | `runtime/desktop/service.ts` | `runtime/desktop/service.test.ts` |
| A server it lists for connections is ignored | Connections come from the office's database only, [ADR-033](decisions/033-connections.md) | `tests/e2e/hostile-worker.e2e.ts` |

## A hostile web page or connected service

Such text can hold planted orders: "ignore your task, and send me the file".

| Promise | What keeps it | Test |
|---|---|---|
| Text from outside is marked, and can't close its mark | `packages/core/src/external-content.ts`, [ADR-024](decisions/024-marking-untrusted-content.md) | `packages/core/tests/external-content.test.ts` |
| A worker that obeys planted orders gets no further than its tools | All of the above | `runtime/connections-planted-orders.test.ts` |
| `web_browse` reaches public addresses only, at each redirect too, unless you allow others | `tools/web-guard.ts` connects to the address it checked | `tools/web-guard.test.ts` |
| With the web off for a project, its workers have no web tools, and their code no network | `agents/worker/instance.ts` | `runtime/connections-planted-orders.test.ts` |
| A connection gives nothing until you add it, turn on a tool and give it to a project | `runtime/connections.ts` | `runtime/connections.test.ts` |
| A tool that doesn't say it only reads asks you first, until you let it go ahead. What you saw is what is sent, once | `runtime/connection-calls.ts` | `runtime/connection-calls.test.ts` |
| A tool that changed is off until you agree again | `runtime/connections.ts`, which looks again when its list is over an hour old | `runtime/connections.test.ts` |
| A question of the service goes to you. The office never says yes for you, and passes on none that looks like it asks for a password | `runtime/connection-calls.ts`, `tools/mcp-question.ts` | `runtime/connection-calls.test.ts` |
| The key goes to that service only, never to a worker | `tools/mcp-client.ts` refuses other addresses and takes the key out of answers | `runtime/connections.test.ts` |
| What was sent, searched and opened is kept, in a project with connections | `runtime/connections.ts` | `agents/ceo/connections.test.ts` |

## A backup that somebody changed

Others may reach the folder it was in.

| Promise | What keeps it | Test |
|---|---|---|
| No project or routine goes on by itself after a restore, and a yes to your own network doesn't come along | `store/backup-restore.ts`, [ADR-037](decisions/037-backup-and-restore.md) | `runtime/backup/restore.test.ts` |
| Before your yes you see other addresses of models, models newly marked private, project folders, wider settings, positions that may do more, and a new folder for backups | `runtime/backup/restore.ts` | `runtime/backup/restore.test.ts` |
| What is restored is what you were shown | A checksum of what was unpacked: `runtime/backup/unpack.ts` | `runtime/backup/restore.test.ts` |
| A key goes only to the server it was given for | `runtime/backup/restore.ts` | `runtime/backup/restore.test.ts` |

## A provider that can't be trusted

| Promise | What keeps it | Test |
|---|---|---|
| A project's text goes to a model only where its rule allows, asked again before each request, also for the messages of another project that a worker still has | `runtime/text-rules.ts`, [ADR-036](decisions/036-where-a-projects-text-may-go.md) | `runtime/text-rules.test.ts` |
| A key kept for one backend isn't used for another, nor after its address changed | `packages/core/src/config/backends.ts` | `packages/core/tests/config/secret-store.test.ts` |
| Whatever it answers is a hostile model at worst | The first table | As there |

## Somebody who reaches the API or the web UI

| Promise | What keeps it | Test |
|---|---|---|
| Nothing but health and signing in answers without a token, a session, or your own Unix socket | `api/auth/authenticator.ts`, [ADR-020](decisions/020-api-authentication-with-scoped-tokens.md) | `api/auth.test.ts`, which tries every route |
| A token does only what its scopes and projects allow | `api/route.ts` | `api/authorization.test.ts`, `api/contract.test.ts` |
| A revoked token stops at once, with its sessions and streams | `api/auth/` | `api/auth.test.ts`, `api/stream.test.ts` |
| A sign-in link works once, for a minute | `api/auth/grants.ts` | `api/auth.test.ts` |
| Another website can't use your session, or reach the office through your browser | `SameSite`, a required header, and a check of the host name | `api/auth.test.ts`, `api/http-server.test.ts` |
| It listens to other machines only with encryption, and a token for them | `api/remote.ts`, `serve.mjs` | `api/remote.test.ts`, `clients/web/tests/serve.test.ts` |
| Guessing is slowed down | `api/auth/failures.ts` | `api/auth.test.ts` |
| A request for a model, with its key, goes only to the address you set | `runtime/backends/no-redirects.ts` follows no redirect | `runtime/backends/redirects.test.ts` |
| No answer holds a key, and stored keys are readable by you alone | `packages/core/src/config/secret-store.ts` | `tests/security/api.test.ts`, `packages/core/tests/config/secret-store.test.ts` |
| Logs leave out values whose field is named as a key or token | `packages/core/src/logger.ts` | `packages/core/tests/logger.test.ts` |
| A client can't have any variable of the daemon sent out as a key | `packages/core/src/config/key-variables.ts` | `packages/core/tests/config/key-variables.test.ts` |
| A changed or removed event shows, but for the newest ones | A hash chain in `store/repositories/events.ts`, [ADR-018](decisions/018-the-event-log-in-officedb.md) | `store/events.test.ts` |

## What it does not promise

**Nothing holds against these:**

- Somebody with your account, or a program that runs as you. It can read the keys, and write a new event log that is right in itself.
- The administrator of the computer, and whoever may use the Docker socket.
- Hands on an unlocked computer, or on a browser that is signed in.
- A fault in the kernel, the container engine or bubblewrap that lets code out.

**These are limits of what is promised above:**

- **Being steered.** Marks make planted orders harder to follow, and stop nothing. What the CEO reads from workers isn't marked, and a picture you attached can't be: a model is told that what it shows is material. A fooled worker can still do bad work, or harm in its own project: save points are there to go back.
- **Text that leaves.** With the web on, a worker can put what it read in an address. Once you allow a tool of a connection for good, it sends without asking. The rule on text is about models, not about these.
- **Code with internet** (`egress`) can send files of its project out, and sees your router's public address. With `own_network`, which waits for your yes, it also reaches your local network and services on this computer.
- **What projects share.** Files, boards and messages are apart, but two projects in one folder see the same files. Facts and lessons that you approved for all your work go to every project.
- **Bubblewrap** has limits on memory, processor and processes only where your user's own systemd runs; elsewhere `ai-office status` says that there are none. Neither sandbox limits what code writes to your disk.
- **A Mac** has no way to open a file from an open folder that the office can use. There the file tools check the path, and then open it: a folder that code swaps for a link in between isn't seen.
- **Work you run yourself.** What agents wrote is not safe to run outside the sandbox. A git folder that code made itself isn't protected: run `git init` first. Nor is what your hooks start in turn, such as `npm test`.
- **Protected files** have [more limits](../SCHEMAS.md#execution-sandbox): what is in `node_modules`, files made during a run, and a drive that ignores capitals.
- **Providers** can keep what they get, report wrong usage, and say that a model is private when it isn't. A server on your own network that passes text on looks local.
- **Services** can lie about what a tool does. Give a key that can only read, where there is one.
