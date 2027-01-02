# Running the daemon

How to start the office, keep it running and see what is wrong. What you do with it has a guide per subject, [below](#be-told-what-waits-for-you).

## Start and stop

```bash
ai-office start
```

`start` runs the daemon in the background with the same Node.js as the command, waits until it answers `/health` (`--timeout`, default 60 s) and prints its address and the context your CLI uses. If it doesn't start, for example because of an invalid configuration, `start` prints why and exits with a non-zero code.

`ai-office start --foreground` runs it in the terminal instead, until it is stopped: use it in containers and under a service manager.

`ai-office start --web` also starts the [web UI](../clients/web/README.md) beside it, on `http://127.0.0.1:5310`; with the daemon running already it starts only that. It is a process of its own, so restarting the office leaves it as it is.

- Its settings are variables of the environment, such as `AI_OFFICE_WEB_PORT` for another port ([all of them](../clients/web/README.md#running-it)).
- What it prints is in `web.log` in `~/.ai-office/log`. Where it listens is in `~/.ai-office/web.json` while it runs.
- `ai-office stop` ends it with the daemon. `status` and `office doctor` say whether it answers.
- `--foreground` starts the daemon only.

`stop` starts no new turns and interrupts the running ones; their messages wait. It waits up to `shutdown.timeout_seconds` (default 30) and returns once the daemon process has exited (for a daemon on another machine, once it no longer answers).

The next start brings back the workers of active projects, each with the template version it was hired with, and work carries on.

After a crash, projects that were staffing, planning or executing are paused, with a notice in your inbox. Check their files, then run `ai-office project resume`. Nothing is analysed again. [More on this](guides/when-things-stop.md).

### When the office can't start with your settings

A change to a setting that is read at startup can be wrong in a way that only shows then: a port that is taken, a certificate that isn't there, a log folder the office can't write. The office then goes back to the settings it last ran with and tells you why, in your inbox, in the web UI, and as the answer to `ai-office office restart` or `start`. What you saved stays in `config.yaml`: correct it or change it back, and restart.

- The daemon keeps the settings it runs with in `~/.ai-office/last-settings.json`, readable by you alone. Without that file, as at the very first start, there is nothing to go back to and the daemon exits with the error.
- Only `config.yaml` is covered. If `backends.yaml` or the CEO's position doesn't load, the daemon doesn't start.
- The previous settings may be less strict than the new ones, for instance without TLS. Look at the notice after you tightened something.

## Upgrading

```bash
ai-office stop
```

This also stops a web UI started with `start --web`.

```bash
cp -a ~/.ai-office ~/.ai-office-backup
```

```bash
npm install -g @svanschooten/ai-office@latest
```

```bash
ai-office start
```

```bash
ai-office office doctor
```

The first start brings the database up to date, and an older version can't open it after that. So the office first makes a copy by itself: `office.db.before-upgrade-from-` and a number, in `~/.ai-office`. The next upgrade replaces it. To go back, stop the office, install the older version, delete `office.db-wal` and `office.db-shm`, and put the copy in the place of `office.db`. The [changelog](../CHANGELOG.md) says what each version asks of you.

- From 0.9.0 the positions that come with the office follow the CEO's model. An office from before keeps what it did, in `kept_models` in `config.yaml`, until you run `ai-office position follow-ceo`.
- The copy holds your API keys and tokens. Keep it as private as the original, and delete it when you no longer need it.
- If the install fails on `onnxruntime-node`, or to make it faster, use `ONNXRUNTIME_NODE_INSTALL=skip npm install -g @svanschooten/ai-office@latest`. It leaves out files for NVIDIA cards, 236 MB to download, which the office doesn't use: its search model runs on the processor.
- The web UI comes along with the CLI, in the same version. From 0.4.0 there is nothing to build; start it with `ai-office start --web`.
- If you ran the web UI from a clone before 0.4.0, stop that one: it holds port 5310.
- Installed from the source: `git pull`, `npm ci`, `npm run build`, `npm run build:web`, then `npm install -g ./packages/cli`.
- With a [service](#as-a-service), stop and start that instead, and install its unit again if Node.js or the program moved.
- From 0.1.0, start 0.2.1 once first.

## Who is signed in

A browser that signed in, with a link of `ai-office open` or a token, stays so for 12 hours, or with `--remember` until it is unused for 30 days, a year at most. A restart of the office doesn't end it.

```bash
ai-office session list
```

`ai-office session end <id>` signs one out; revoking its token (`ai-office token revoke <id>`) signs out every browser that used it. Both are also under **Settings → Access**.

## Logs

The daemon writes one file per day, `office-<date>.log`, in `log_directory` (default `~/.ai-office/log`).

- Files older than `logging.retention_days` are removed (default 30; `0` keeps them all).
- Each line is a JSON object with `timestamp`, `level`, `message` and the entry's fields. Lines from a worker's turn also carry `actor`, `workerId`, `projectId` and `turnId`.
- Secret-named fields are redacted.
- `logging.level` sets what is written. `logging.format` only affects the terminal output of a foreground daemon.

`ai-office office logs` reads them through the daemon (`admin` scope). With this machine's daemon down, it reads the files directly.

```bash
ai-office office logs -f
```

```bash
ai-office office logs -n 1000 --json | jq 'select(.turnId == "…")'
```

What a background daemon prints before it can log, such as a crash while starting, is in `startup.log` in `~/.ai-office/log`.

## Doctor

`ai-office office doctor` checks:

| Check | Fails or warns when |
|---|---|
| configuration | A file is invalid, also one changed since the daemon started |
| unknown fields | A field in `config.yaml`, `backends.yaml` or a position is one the office doesn't know, such as a typo. It does nothing. `start` and the daemon's log say so too |
| backend | A backend doesn't answer (fail) or doesn't offer a configured model |
| api key | A literal key is in `backends.yaml`; move it to `secrets.yaml` with `backend update <id> --api-key -` |
| web search | No search service or no key for it, so `web_search` finds nothing. The key is not tried, as a search counts towards your plan |
| execution runner | No sandbox is available, so execution tools are off |
| position network | A project's positions can't be read. It also lists where code that agents run has the network: by `config.yaml`, a [position](positions.md#the-sandbox) or a hired worker |
| network, certificate | Others could reach the daemon unsafely, or a certificate expires |
| permissions | A file with secrets (`secrets.yaml`, the credentials, TLS keys) can be read by others |
| folder | A project's workers reach the office's home or config folder, or work on a case-insensitive drive (see below) |
| save points | There is no git, so no [save points](guides/save-points.md) are made |
| disk space | Less than 1 GB (warn) or 200 MB (fail) is free |
| database | Migrations are pending, or the schema is newer than this build |
| database integrity | SQLite's quick check finds `office.db` damaged (fail), or it can't be checked, such as when it is locked (warn). The check changes nothing. For damage: `ai-office stop` (or stop the service, if the office runs as one), move `office.db` aside with its `-wal` and `-shm` files, and put back those of a [backup](#upgrading). Without one, the next start makes an empty office |
| projects standing still | Nothing, when a project stands still. It names the projects that are paused or wait for you, each with the command that gets it going again ([below](#projects-that-stand-still)), and warns only when the office's records can't be read. The check changes nothing |

It exits with 1 if anything fails. With this machine's daemon not running, it checks the installation all the same.

### Projects that stand still

When you come back after a week, `projects standing still` says why nothing happens: which projects are paused or wait for you, since when, and the command that gets each going again. Waiting for you is normal, so it never makes the doctor fail.

```text
OK   projects standing still: 2 projects stand still
  Order form (since 2026-12-20): it used up its budget, and is paused. Raise its budget first: ai-office project budget <id> --cost <dollars>. Then resume it: ai-office project resume <id>
  Website (since 2026-12-22): it waits for your approval of its team. ai-office approve team <id>
```

It lists the five that wait longest, and counts the rest. `ai-office project resume` is refused until the limit that ran out is raised.

### A project that reaches the office's folder

A project can't be inside the office's home folder or contain it, such as your whole home folder `~`: its workers could read the stored keys and change the office's settings. New ones are refused. One from before is paused when the daemon starts, and you get a notice. The office doesn't resume it, analyse it again or hire for it until it is in another folder. You can still read it and delete it.

- To go on with it, make a new folder, copy your own files there and [change the project's folder](#moving-a-projects-folder), then `ai-office project resume <id>`. It keeps its tasks, plan and team. From `.ai-office`, copy `project.md`, `project.json`, `notes` and `checks.yaml` (without it the project loses its required checks), after reading them; for a project inside the office's folder also `positions` and `playbooks`, after reading them; for a folder that holds the office's home, such as `~`, `.ai-office` is the office itself, so never copy, move or delete it as a whole.
- To end it, delete it: `ai-office project delete <id>`. This loses its tasks, plan and team. A completed, failed or cancelled project can be archived instead: `ai-office project archive <id>`.
- Replace your keys if you don't trust what its workers may have read.

Before 0.3.0, a project moved to another folder left its workers in the old one, so that is warned of as well; the daemon moves them to the project's folder when it starts.

### A project on a case-insensitive drive

On a Windows drive (such as `/mnt/c` in WSL), and usually on a Mac's disk, `.env` and `.ENV` are the same file. The sandbox protects `.env`, `.git` and `.ai-office` by mounting over those names, so code that agents run gets past it with another spelling: it can read your `.env`, write git hooks that later run on your machine, and add position templates that grant tools. Mounts can't prevent this, so the office warns: in the inbox when a project is created in or moved to such a folder, and here for every project that isn't archived.

- Keep projects on a case-sensitive drive: in WSL the Linux side, such as your home folder. On a Mac, add a volume with the format APFS (Case-sensitive) in Disk Utility, and list its folder in `workspace_roots`, with your home folder if you keep projects there too.
- Keep no secrets in a project that stays, and replace any that agents could have read.
- Before you move one, look in `.git/hooks`, `.git/config` and `.ai-office` (`positions`, `playbooks`, `notes`, `checks.yaml`) for anything you didn't put there, or clone the repository afresh: a copy takes along what code may have planted.
- To move one, copy its folder and [change the project's folder](#moving-a-projects-folder).

The office tells by asking for a file in the folder under another spelling, so a Linux folder that ignores case counts too, and a case-sensitive one on `/mnt/c` doesn't. Folders inside a project that differ from it in this are not looked at, and on some network drives the office can't tell and says nothing.

### Moving a project's folder

The office moves no files: you move or copy the folder, then say where it is.

1. If the project is under way, pause it: `ai-office project pause <id>`.
2. Move or copy its folder yourself, `.ai-office` included. In a folder without it, the project has no document or notes. The browser warns you of that before it changes the folder, the command after.
3. Tell the office: `ai-office project move <folder> <id>`. In the browser, use **Change folder** on the project's page, or beside its floor in the building.
4. Go on: `ai-office project resume <id>`.

The new folder has to be one a new project could have ([project folders](../SCHEMAS.md#project-folders)), and with the office on another machine it is a folder there. If it holds position templates, playbooks or checks, as a moved project's folder may, you see which and are asked first: look at them, as agents may have written them. The workers the project has hired move with it.

In the API it is `PATCH /api/v1/projects/<id>` with `{"rootDirectory": "/new/folder"}`. For a folder with such files it answers `confirmation_required` and lists them; send `"acceptOfficeFiles": true` as well once you have looked. A token limited to projects can't move one.

## As a service

### Linux (systemd)

The daemon and the web UI each become a service, so that both are back after a restart of the machine. One of your own, without root:

```bash
ai-office office service install --user
```

```bash
systemctl --user daemon-reload
```

```bash
systemctl --user enable --now ai-office.service ai-office-web.service
```

`loginctl enable-linger` keeps them running while you are logged out, and starts them with the machine. Stop an office you started by hand first (`ai-office stop`). `ai-office stop` also stops the services, until you start them again or the machine restarts.

A system service runs as an ordinary account, never as root:

```bash
sudo "$(command -v node)" "$(command -v ai-office)" office service install --run-as office
```

`--print` shows the units without writing them, and `--no-web` leaves out the web UI. The units record the Node.js, programs and home folder of the command that wrote them: run `install` again after moving any of them, or to add the web UI to a service from before 0.4.0. The web UI's [own settings](../clients/web/README.md) are taken along from the environment, such as `AI_OFFICE_WEB_PORT=5400 ai-office office service install --user`. API keys named by `api_key_env` go in `~/.ai-office/environment` as `NAME=value` lines (`chmod 600`); to choose a name of your own through the CLI, web UI or API, list it in `~/.ai-office/config/api-key-variables.txt` too, one name per line (see [keys](../SCHEMAS.md#backends)); keys given with `backend connect` or `--api-key` are kept in `~/.ai-office/config/secrets.yaml` instead and need nothing more. The output of a service also goes to the journal (`journalctl --user -u ai-office`, or `-u ai-office-web`).

### Windows (WSL2)

Install [WSL2](https://learn.microsoft.com/en-us/windows/wsl/install) and, in it, Node.js and the office, as in the [quick start](../README.md#quick-start). Keep your projects in WSL too, not under `/mnt/c` ([why](#a-project-on-a-case-insensitive-drive)). For workers that run code, turn on WSL integration in Docker Desktop, or install Docker in WSL. Running the office on Windows itself is not supported yet.

Then put it in the Start menu of Windows:

```bash
ai-office office shortcut
```

**AI.Office** there starts the office if it doesn't run and opens it in your browser, signed in. It opens no window; when something goes wrong, a message says what. `--at-sign-in` also starts the office, without opening it, when you sign in to Windows. `--remove` removes both.

- WSL stops a few seconds after the last program that Windows started in it has ended, also when a systemd service still runs there ([Microsoft](https://learn.microsoft.com/en-us/windows/wsl/systemd)). So the shortcut leaves one small process waiting until the office stops. An office you started in a terminal ends when you close the last one; `ai-office start --web --stay` waits in that terminal.
- If you installed the [service](#linux-systemd) too, the shortcut starts that. The service alone isn't enough: it runs only while WSL does.
- API keys in your shell's profile are not known to the shortcut: put them in `~/.ai-office/environment`, as for a service.
- Run the command again after moving Node.js or the CLI, such as after `nvm install`. It needs a WSL that has `wslg.exe`: `wsl --update`.

### macOS (launchd)

Save as `~/Library/LaunchAgents/com.ai-office.daemon.plist`, with your paths (`which node`, `npm root -g`):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.ai-office.daemon</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>/usr/local/lib/node_modules/@svanschooten/ai-office/node_modules/@svanschooten/ai-office-daemon/dist/server.js</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardErrorPath</key><string>/tmp/ai-office.err</string>
</dict>
</plist>
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.ai-office.daemon.plist
```

## In a container

```bash
docker build -t ai-office .
```

The image runs the daemon as the user `node`, with its home folder in the volume `/data`. The CLI is inside: `docker exec <name> ai-office …`.

### Projects and the execution sandbox

Workers' commands run in sandbox containers that **the host's Docker** starts. The daemon only asks for them, through the host's socket, and the host resolves the folders to mount. So a project folder must have **the same path** inside the daemon's container as on the host, and be writable by the user the daemon runs as:

```bash
docker run -d --name office \
  --user "$(id -u):$(id -g)" \
  --group-add "$(stat -c %g /var/run/docker.sock)" \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/office-data:/data" \
  -v "$HOME/projects:$HOME/projects" \
  --add-host host.docker.internal:host-gateway \
  -p 127.0.0.1:5300:5300 \
  ai-office
```

Create `~/office-data` first, so that it is yours. In `/data/config/config.yaml` set `workspace_roots` to the project folder. A backend on the host, such as LM Studio, is at `http://host.docker.internal:<port>`; connect it with `ai-office backend connect lmstudio --url http://host.docker.internal:1234/v1`.

**Whoever can use the Docker socket controls the host.**

- Prefer a rootless Docker and mount its socket instead (`-v "$XDG_RUNTIME_DIR/docker.sock:/var/run/docker.sock"`), which limits that to your own account. Then run the container as `--user 0:0`: that is your account on the host.
- With Podman, mounting its API socket (`podman.socket`) at the same place should work through the same Docker client; this setup is untested.
- Without a socket the daemon works, but `execute_code` and `execute_command` are unavailable; `doctor` says so.

### Reaching it from outside the container

The daemon listens on loopback, which in a container is the container's own. To publish it, follow [running the office on another machine](deployment.md): create a token first, then listen on all of the container's addresses with TLS, and restart.

```bash
docker exec office ai-office token create --name laptop --scopes read,interact,approve
```

```yaml
# /data/config/config.yaml
server:
  host: 0.0.0.0
  tls: self-signed
  allowed_hosts: [localhost]
```

```bash
docker restart office
```

`docker exec office ai-office tls fingerprint` prints the fingerprint to pin. `-p 127.0.0.1:5300:5300` keeps the published port on the host's loopback; remove the address only on a private network.

## Be told what waits for you

In the terminal and in the browser: which kinds, a popup or a sound, and a test. [The guide](guides/notifications.md).

## Keep your PC usable

How many sandboxes run at once, and how much memory stays free. [The guide](guides/pc-limits.md).

## Small jobs

One worker that does something at once, without a team or a plan. [The guide](guides/small-jobs.md).

## Routines

A small job or a project at set times, with a limit for each run. [The guide](guides/routines.md).

## Checkpoints

Moments when the work waits until you have looked. [The guide](guides/checkpoints.md).

## Photos and files

Send them along with what you type, and delete them. [The guide](guides/files.md).

## Accept a result, or ask for a change

What you do with a completed project. [The guide](guides/results.md#accept-a-result-or-ask-for-a-change).

## A project's files

See and open what the team made, also from another machine. [The guide](guides/results.md#a-projects-files).

## Compare completed projects

What finished projects cost, and how long they took. [The guide](guides/results.md#compare-completed-projects).

## What credit is left

Per backend, where the provider tells it. [The guide](guides/credit.md).

## Save points

What changed, and going back to an earlier moment. [The guide](guides/save-points.md).

## Your own git

A project's work on a branch in your repository, and pushed. [The guide](guides/git.md).

## Connections

Let workers use GitHub, GitLab, Gmail, Google Calendar or another service. [The guide](guides/connections.md).

## What the office remembers of you

Short facts about you that every worker gets. [The guide](guides/memory.md).

## Where the text of a project may go

To any model, to local and private ones, or to local ones only. [The guide](guides/text-rule.md).

## When the PC, WSL or a model stops

What the office does by itself after a power failure, sleep, or a model server that went away, and what you do. [The guide](guides/when-things-stop.md).

## What programs of your workers can reach

No network, the internet, or your own network too. [The guide](guides/network.md).

## Backups

Put the office back after a broken disk, or on a new computer. [The guide](guides/backup.md).
