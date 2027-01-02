# Connections

A connection lets workers use a service, such as the issues, pull requests and code of a private repository on GitHub. It goes through MCP, the common way to give a model tools. They read through it, and can send too, such as a comment on an issue, after asking you. How it is made safe is in [ADR-033](../decisions/033-connections.md).

**1. Make a key** that can do no more than it needs. On GitHub that is a [fine-grained token](https://github.com/settings/personal-access-tokens/new), for only the repositories it is about, with only rights to read. If workers should send too, give it the rights to write for that and no others. It is the one limit that holds whatever a model does.

**2. Add the connection.** GitHub, GitLab, [Gmail and Google Calendar](#gmail-and-google-calendar) come ready-made. Anything else is [an MCP server of your own](#your-own-mcp-server). This asks for the key, without showing it in your shell history:

```bash
ai-office connection add github --api-key -
```

For GitHub this gives only its tools that read. Add `--sending` to get those that change and send too. GitLab has both at its one address.

**3. Look at its tools, and turn on what you want.** They are all off at first. You see all that a model gets of each, also what it says of its arguments. A tool that is on is either *allowed* or *asks first*. One that the service says only reads is allowed, so workers use it without asking you. Any other asks first:

```bash
ai-office connection show github
```

```bash
ai-office connection allow github issue_read list_issues
```

`--ask` makes a tool ask first, also one that reads. `--without-asking` allows one beforehand; then what workers send with it goes out unseen.

**4. Give it to a project** or small job. Its workers have it from their next turn on; `--position researcher` gives it to only those:

```bash
ai-office connection give <project> github
```

Or give it from the start, to a small job, a project or each run of a routine. `--no-web` keeps its workers off the web, and `github=researcher` gives it to that position only:

```bash
ai-office job start "Sum up the issues of this week" --connection github --no-web
```

## A call that asks

When a worker calls a tool that asks first, nothing is sent. The call waits in your inbox, and you are told of it. Its task waits too, while other work goes on. You see the service, the tool, the worker, the project and everything that will be sent:

```bash
ai-office connection calls
```

```bash
ai-office connection approve <id>
```

```bash
ai-office connection refuse <id> "Not this week"
```

The office sends exactly what you saw, once, and the worker gets the answer. With `--remember` your answer counts for that tool from then on: it is allowed, or off, in every project with this connection. A worker can have at most five calls waiting.

- **A call that you allow later** is not sent when the tool changed, was turned off, or the project no longer has the connection. The call is closed and the worker is told. It is also closed when the project ends or the worker is gone.
- **When the answer is lost,** or the office stops while sending, the call may or may not have been done. It is never tried again by itself: look at the service.
- **Who may answer.** In the API, allowing and refusing take the scope `approve`, and remembering takes `admin`. A reply to the inbox item sends nothing.

**In the web UI** you add a connection and turn on its tools in **Settings, Tools**, and in the building at the workbench in the engine room. A project's page and its floor sign show under *From outside* what it has, let you change that, and list what went out. The forms for a new project, a small job and a routine have the same choice.

## When the service asks you something

A service can want a yes of your own before it does a call, also for a tool that you allowed without asking. Google does so before it changes an appointment. Its question goes to your inbox, with the call it is about:

```bash
ai-office connection calls
ai-office connection call <id>
ai-office connection answer <id> yes
ai-office connection answer <id> no
```

- **The office never answers for you,** and the words are the service's own, not the office's. Give no password there. When it asks for something to fill in, `connection call` names it: answer with `--set <name>=<value>`.
- **You have 10 minutes.** After that the office says no, and the worker is told. It also says no when the project ends or the office stops.
- **To be asked once** for such a tool, set it to *Allowed*: then only the service asks you. Do that only when you know that it asks each time.
- **A choice such as *Always allow* in the service's own question** is kept by the service, not by the office. With the tool set to *Allowed* here as well, nobody asks you any more. To be asked again, set the tool to ask first in the office.
- **A choice such as *Deny* in it** goes to the service when you answer yes, as part of your answer. To refuse, answer no.
- **A yes in the terminal** shows the question first and asks if you are sure. `--question <id>`, as `connection call` prints it, answers only that one.
- A question that sends you to another page, or asks for a password, key or code, is not passed on: the call then fails.

## A call in the web UI and the building

- **What a tool may do** is set under **Settings, Tools**: press **Tools** on the connection, and choose *Off*, *Ask first* or *Allowed* for each. **All tools at once** sets them together, but never turns on one that changed since you agreed: read that one and set it by itself. Choosing *Allowed* for a tool that doesn't say it only reads asks you to confirm it.
- **GitHub** is added with only reading, unless you choose **Also tools that send** in the form.
- **A call that waits** is a card in the **Inbox**, on its project's page, and in the building in your tray, in the mail room and in the chat with the worker. It has everything that will be sent; when that is long, scroll in its box. Press **Allow this call**, or **Refuse** and say why if you like. **Remember for this tool** does what `--remember` does, and takes the scope `admin`. There is no reply to write and nothing to dismiss: the card goes when you put it away after your answer, or when you leave the page.

- **What a service says is not trusted.** What a tool answers is marked as from outside, like a web page. It can still fool a model, so think of who can write there: anyone can open an issue in a public repository.
- **What workers read goes to the models they run on.** `ai-office connection project <project>` shows which backends those are.
- **The web is on beside it.** So a worker that was fooled can put what it read in an address it opens. `ai-office connection log <project>` shows every call, address and search since the project had a connection. What code does in a sandbox with a network isn't in there. `ai-office connection web <project> off` turns the web off for a project, also in the sandbox.
- **A tool that changes goes off.** If the service gives a tool another text or other arguments, workers no longer get it, and your inbox says so. `connection show` has both texts, and `connection allow` agrees to the new one. The office looks at least once an hour while the tools are used, and with `ai-office connection check github`.
- **At most 20 tools** for one project: each costs tokens in every call, and a small model loses its way.
- **When it fails three times in a row,** it is left alone for five minutes and your inbox says why. Give another key with `ai-office connection key github --api-key -`.
- **GitLab** works the same, with `connection add gitlab`. Its key has to be a fine-grained token with *MCP tool: Execute*. For your own GitLab, use a name of your own and `--url https://<address>/api/v4/mcp`.
- **Services where you sign in with a browser** don't work yet, other than [Gmail and Google Calendar](#gmail-and-google-calendar).
- **Project managers** and the CEO never have a connection.

In the API these are at `/api/v1/connections` and `/api/v1/projects/<id>/connections`. Adding one or turning on tools takes the scope `admin`, giving one to a project `approve`.

## Your own MCP server

Any MCP server with an address works. Choose a name for it, and give the address:

```bash
ai-office connection add notes --url https://notes.example.com/mcp --api-key -
```

In the web UI and the building, choose *Add a connection* and then *Your own MCP server*. Its tools are all off at first, as with a ready-made one.

- **The address** is where the server answers over HTTP. Most end in `/mcp`. An older kind that ends in `/sse` doesn't work.
- **On your own network,** say so: `--local`, or the box in the form. Without it the office refuses an address of your network, and one that starts with `http://`. On the internet it has to be `https://`, as your key could be read on the way.
- **`127.0.0.1` is the computer the office runs on.** In WSL that is usually not the Windows around it. To reach a server in Windows, use the address that `ip route show default` prints after *via*, or the one Windows has on your network. The server then has to listen on that address too, and the Windows firewall has to let it through. In a container, `127.0.0.1` is the container itself.
- **A server without an address** is a program that an AI tool starts itself. The office doesn't start servers, but [a bridge](#a-server-without-an-address) gives one an address.
- **What its tools do, they do where the server runs,** outside the sandbox of the office. One that runs code in a program such as Blender or Godot runs it on your computer, with your rights. Keep such a tool on *ask first*, and read the code before you allow a call.

### A server without an address

Its own guide then gives a command, such as `npx -y @coding-solo/godot-mcp`, and no address. [Supergateway](https://github.com/supercorp-ai/supergateway) is a program by others that runs such a command and gives it an address. It needs Node.js. Keep it running in a terminal of its own:

```bash
npx -y supergateway@4.5.0 --stdio "npx -y @coding-solo/godot-mcp@0.1.1" --outputTransport streamableHttp --port 8000 --host 127.0.0.1
```

```bash
ai-office connection add godot --url http://127.0.0.1:8000/mcp --local
```

- **Leave `--host 127.0.0.1` in.** Without it the bridge listens on your whole network, and whoever reaches it can use the server.
- **Name the version,** as here. Without it, `npx` can fetch another one the next time, which then runs on your computer.
- **Each call starts the program anew,** which takes a second or more. What it remembers between two calls is lost, so a tool such as one that reads the output of a game started by an earlier call has nothing to read.
- **What was tried:** Supergateway 4.5.0 with `@coding-solo/godot-mcp` 0.1.1 and with `uvx blender-mcp`. The office read their tools and called one of each, without Godot or Blender running.
- None of these tools says whether it only reads, so each asks you first. `execute_blender_code` of `blender-mcp` runs any code it is given: keep it that way.

## Gmail and Google Calendar

These take no key: you sign in with Google. In the web UI, choose *Add a connection* and then *Gmail* or *Google Calendar*; it walks you through the steps below. In the terminal:

```bash
ai-office connection add gmail
ai-office connection add google-calendar
```

**1. Make your own Google client.** Google wants to know which app asks. It is free, only for your own account, and you do it once for both. Open [Google's setup page](https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true), choose or create a project, and give the client a name such as *AI Office*. Leave *Desktop app* and *Use this client for an AI-powered agent* as they are, agree to the policy and press *Continue*.

**2. Give the office the client ID and secret** that Google shows. The ID ends in `.apps.googleusercontent.com`. They are kept in `secrets.yaml`, readable by you alone, and never shown again. In the terminal, `--client-id <id> --client-secret -` reads the secret from stdin.

**3. Choose what it may do.** By default it can only read. *Read, send and change* (`--sending`) adds writing drafts and sending mail, or adding, changing and deleting appointments. It never asks to delete or label mail. Each call asks you first, unless you say otherwise. For some actions, such as adding an appointment, Google also wants you to [confirm it to Google itself](#when-the-service-asks-you-something).

**4. Sign in.** Open the address the office shows. Google may warn that it hasn't verified the app: it is your own client, so press *Advanced* and then *Go to …*. Leave the boxes ticked.

After that, turn on tools and give the connection to a project, as above.

**When the browser is on another computer,** such as your phone, or a laptop that reaches the office over SSH, the page Google sends you to can't load: it is on the office's own computer. Copy its whole address from the top of the browser (it starts with `http://127.0.0.1`) and paste it where the office asks, or run `ai-office connection sign-in <name> --address "<address>"` within 10 minutes. `--no-wait` shows the address and returns at once.

**When Google ends the sign-in,** your inbox asks you to sign in again: press *Sign in again* on the connection, or run `ai-office connection sign-in <name>`. Its tools and projects stay. Google ends each sign-in after 7 days while the project is in *Testing*; you find that under [Audience](https://console.cloud.google.com/auth/audience), where you can publish it.

**To stop,** remove the connection. The office withdraws its access at Google where it can; while another connection uses the same project at Google, it only forgets its own sign-in, as withdrawing would end both. You can always withdraw access yourself at [myaccount.google.com/connections](https://myaccount.google.com/connections). `ai-office connection forget-google` forgets your client ID and secret.
