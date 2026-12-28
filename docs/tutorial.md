# Your first AI.Office project

You give the office a task, approve the team and the plan it proposes, answer its questions and collect the result. This takes the small example of a blog post; anything that ends in files in a folder works the same way.

You need AI.Office installed ([quick start](../README.md#quick-start)) and a model backend. For workers that run code you also need Docker or Podman; this project doesn't.

## 1. Start the office

```bash
ai-office start
```

The daemon runs in the background and keeps everything in `~/.ai-office/`. `ai-office stop` ends it; nothing is lost.

Prefer a browser? `ai-office start --web` and `ai-office open` bring you to a page with the next two steps.

## 2. Choose the models

The shipped backend, `lmstudio`, expects LM Studio's server on this machine at `http://localhost:1234/v1`. Start it in LM Studio's Developer tab. For LM Studio on another machine, turn on "Serve on Local Network" there and give its address:

```bash
ai-office backend update lmstudio --url http://localhost:1234/v1
```

Then check it:

```bash
ai-office backend test lmstudio
```

```bash
ai-office office doctor
```

The doctor lists models that are asked for but not offered. Everything uses one small model, `qwen3.5-4b`, so that the office runs on modest hardware with one model loaded; load it in LM Studio with a context length of at least 16k tokens. For real work, give the CEO, the project managers and the positions you use larger models:

- **A position:** copy it into your folder, then change `default_backend` and `default_model` in the file it names. The change applies within seconds.

  ```bash
  ai-office position new writer --from writer
  ```

  Do the same for `project-manager`, which every team has, and for other positions you expect to hire.

- **The CEO:** it uses the new model from its next turn on.

  ```bash
  ai-office ceo update --backend lmstudio --model <model>
  ```

For a hosted model, connect the provider with an API key. `--ceo` moves the CEO, and new hires, to it:

```bash
ai-office backend connect anthropic --api-key - --ceo
```

## 3. Submit the project

A project lives in a folder inside your home folder (see `workspace_roots`), but not the home folder itself: a project may not contain the office's data folder. In WSL, keep it on the Linux side, not under `/mnt/c`: on a Windows drive the [sandbox can't protect](operations.md#a-project-on-a-case-insensitive-drive) files such as `.env`.

```bash
mkdir -p ~/office-tutorial && cd ~/office-tutorial
```

```bash
ai-office project create "Write a short blog post about offices" --name Blog
```

The CEO analyses the task, writes `.ai-office/project.md` and proposes a team. Follow it live in a second terminal with `ai-office office watch` (Ctrl+C ends it). Commands run in the project folder know which project you mean.

## 4. Approve the team

```bash
ai-office inbox
```

The CEO may have questions about the project. Answer them first, and the project manager starts with your answers:

```bash
ai-office project questions
```

```bash
ai-office project answer 1 "For our own website."
```

Then approve the team:

```bash
ai-office approve team
```

The command shows the proposal and asks before hiring. Every team has a project manager. You can change the proposal as you approve it, for example `--budget 5` to cap the cost, or `--set writer-1=proofreader` to fill a slot from another template.

## 5. Answer questions

The project manager now plans. If someone needs a decision from you, it arrives in your inbox. Read it and reply; the answer goes to whoever asked.

```bash
ai-office inbox
```

```bash
ai-office inbox show <id>
```

```bash
ai-office inbox reply <id> "Make it cheerful."
```

## 6. Approve the plan

When the plan is submitted, review it. It is also the Plan section of `.ai-office/project.md`.

```bash
ai-office approve plan
```

To send it back instead: `ai-office reject plan --reason "Shorter, please"`.

## 7. Follow the work

```bash
ai-office board show
```

```bash
ai-office worker list
```

```bash
ai-office worker show <name>
```

You can write to anyone, and take control at any time:

```bash
ai-office message send worker:<name> "Keep it under 200 words."
```

`ai-office worker pause <name>` and `ai-office project pause` stop work within one step; `resume` carries on. If a budget is used up, the project pauses until you raise it with `ai-office project budget`.

## 8. Collect the result

The project manager declares the project complete once every task is done. The deliverables are in the folder.

```bash
ai-office project status
```

```bash
ai-office events verify
```

```bash
ai-office project archive
```

```bash
ai-office stop
```

## Next

- [Position templates](../SCHEMAS.md#position-templates): hire your own kinds of worker.
- [Running the daemon](operations.md) and [on another machine](deployment.md).
- [CLI reference](cli.md).
