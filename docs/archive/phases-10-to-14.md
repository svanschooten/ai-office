# Phases 10 to 14: easier to start, 0.4.0

Done. The research first, then the phases.

## Easier to start and reach: research

Looked into on 2026-12-28: what makes the office hard to start and use from a
browser, and whether sign-in should be left to a framework or service.

**Who it is for.** One user, still. For example: a powerful PC at home runs the
projects, with a local model and some cloud backends, and its owner controls it
from a laptop at the office, over SSH or in the web UI and the building. So the
browser is often not on the machine the office runs on.

**The order stays CLI first** (ADR-008): each feature is made in the CLI, then the
skill and the clients follow.

### What was in the way

Before 0.4.0. What is left of it: services are only for systemd, and the sandbox
can't protect everything on a drive that ignores case.

- The web UI is not on npm. It takes a clone, a build and a second server
  process, which nothing starts for you.
- To sign in for the first time you make a token in the terminal and paste it
  into the browser, although the daemon already wrote one for the local CLI.
- Sessions last 12 hours and live in memory, so each restart of the daemon signs
  you out.
- `office service install` covers the daemon only, and only under systemd.
- The web UI can't browse for a project's folder or manage tokens.
- On Windows nothing was tested: CI ran on Ubuntu only. On drives that ignore case,
  as Windows drives usually do, the sandbox can't protect `.env` and `.git`
  ([why](../operations.md#a-project-on-a-case-insensitive-drive)).

### Ways to sign in

| Option | Verdict |
|---|---|
| No sign-in on localhost | No. Any program on the machine could control the office, also agents' code that runs with bwrap and the network open |
| **A sign-in link that works once**, made by the CLI | **Chosen.** Whoever can use the CLI has a token already, so the link gives nothing new. It needs no password and no dependency, and works over SSH. Jupyter's server is opened with a link that holds its token in a similar way ([docs](https://jupyter-server.readthedocs.io/en/latest/operators/security.html)) |
| A password of your own | Later, if missed: it only helps in a browser without SSH at hand. `scrypt` in Node.js can hash it |
| Passkeys ([SimpleWebAuthn](https://simplewebauthn.dev/docs/packages/server)) | Later, instead of or beside a password. Works on `localhost` |
| [Better Auth](https://better-auth.com/docs/integrations/express) | No: made for many users. It is ESM only while the daemon is CommonJS, libSQL needs a [community adapter](https://better-auth.com/docs/adapters/other-relational-databases), and a [release in November 2026](https://vercel.com/kb/bulletin/better-auth-november-2026-security-release.md) fixed 12 security advisories |
| Signing in with Google, Microsoft and such (`openid-client`) | No: a provider to set up, for one user |
| A hosted service, such as Auth0 or Clerk | No: a local office would depend on the internet to let you in |

### Ways to reach it

| Route | For | How |
|---|---|---|
| SSH tunnel | Works where you have SSH, with nothing more to install | `ssh -L 5310:127.0.0.1:5310 <home-pc>`, then the link on `localhost` |
| [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) | Every day, where you may install Tailscale | It brings HTTPS, and the office stays on loopback. It also tells who is asking, which could replace the link later |

### Ways to run it on Windows

| Option | Verdict |
|---|---|
| In WSL2, with a shortcut on Windows | **First.** Projects stay on the Linux side, where the sandbox can protect them |
| On Windows itself | Not supported for now: most of it runs, but not what protects you ([what breaks](#what-breaks-on-windows-itself)) |
| A desktop app | Later. Electron brings Node.js along; Tauri is smaller but needs Node.js packed beside it. An installer without a [signature](https://v2.tauri.app/distribute/sign/windows/) makes Windows warn |

### What breaks on Windows itself

First run of the tests there, 2026-12-28, on GitHub's Windows Server: it installs
and builds; 1803 of 1962 unit tests pass, and 26 of 28 end-to-end tests, in which
a real office takes a project through. What fails:

| What | Tests | Meaning |
|---|---|---|
| `office.db` can't be deleted right after it is closed (`EBUSY`) | 120 | Mostly the tests' own cleaning up. The library keeps the file open a while after closing it, which would also hinder moving or restoring an office |
| Files are not readable by you only | 8, and both end-to-end | Windows has no `chmod 600`. The API key, token and TLS key files get the rights of their folder, and `office doctor` fails on them for good. Needs access lists instead |
| Links and spellings: a folder that can't be looked at, hard links, links out of the project | about 8 | Checks that keep workers inside the project are partly unproven. Windows ignores case too, so [`.env` and `.git` can't be protected](../operations.md#a-project-on-a-case-insensitive-drive) |
| Commands and the sandbox | about 9 | The tests need `sh`, so they prove nothing either way. There is no `bwrap`, and Docker gets an environment without what Windows programs expect (`SystemRoot`) |
| Stopping the web UI | 1 | A signal ends a program at once on Windows, so it doesn't clean up its record |
| Paths with `/`, names Windows forbids, the Unix socket | the rest | The tests' own assumptions, mostly |

So the parts to build are access lists, stopping, and a sandbox proven on Windows.
With WSL2 all of that works today. The *Windows* workflow runs the tests on every
push to `master` and lists what fails, without being required.

## Phase 10: Start and sign in from the CLI (done)

Goal: from `npm install` to a signed-in browser without a clone, a build or a
token to paste.

- [x] **The web UI on npm,** as `@svanschooten/ai-office-web`, built and with its
      server, always in the version of the CLI. It stays a process of its own, and
      out of the daemon's Docker image (2026-12-28).
- [x] Publish its first version by hand: 0.3.1 is on npm (2026-12-28).
- [x] Set up trusted publishing for it on the day of the release of 0.4.0, as it
      lapses when nothing is published within 2 days (2026-12-28).
- [x] **Start and stop it from the CLI.** `ai-office start --web` starts it beside
      the daemon, `stop` ends both, and `status` and `office doctor` tell where it
      listens and whether it answers. A taken port says so (2026-12-28).
- [x] **Sign-in links in the API** (2026-12-28). A route makes a code that works once, for a
      minute, and stands for the token that asked, so with the same scopes and
      projects. Only its hash is kept. Exchanging it gives the session cookie of
      today; wrong codes count as failed sign-ins. The code goes after the `#` of
      the link, so that it reaches no server log. An amendment to ADR-020 records
      this.
- [x] **`ai-office open`** makes the link and opens the browser, also the one of
      Windows from WSL. Over SSH, without a browser or with `--print`, it prints
      the link and how to make a tunnel. With a context of another machine it uses
      the address of that machine's web UI, which the context has to hold
      (2026-12-28).
- [x] **The web UI takes the link,** removes the code from the address bar, and
      says what to do when it was used or is too old. The sign-in page names
      `ai-office open` first and the token second (2026-12-28).
- [x] **The skill** tells the user to run `ai-office open`, and never runs it
      itself: a link made with the user's token carries the user's rights
      (2026-12-28).

## Phase 11: Stay signed in (done)

- [x] **Sessions survive a restart** of the daemon: kept in the database, by their
      hash only. They still end with their token, and when you sign out. The
      amendment to ADR-020 covers this too (2026-12-28).
- [x] **Remember this browser,** a choice when signing in, for longer than 12
      hours: until it is unused for 30 days, and a year at most (2026-12-28).
- [x] **See and end sessions** from the CLI: which browser, since when and last
      used when. `ai-office session list` and `end` (2026-12-28).
- [x] **The same in the web UI,** under Settings, with the tokens: make, limit and
      revoke them (`admin`). The building has it in the engine room's control
      panel (2026-12-28).

## Phase 12: A PC at home (done)

- [x] **A service for both.** `office service install` also covers the web UI, so
      that both are back after a restart of the machine (2026-12-28).
- [x] **Over an SSH tunnel and Tailscale Serve:** tried both, in containers, with
      the event stream, restarts and a tunnel that breaks. The tunnel needed no
      change; for Tailscale Serve the web UI now answers to
      `server.allowed_hosts`, and `ai-office open --web` makes the link
      (2026-12-28).
- [x] **Windows with WSL2:** `ai-office office shortcut` makes a shortcut in the
      Start menu which starts the office and opens it, and with `--at-sign-in`
      starts it when you sign in to Windows. WSL stops soon after the last program
      Windows started in it ends, [services or
      not](https://learn.microsoft.com/en-us/windows/wsl/systemd), so the shortcut
      stays, without a window, until the office stops (2026-12-28).
- [x] **Try Windows itself:** run the tests on Windows in CI, without requiring them
      to pass, and write down [what breaks](#what-breaks-on-windows-itself)
      (2026-12-28).
- [x] Decide whether to support it: not for now, as WSL2 covers it (2026-12-29).

## Phase 13: The first run in the browser (done)

Connecting a provider and the notice for it are there already; this fills the rest.

- [x] **Choose a project's folder:** list folders within `workspace_roots` in the
      CLI and API, never the office's own, then a picker in the web UI and the
      building, with *New folder*. It warns of a drive that ignores case and of a
      folder without git (2026-12-28).
- [x] **A first-run page** for an office without projects: connect a model and test
      it, see whether the sandbox works, choose a folder, hand in a project. Each
      step can be skipped. The CLI had every step already (2026-12-28).

## Phase 14: Documentation, website and release 0.4.0 (done)

Each pull request above updates the docs of what it changes, and the changelog.
This is what goes across them.

- [x] **README:** Quick Start from install to browser in a few commands; Web UI
      without the clone, build and token; Remote Setup with the link.
- [x] **[Tutorial](../tutorial.md):** each step in the CLI, with where the same is in
      the browser.
- [x] **[Deployment](../deployment.md):** a PC at home reached from a laptop as the
      first guide, with the SSH tunnel and Tailscale Serve.
- [x] **[Operations](../operations.md):** the service for both, sessions, upgrading
      without building the web UI, and Windows with WSL2.
- [x] **[The web UI's README](../../clients/web/README.md),
      [the guide for assistants](../assistants.md) and the generated CLI and API
      references:** in line with the above.
- [x] **[ARCHITECTURE.md](../../ARCHITECTURE.md) and [DESIGN.md](../../DESIGN.md):** the
      web UI as a process the CLI starts, and ADR-020 as amended.
- [x] Try it on a clean Linux machine and a clean Windows with WSL2, following only
      the docs (2026-12-28).
- [x] Release 0.4.0: versions of all five packages, changelog, tag, GitHub release
      and npm (2026-12-28).
- [x] The evals of 0.4.0, which it was released without, with the teams that the
      CEO proposes (2026-12-29).
- [x] **[Website](https://svanschooten.github.io/ai-office/)** (branch `gh-pages`):
      *Get started* opens the web UI with `ai-office open` instead of cloning the
      repository, with a part on Windows and one on reaching a PC at home, and new
      pictures of the first run. Merge it only once 0.4.0 is on npm, as merging
      publishes it.
