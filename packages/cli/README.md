# @svanschooten/ai-office

The command line of [AI.Office](https://github.com/svanschooten/ai-office): run a small company of LLM agents on your own machine. A CEO takes in your projects, project managers plan them and workers carry them out, while you approve what matters.

This package is the `ai-office` command. It starts the daemon on this machine and talks to it, or to a daemon elsewhere, over its HTTP API.

## Install

You need Node.js 22.22 or later (22.x), a model backend ([LM Studio](https://lmstudio.ai) is set up by default) and, for workers that run code, Docker or Podman.

```bash
npm install -g @svanschooten/ai-office
```

## Get started

```bash
ai-office start --web                # creates ~/.ai-office/, starts the daemon and the web UI
ai-office open                       # the web UI in your browser, signed in
ai-office office doctor              # what is missing, such as a model
mkdir my-blog && cd my-blog
ai-office project create "Build a personal blog with markdown support" --name MyBlog
ai-office office watch               # follow along until Ctrl+C
ai-office inbox                      # the team proposal, then the plan
ai-office approve team
ai-office approve plan
ai-office board show
```

The shipped setup runs everything on one small local model. Point it at the models you want before real use; [the tutorial](https://github.com/svanschooten/ai-office/blob/master/docs/tutorial.md) walks through it.

## Talking to another daemon

The CLI reaches a daemon only through its API, so the daemon can run on another machine: `ai-office context add` names it and `--context <name>` picks it. HTTPS is pinned to the daemon's certificate. See [running the office on another machine](https://github.com/svanschooten/ai-office/blob/master/docs/deployment.md).

## Test your office or a model

```bash
ai-office benchmark list                 # how models did
ai-office benchmark run --tests quick    # four short tests with your own office
```

A run takes from minutes to hours, needs Docker or Podman, and costs money when your office uses a paid provider: it says how much at most, and asks first. See [the benchmark](https://github.com/svanschooten/ai-office/blob/master/docs/testing.md#benchmark).

## More

- [README](https://github.com/svanschooten/ai-office/blob/master/README.md): the whole system, every command and the configuration
- [Tutorial](https://github.com/svanschooten/ai-office/blob/master/docs/tutorial.md)
- [API reference](https://github.com/svanschooten/ai-office/blob/master/docs/api.md)

Installing `@svanschooten/ai-office` also installs `@svanschooten/ai-office-daemon`, which `ai-office start` runs, `@svanschooten/ai-office-web`, the web UI, and the packages it builds on.

## License

MIT
