# Positions, workers and teams

A **position** is a job description: what an agent can do, which tools it gets and how it behaves. A **worker** is an employee the CEO hires into a position for one project. Together, a project's workers are its **team**.

## Where templates live

A position is one YAML file, its template. Templates are read from three places, each overriding the one before by `id`:

1. the templates that ship with AI.Office,
2. your own, in `~/.ai-office/positions/`,
3. a project's, in `<project>/.ai-office/positions/`.

Workers can't write to a project's templates. Still, read them before you approve a team in a project you didn't create.

## Adding and changing templates

- Add a file to add a template. The folders are watched, so a valid change applies within seconds.
- An invalid file keeps the previous version and puts the error in your inbox.
- A worker keeps the version it was hired with until you run `ai-office worker reload <name>`. Its backend and model stay as they are even then: change them with *Change model* on its card in the web UI or the building, or with `ai-office worker update <name> --backend <id> --model <model>` (needs `admin`).
- In the web UI, under Settings → Templates, a form edits the template: it lists the tools, playbooks, backends and models there are, and shows what is wrong at its field. It changes only the lines it has to, so your comments stay, and you can switch to the YAML at any time.
- Over the API, `POST /api/v1/positions` with `{ "yaml": "…" }` saves a template into your folder. The `PositionTemplate` schema in `/api/v1/openapi.json` describes its fields.
- Offices created before templates were layered have copies of the shipped ones in `~/.ai-office/positions/`. Delete those you didn't change, to follow updates.

## Writing a position

Create `~/.ai-office/positions/field-researcher.yaml`:

```yaml
id: field-researcher
name: "Field Researcher"
system_prompt: |
  You are an expert researcher. Your goal is to find accurate information
  about {{topic}} and summarize it.
variables:
  - name: topic
    default: "general subjects"
tools:
  allowed: [web_search, execute_command, read_file, ask_user]
```

The main fields:

| Field | Meaning |
|---|---|
| `id` | Unique identifier, such as `coder`. It is public when you [share a benchmark](testing.md#share-a-result) in which the position took part |
| `name` | Readable title, such as `Senior Developer` |
| `role` | `worker` (default) or `project_manager` |
| `system_prompt` | The core instructions for the model |
| `tools` | What the worker may use, such as `read_file` or `web_search` |

You can also set:

- **Variables**: placeholders in the prompt, such as `{{topic}}`, with defaults. `default_position_variables` in `config.yaml` overrides them per position. `{{name}}`, `{{id}}`, `{{team}}` and `{{project}}` are always there.
- **Model**: the backend and model this position prefers.
- **Workspace limits**: which file types the worker may touch, and how large the project may be.
- **Resource limits**: token budget and context size.

Every field and tool is described under [position templates](../SCHEMAS.md#position-templates). Check a file with `ai-office position validate <file>`.

## The sandbox

Code and commands of a position's workers run in the [sandbox](../SCHEMAS.md#execution-sandbox) that `config.yaml` sets, without network unless you say otherwise. A position can set its own:

```yaml
execution:
  network: egress          # none | egress | own_network
  image: "python:3.13-slim"
  browser_image: "my-browser:1"   # what take_screenshot runs in
```

`egress` lets code these workers run reach the internet, and so send project files there, but not your own network or this machine. `own_network` lets it reach your router, other computers and, with bwrap, services on this machine too. That waits for your yes, for each version of the template: the web UI asks when you save it, and `ai-office position allow-network <id>` does for a file you changed yourself. A check can name its own `image` too.

You can set this in the file, or with an `admin` token through the API and the web UI's position form. Through the API only an `admin` can, and the file tools of workers can't write to any `.ai-office/positions`. When a folder that already holds templates becomes a project's, the office lists them and asks you first. The event log records each saved version (`position.updated`), and `ai-office office doctor` lists the positions and hired workers that open the network. A project's own templates can open it too: your inbox says so, and a team proposal marks the slot. Read them before you approve a team in a project you didn't create.

## Project managers

Every team has at least one project manager ([ADR-016](decisions/016-project-manager-in-every-team.md)): a position with `role: project_manager`, by default `project-manager`. The CEO proposes one, or more for a large project with independent workstreams. They count for `max_workers_per_team`, which the CEO keeps to; a team that is still too large can't be approved until you remove someone. The CEO doesn't propose the operations manager (`manager`), which does the same work; you can add it to a proposal.

- The first manager is the **lead**. It gets the planning and execution kick-offs, hands out the work and decides when the project is complete.
- Each further manager owns a workstream. The workers are spread over the lead and the workstreams.
- Workers ask scope questions to their manager, at the `pm` address.

Only managers get these tools:

| Tool | What it does |
|---|---|
| `report_status` | Reports to the CEO (a workstream manager reports to the lead) |
| `escalate` | Puts a decision in your inbox |
| `request_staff` | Asks for more staff; the CEO proposes them to you. Answer with `ai-office approve staff <id>` or `reject staff <id>` |
| `project_complete` | Declares the project done (lead only) |
| `checkpoint_propose` | Proposes [checkpoints](operations.md#checkpoints) with the plan (lead only) |
| `checkpoint_place` | Says which tasks one of your [checkpoints](operations.md#checkpoints) is for |

A manager template must also allow `manage_project_doc` and `submit_plan`.

A manager is offered only the tools its project's phase can use. Until the plan is approved it doesn't see `project_complete`; after that it doesn't see `submit_plan`. It sees `checkpoint_propose` only while it plans and may propose some, and `checkpoint_place` only while there is a checkpoint to place. It keeps the task board's tools while it plans, to assign, fix and drop tasks, and again when you send the plan back.

If a manager is terminated, or gives up on its work (for a reason other than a failing model or backend), the project pauses and a replacement is proposed in your inbox. Approving it resumes the project.

## The task board

The lead manager puts the work on the board, and workers report on their own tasks.

| Who | Tools |
|---|---|
| Manager | `task_create`, `task_assign`, `task_update`, `task_list` |
| Worker | `task_list_mine`, `task_start`, `task_block`, `task_submit` |

- A task is `ready` once its dependencies are done or cancelled. A ready task is sent to its owner while the project is executing.
- A task is blocked by the office when its owner gives up on it: its turns kept failing, or ended again and again without handing it in.
- The manager hears about blocked and submitted tasks. It can hand a blocked task back to the same owner twice; after that it has to give it to someone else or replace it, and you get a notice. Nor can it give the task to an owner it went back to twice already. A hand-in, or another task that is done, starts the count again.
- A project is complete only when the lead calls `project_complete`. That needs every task done or cancelled, and at least one done. A lead that closes the last task and ends its turn without it is reminded once.
- `project.md` shows the board. Ticking its checkboxes means nothing to the office.
- A lead that ends its planning turn without submitting the plan is reminded once.
- If nothing moves for `stall.minutes` (default 30, `0` turns it off), the manager is asked once. After as long again, you get one notice.

Follow the board with `ai-office board show --watch`.

## Adjusting a team proposal

Before you approve a team you can change it. A proposal has one slot per hire, such as `pm-1` or `coder-1`.

For the common changes, use the options of `approve team`:

```bash
ai-office approve team --pm-count 2 --set coder-1=architect --budget 10
```

Over the API, send a list of operations to `PATCH /api/v1/projects/:id/team-proposal`:

```json
{
  "operations": [
    { "op": "set_template", "slot_id": "coder-1", "template_id": "architect" },
    { "op": "set_pm_count", "count": 2 }
  ],
  "dry_run": false
}
```

| Operation | Fields |
|---|---|
| `set_template` | `slot_id`, and `template_id` or `template` |
| `set_variables` | `slot_id`, `variables` |
| `set_model` | `slot_id`, `backend`, `model` |
| `add_slot` | `template_id` or `template`; optionally `variables`, `reason` |
| `remove_slot` | `slot_id` |
| `set_pm_count` | `count` (1 to 5) |
| `set_budget` | `budget`: `tokens`, `cost`, `workerTokens` |

- Either all operations apply or none do. A refusal answers 422 and says why.
- `dry_run: true` shows the result without saving it.
- `template` is the YAML text of a new template. It is checked and saved in the project's `.ai-office/positions/`. Its `id` must not be taken by a shipped template or one of yours.
- The team is hired from the template versions the proposal shows, even if a template changes before you approve.
- Decide with `POST …/team-proposal/approve` or `/reject` (`{ "reason": "…" }`).

Every change is recorded in the event log.
