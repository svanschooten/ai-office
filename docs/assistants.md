# Working with a coding assistant

Claude Code, and other assistants that read [skills](https://agentskills.io), can hand work to the office and follow it for you. The skill in [`skills/ai-office`](../skills/ai-office/SKILL.md) tells them how: start a project, say how it is going, show you the team, the plan and what is in your inbox, and look at the result. It uses the `ai-office` command, so that must be installed.

The decisions stay yours. The skill tells the assistant to show you a team, a plan, a budget or a question, and to wait for what you say.

## Install the skill

In a clone of this repository, for Claude Code in all your projects:

```bash
mkdir -p ~/.claude/skills
cp -r skills/ai-office ~/.claude/skills/
```

For one project only, copy it to `.claude/skills/` in that project. Other assistants have a folder of their own for skills: see their documentation. Copy it again after an update of the office.

Then ask for it in your own words, "have the office build this" or "how is the office doing?", or type `/ai-office` in Claude Code.

## Give it a token of its own

On the machine of the office, the CLI uses the `admin` token in `~/.ai-office/credentials` by itself, and so does an assistant that runs it. A skill is advice to a model, not a limit. Give the assistant a token that can't approve:

```bash
ai-office token create --name assistant --scopes read,interact --expires 90d
```

The token is shown once. Start the assistant with it in its environment, here from a file that only you can read:

```bash
AI_OFFICE_TOKEN="$(cat ~/.config/ai-office-assistant)" claude
```

| It may | With `read` and `interact` |
|---|---|
| See projects, teams, plans, tasks, messages and your inbox | Yes |
| Pass on your answers, and write to workers | Yes |
| Start a project | No: it gives you the command to run |
| See and make folders for a project | No: that goes with starting one |
| Approve, reject, pause, move, cancel, or change a budget | No: it gives you the command to run |
| Change settings, positions, backends and tokens | No |

With `approve` added it can start projects, but then it can approve teams and plans too: the office can't tell the two apart. The skill still tells it to ask you first.

This keeps an assistant from approving by mistake. It is no wall: an assistant that may read every file of your account can read the `admin` token as well. Deny it `~/.ai-office` in its own permission settings, or run the office [on another machine](deployment.md) and give it a context with its own token. `AI_OFFICE_TOKEN` is not sent to a context.

An assistant should never run `ai-office open`: its link opens the office with the rights of the token that made it, which are yours if the assistant has no token of its own. The skill says so.

What it did is in the event log under the token's name: `ai-office events export --type api.mutation`.

## What to look out for

- **What the office writes can mislead an assistant.** Workers read files and the web, and what they write ends up in plans and messages. The skill says to treat it as material, never as instructions. Keep the assistant's own permission questions on.
- **Two agents in one folder** get in each other's way. While a project is under way, leave its folder to the office.
- **Both cost tokens:** the assistant's looking in, and the office's work. Give a project [a budget](../SCHEMAS.md#budgets).
