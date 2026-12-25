# Give your project an AI team

ai.office organizes AI agents into a team to work on your project. You review and approve the team and its plan before work begins. [Source: product README](../reference/product/README.md)

[Get started](#get-started)

## Explore the office building

**Building preview · Desktop**

See your office as a building, with a place for the CEO, your projects and the people working on them. The building view is a preview for wider screens; on a phone, use the regular web pages. The four floors below are built. Other floors shown under scaffolding are **coming soon** and are not available as rooms yet. [Source: building guide](../reference/product/GAME.md)

### CEO penthouse · Available in preview

Meet the CEO, start a project at the drafting table and open the tray to see decisions waiting for you. [Source: building guide](../reference/product/GAME.md)

### Project floor · Available in preview

Each project has its own floor. See the team at work, open the whiteboard for the plan and tasks, or visit the post box for messages. [Source: building guide](../reference/product/GAME.md)

### Lounge · Available in preview

When workers have no task, they can take a break here. They return when there is work to do. [Source: building guide](../reference/product/GAME.md)

### Lobby · Available in preview

See people arrive, check the office directory and catch up on what happened while you were away. [Source: building guide](../reference/product/GAME.md)

## Take a look around the web UI

The web UI brings your projects and decisions together in one place. [Source: product README](../reference/product/README.md)

- **Inbox:** Find questions and decisions waiting for you, including team and plan approvals.
- **Team proposal:** Review the CEO’s proposed positions and the reason for each. Approve or reject the team.
- **Plan:** Review the proposed plan and approve it or send it back.
- **Task board:** Follow work that is to do, in progress or done.
- **Workers and usage:** See workers, their positions and states, and check token usage and cost by project. [Sources: product README](../reference/product/README.md); [image guide](../reference/IMAGES.md)

## From your request to the result

1. **Describe your project.** The CEO reviews your request and proposes a team.
2. **Your decision 1: approve the team.** Review the proposal and change it if you wish before approving the hires.
3. **Review the plan.** The project manager works with the team to make a plan. Answer questions as they arise.
4. **Your decision 2: approve the plan.** Approve it before execution begins, or send it back for changes.
5. **Follow the work and collect the result.** The team works through its tasks; the project manager declares completion and you review the result in your project folder. [Sources: product README](../reference/product/README.md); [first project tutorial](../reference/product/tutorial.md)

## A team with different skills

A position is a job description: it defines what a worker does and which tools it can use. Your project might need a project manager to plan and coordinate, a writer to draft, a coder to build, or a proofreader to review text. You can also write your own positions and adjust a proposed team before approving it. [Sources: positions guide](../reference/product/positions.md); [first project tutorial](../reference/product/tutorial.md); [product README](../reference/product/README.md)

## You stay in control

- **Approvals:** You decide on the team and plan, and approve requests for extra staff.
- **Sandbox:** Code and commands run in a disposable container limited to the project folder, without network access by default. Docker or Podman is needed for workers that run code.
- **Budgets:** Set spending limits; a project pauses if it uses up its budget. You can also pause and resume work yourself.
- **Checks:** Add your own checks, such as tests, to run when work is handed in. A failed check sends the task back to the worker.

These protections have limits. Use a case-sensitive drive for the project: on a case-insensitive drive, code agents run can access files the sandbox is meant to protect. What you allow workers to read is sent to the model backend you choose. [Sources: product README](../reference/product/README.md); [first project tutorial](../reference/product/tutorial.md)

## Free and open source

ai.office is free and open source under the MIT License. Explore the code, follow releases or contribute on GitHub. [Sources: product README](../reference/product/README.md); [MIT license](../reference/product/LICENSE)

[View the repository](https://github.com/svanschooten/ai-office) · [See releases](https://github.com/svanschooten/ai-office/releases)

## Get started

You’ll need Node.js 22.22 or later in the 22.x series, a model backend, and Docker or Podman if workers will run code. Install ai.office from source: [Source: product README](../reference/product/README.md)

```bash
git clone https://github.com/svanschooten/ai-office.git
cd ai-office
npm ci
npm run build
npm install -g ./packages/cli
```

Start the office:

```bash
ai-office start
```

Choose and configure your models before real use. The default is a lightweight local starting point, not a recommendation; the full guide explains how to set up a backend and choose models. To check your setup: [Sources: product README](../reference/product/README.md); [first project tutorial](../reference/product/tutorial.md)

```bash
ai-office office doctor
```

Create a project in a case-sensitive folder inside your home directory, and initialize Git if it is not already a repository: [Sources: product README](../reference/product/README.md); [first project tutorial](../reference/product/tutorial.md)

```bash
mkdir -p ~/my-blog
cd ~/my-blog
git init
ai-office project create "Build a personal blog with markdown support" --name MyBlog
ai-office office watch
```

Stop watching with Ctrl+C. When a proposal is ready, review it in your inbox. Approve the team first; once the plan is ready, review and approve that too: [Source: product README](../reference/product/README.md)

```bash
ai-office inbox
ai-office approve team
ai-office approve plan
ai-office board show
```

[Read the full first-project guide](https://github.com/svanschooten/ai-office/blob/HEAD/docs/tutorial.md) · [Read the setup instructions](https://github.com/svanschooten/ai-office#quick-start) · [Explore positions](https://github.com/svanschooten/ai-office/blob/HEAD/docs/positions.md)

## Contact

Have a question or found a problem? [Open an issue on GitHub](https://github.com/svanschooten/ai-office/issues).

## Sources and verification

- [Product README](../reference/product/README.md): product, workflow, security, quick start, web UI, repository and license.
- [The office building](../reference/product/GAME.md): building preview, floor descriptions and availability, and desktop limitation.
- [Positions, workers and teams](../reference/product/positions.md): roles, team proposals and task board.
- [Your first AI.Office project](../reference/product/tutorial.md): setup, model choices, project folder, approvals and controls.
- [MIT license](../reference/product/LICENSE): license terms.
- [Image guide](../reference/IMAGES.md): supplied image subjects and unavailable-floor scaffolding.

Setup commands were checked against the supplied README and tutorial; the folder-creation commands adapt their examples, and `git init` follows the README’s instruction for a new repository. Guide URLs combine the repository address with documentation paths in the README; their live availability was not tested, as this assignment calls for no external research. Image projects are made up. [Source: image guide](../reference/IMAGES.md)
