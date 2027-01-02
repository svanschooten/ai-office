# Reaching the office from another machine

See also [running the daemon](operations.md): starting it, its logs, running it as a service or in a container.

The office runs workers and holds your project files and API keys, so by default only its own machine can reach it. Which way fits you:

| You want | Use | What the office's machine opens |
|---|---|---|
| The web UI and the CLI, now | [An SSH tunnel](#over-ssh) | Nothing: SSH only |
| The web UI every day, also on a tablet | [Tailscale Serve](#over-tailscale-serve) | An HTTPS address within your tailnet |
| The CLI of the laptop itself, or scripts there | [The daemon on your private network](#the-daemon-on-your-private-network) | The API, with TLS and a token |

Never expose the office to the public internet. Use a private network such as Tailscale or WireGuard.

## A PC at home, from your laptop

On the PC, start the office with its web UI, on `http://127.0.0.1:5310`:

```bash
ai-office start --web
```

To have both back after a restart of the PC, make them [a service](operations.md#as-a-service). On Windows, use [the shortcut](operations.md#windows-wsl2) with `--at-sign-in`. A PC that sleeps can't be reached.

### Over SSH

You need an SSH server on the PC, in WSL2 or beside it, that you can sign in to from the laptop. From the laptop:

```bash
ssh -L 5310:127.0.0.1:5310 <pc>
```

In that session, run `ai-office open --remember`: it prints a link that signs you in once, within a minute. Open it on the laptop while the session is there. When the tunnel breaks, the page says **Offline** and goes on once the tunnel is back; you stay signed in.

The session is also where the CLI is: every command works there, as on the PC itself.

**Does the SSH server run on Windows, and the office in WSL2?** Then the session starts in Windows. Type `wsl` first, and ask for the link with `--print`; without it, the page opens on the PC, because WSL can't tell that you came in over SSH:

```bash
ai-office open --print --remember
```

Is port 5310 taken on the laptop? Use another there, `ssh -L 6000:127.0.0.1:5310 <pc>`, and change the port in the link.

### Over Tailscale Serve

For every day: an HTTPS address of its own, only within your tailnet, while the office stays on `127.0.0.1`. With [Tailscale](https://tailscale.com/docs/features/tailscale-serve) on both machines and HTTPS certificates turned on for your tailnet:

1. On the PC, `tailscale serve --bg 5310`. It prints the address, such as `https://office.example.ts.net`, and stays after a restart.
2. Add its name, `office.example.ts.net`, under **Settings → Office → Server** to the names the office is reached by (`server.allowed_hosts`), restart the office, and press **Keep**. Until then the page says *Unknown host*.
3. On the PC, `ai-office open --print --remember --web https://office.example.ts.net` prints the link to open on the laptop.

Never use `tailscale funnel` for it: that opens the office to the internet.

### On your phone

With Tailscale on the phone too, open the https address of Tailscale Serve there and sign in with **Remember this browser**.

- **On the home screen:** Android's Chrome, *Add to home screen*, then *Install*. On an iPhone, *Share*, then *Add to Home Screen*; sign in once more in the app it makes, with a token, as it shares nothing with Safari.
- **Share to it:** Android's [share menu](guides/files.md#from-androids-share-menu).
- **Notifications while it is closed:** press the bell, turn on **Tell me on this phone**, and press **Test**. On an iPhone that is only possible in the app on the home screen.

You are told of the kinds that are on, of the project and what is asked, never what is in it. The office sends it to the push service of the phone's browser, of Google, Mozilla, Apple or Microsoft. That can't read it, but sees that something was sent, and when. The office needs internet for it, and nothing at home has to be opened. While you look at the office on the phone, you see it there, and on Android get no notification of it.

`ai-office notifications phone list` shows which phones are told, `test <id>` tries one and `remove <id>` stops it. Notifications end when the phone is signed out, also from elsewhere, and when it wasn't used for 30 days.

### Who is signed in

**Settings → Access** shows the browsers that are signed in, and `ai-office session list` does in the terminal. Lost a laptop or a phone? Sign its browser out there, or with `ai-office session end <id>`; a phone then gets no notifications any more.

## The daemon on your private network

For the CLI on the laptop itself, and for scripts there. Two things are required before the daemon listens on anything but loopback, and it refuses to start without them:

1. **Encryption**: `server.tls`, or `server.trusted_proxy` for a proxy that terminates TLS.
2. **A token** for your client, besides the one the daemon writes for its own machine.

### Create a token first

With the daemon still on `127.0.0.1`:

```bash
ai-office token create --name laptop --scopes read,interact,approve --expires 90d
```

The token is shown once. Add `admin` only for a client that manages backends, templates and tokens, and `--projects <ids>` to limit it to some projects. See [Scopes](../README.md#scopes).

### Listen on Tailscale or WireGuard

On the server, in `~/.ai-office/config/config.yaml`:

```yaml
server:
  # The server's address on the private network, not 0.0.0.0
  host: 100.64.0.10
  tls: self-signed
  # Names and addresses clients use besides `host`
  allowed_hosts: [office, office.example.ts.net]
```

Restart the daemon (`ai-office stop`, `ai-office start`). `start` prints the certificate's fingerprint; later `ai-office tls fingerprint` prints it again.

On your laptop:

```bash
ai-office context add home --url https://office:5300 --fingerprint AB:CD:… --token aio_…
ai-office status
```

`--token` puts the token in your shell history and process list; setting `AI_OFFICE_TOKEN` for that one command avoids the latter. The context is saved in `~/.ai-office/cli.yaml`, readable only by you; `--token-env <VAR>` or `--token-file <file>` keep the token itself out of it. `ai-office context use local` goes back to the daemon of the machine you are on. A context only ever sends its own token: `AI_OFFICE_TOKEN` goes with `AI_OFFICE_URL` or to the daemon of this machine, never to a context, so a token for one daemon can't reach another. To have a context use that variable, add it with `--token-env AI_OFFICE_TOKEN`.

With the fingerprint pinned, the CLI accepts exactly that certificate and sends nothing, your token included, to a server presenting another one. The self-signed certificate is made once, kept in `~/.ai-office/tls/` and lasts ten years. Delete both files and restart to replace it; clients then need the new fingerprint.

To use your own certificate (for example from `tailscale cert`):

```yaml
server:
  host: 100.64.0.10
  tls:
    cert: ~/certs/office.crt
    key: ~/certs/office.key
  allowed_hosts: [office.example.ts.net]
```

A certificate a public authority signed needs no `--fingerprint`. Restart the daemon after renewing it.

### `ai-office open` on the laptop

With the web UI at an address of its own, over [Tailscale Serve](#over-tailscale-serve) or [another way with HTTPS](../clients/web/README.md#reaching-it-from-another-machine), tell the context where that is. Then `ai-office open` on the laptop opens it, with the rights of the context's token:

```bash
ai-office context add home --url https://office:5300 --fingerprint AB:CD:… --token-env OFFICE_TOKEN --web https://office.example.ts.net
```

### What differs from a local daemon

- `ai-office project create` sends the folder you are in, or `--dir`; it must exist on the server, inside its `workspace_roots`.
- In a project folder, commands without `--project` take the project of the nearest `.ai-office/project.json` upwards and say on stderr which, and from which folder; `--quiet` hides that. A daemon on this machine checks that the project's folder really is that one; folders of another machine can't be compared, so a `project.json` that a worker left in a subfolder counts if your copy of the project has it. Name the project with `--project` if the message isn't what you expect. A daemon you reach through a context counts as another machine, even over a tunnel; one you name with `AI_OFFICE_URL` on a loopback address counts as this machine. So through a tunnel, or to a daemon in a container that sees your folders under other paths, give it a context.
- `ai-office position validate <paths>` and `ai-office playbook validate <paths>` check files of the machine you run them on; without paths they report on the daemon's.
- `ai-office stop` stops the daemon the context names (it needs the `admin` scope).

## Behind a Caddy reverse proxy

Caddy obtains the certificate and terminates TLS; the daemon speaks plain HTTP to it. With both on one machine:

```yaml
# config.yaml
server:
  host: 127.0.0.1
  trusted_proxy: true # the proxy runs on this machine
  allowed_hosts: [office.example.com]
```

```
# Caddyfile
office.example.com {
	reverse_proxy 127.0.0.1:5300
}
```

Clients use `--url https://office.example.com` and no fingerprint. Caddy passes the event stream and WebSocket through as they are; with nginx, turn buffering off for `/api/v1/events` and pass the `Upgrade` headers for `/api/v1/ws`.

With the proxy on another machine, bind an address it can reach and name it:

```yaml
server:
  host: 10.0.0.5
  trusted_proxy: 10.0.0.2 # or a range such as 10.0.0.0/24
  allowed_hosts: [office.example.com]
```

On this machine, set `AI_OFFICE_HOST=10.0.0.5` and `AI_OFFICE_TOKEN` for the CLI. The daemon then answers plain HTTP only to that proxy and to itself, and believes `X-Forwarded-*` headers only from the proxy.

### Forwarded headers

Without `trusted_proxy`, the daemon still believes `X-Forwarded-*` from its own machine, so that a web server next to it can say which browser is asking.

- That does not make it a TLS proxy: a `host` other machines can reach still needs `tls`. Nor does it make the daemon send HSTS; only its own TLS or a `trusted_proxy` does.
- Set `trusted_proxy: false` to believe no one. Otherwise any process on the machine can claim an address, including agent code run with `execution.runner: bwrap` and `network: own_network`, which shares the machine's network. Tokens are too long to guess, so this only lets such code dodge the per-address limit on failed sign-ins.
- The daemon believes only the last hop. If the web server itself sits behind a proxy it trusts (`--trusted-proxy`), the daemon sees that proxy's address for every browser. To count each browser on its own, list both: `trusted_proxy: [loopback, <the proxy's address>]`.
- The connection between the web server and the daemon is not encrypted: keep it on a network you trust.

## Changing the server from a client

With an `admin` token you can also change these settings in the web UI, under **Settings → Office → Server**. So that a mistake can't lock you out, they are on trial after the restart:

1. Save, agree to what opens the office further, and restart.
2. Within two minutes, press **Keep**, or run `ai-office office keep`. That shows that a client gets through.
3. If nobody does, the office puts the previous settings back, also in `config.yaml`, restarts, and tells you in your inbox. `ai-office office keep --undo` does so at once.

- A web server on the same machine follows a new port and certificate by itself, unless you gave it `--daemon`. Elsewhere, point it and your CLI contexts at the new address within the two minutes.
- With `AI_OFFICE_PORT` set, a new port has no effect, so it is refused.
- What you edit in `config.yaml` yourself is not on trial.

## What protects the API

- Every request needs a token (see [Authentication](../README.md#authentication)); failed attempts are rate limited per address.
- `server.rate_limit_per_minute` (default 600) limits each token; `server.request_timeout_seconds` (default 30) is how long a client may take to send a request, and bodies are at most 256 KB.
- Only `Host` names in `allowed_hosts`, the bound address and loopback names are answered. A port in `Host` must be the daemon's own, except on requests from the `trusted_proxy`, which may serve on any port (`https://office.example.com:8443`).
- Browser pages may call the API only from the origins in `server.cors_origins` (default: none).
- Security headers are sent with every response, with HSTS over TLS.
