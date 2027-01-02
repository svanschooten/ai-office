# AI.Office Design Decisions

Why AI.Office is built the way it is: a file per decision, with what was chosen, what else there was, and what follows from it. Code and documents refer to a decision by its number, such as `ADR-016`, so a number never changes and is never used again.

A new one takes the next number, as `docs/decisions/<number>-<name>.md`, and a line here. One that no longer holds stays, and its line says which came in its place.

| ADR | Decision | Status |
|---|---|---|
| [001](docs/decisions/001-ceo-driven-governance-model.md) | CEO-Driven Governance Model | Accepted |
| [002](docs/decisions/002-positions-vs-workers-distinction.md) | Positions vs Workers Distinction | Accepted |
| [003](docs/decisions/003-human-in-the-loop-by-default.md) | Human-in-the-Loop by Default | Accepted |
| [004](docs/decisions/004-tursolibsql-for-per-worker-storage.md) | Turso/libSQL for Per-Worker Storage | Superseded by [ADR-017](docs/decisions/017-one-officedb-for-all-state.md) |
| [005](docs/decisions/005-event-log-with-git-like-properties.md) | Event Log with Git-like Properties | Accepted; implemented as [ADR-018](docs/decisions/018-the-event-log-in-officedb.md) describes (SQLite with a hash chain, no git storage) |
| [006](docs/decisions/006-sandboxed-workspaces.md) | Sandboxed Workspaces | Superseded by [ADR-021](docs/decisions/021-isolated-execution.md) |
| [007](docs/decisions/007-typescript-over-python.md) | TypeScript over Python | Accepted |
| [008](docs/decisions/008-cli-first-gui-later.md) | CLI-First, GUI-Later | Accepted |
| [009](docs/decisions/009-backend-abstraction-for-multi-provider.md) | Backend Abstraction for Multi-Provider | Accepted |
| [010](docs/decisions/010-named-workers-from-pool.md) | Named Workers from Pool | Accepted |
| [011](docs/decisions/011-teams-as-temporary-project-groups.md) | Teams as Temporary Project Groups | Accepted |
| [012](docs/decisions/012-partial-system-prompt-customization.md) | Partial System Prompt Customization | Accepted |
| [013](docs/decisions/013-native-nodejs-events-for-communication.md) | Native Node.js Events for Communication | Superseded by [ADR-018](docs/decisions/018-the-event-log-in-officedb.md) |
| [014](docs/decisions/014-persistent-daemon-for-cli-state.md) | Persistent Daemon for CLI State | Accepted; the API and its security are [ADR-020](docs/decisions/020-api-authentication-with-scoped-tokens.md) |
| [015](docs/decisions/015-agent-communication-and-addressing.md) | Agent Communication and Addressing | Accepted |
| [016](docs/decisions/016-project-manager-in-every-team.md) | Project Manager in Every Team | Accepted |
| [017](docs/decisions/017-one-officedb-for-all-state.md) | One office.db for All State | Accepted |
| [018](docs/decisions/018-the-event-log-in-officedb.md) | The Event Log in office.db | Accepted |
| [019](docs/decisions/019-a-turn-based-runtime-with-lanes.md) | A Turn-Based Runtime with Lanes | Accepted |
| [020](docs/decisions/020-api-authentication-with-scoped-tokens.md) | API Authentication with Scoped Tokens | Accepted |
| [021](docs/decisions/021-isolated-execution.md) | Isolated Execution | Accepted |
| [022](docs/decisions/022-checks-on-hand-in.md) | Checks on Hand-In | Accepted |
| [023](docs/decisions/023-playbooks.md) | Playbooks | Accepted |
| [024](docs/decisions/024-marking-untrusted-content.md) | Marking Untrusted Content | Accepted |
| [025](docs/decisions/025-lessons-from-reviews.md) | Lessons from Reviews | Accepted |
| [026](docs/decisions/026-what-a-worker-remembers-between-turns.md) | What a Worker Remembers Between Turns | Accepted |
| [027](docs/decisions/027-settings-managed-from-clients.md) | Settings Managed From Clients | Accepted |
| [028](docs/decisions/028-benchmarks-per-position.md) | Benchmarks per Position | Accepted |
| [029](docs/decisions/029-save-points-and-opening-files-on-the-desktop.md) | Save Points, and Opening Files on the Desktop | Accepted |
| [030](docs/decisions/030-checkpoints-you-choose.md) | Checkpoints You Choose | Accepted |
| [031](docs/decisions/031-small-jobs.md) | Small Jobs | Accepted |
| [032](docs/decisions/032-routines.md) | Routines | Accepted |
| [033](docs/decisions/033-connections.md) | Connections | Accepted |
| [034](docs/decisions/034-what-the-office-remembers-of-you.md) | What the Office Remembers of You | Accepted |
| [035](docs/decisions/035-your-own-git.md) | Your Own Git | Accepted |
| [036](docs/decisions/036-where-a-projects-text-may-go.md) | Where a Project's Text May Go | Accepted |
| [037](docs/decisions/037-backup-and-restore.md) | Backup and Restore | Accepted |
| [038](docs/decisions/038-internet-without-your-own-network.md) | Internet Without Your Own Network | Accepted |
| [039](docs/decisions/039-the-web-ui-on-your-phone.md) | The Web UI on Your Phone | Accepted |
| [040](docs/decisions/040-who-follows-whom.md) | Who Follows Whom for a Model | Accepted |
| [041](docs/decisions/041-photos-and-files.md) | Photos and Files With What You Type | Accepted |
| [042](docs/decisions/042-giving-a-sent-file-back.md) | Giving a Sent File Back | Accepted |
| [044](docs/decisions/044-sharing-from-android.md) | Sharing From Android | Accepted |

## Patterns

### The Office Metaphor

We consistently apply the office/workplace metaphor:

| Software Concept | Office Metaphor |
|-----------------|---------------|
| Position template | Job description |
| Worker instance | Employee |
| Team | Project team |
| CEO | Chief Executive Officer |
| Project assignment | Delegating work |
| Worker resting | Employee idle between projects |
| Worker terminated | Employee let go |
| Approval gate | Manager sign-off |
| Worker question | Employee asking for clarification |

This provides:
- Intuitive mental model
- Consistent vocabulary
- Clear expectations

### Event-Driven Architecture

All significant actions emit events:
- Loose coupling between components
- Audit trail for free
- Easy to add new observers (GUI, webhooks, etc.)

### State Machine Pattern

Projects, teams and workers use explicit state machines:
- Clear lifecycle understanding
- Prevent invalid transitions
- Easy to debug ("Alice is `waiting` for a `reply`")

### Repository Pattern

Data access abstracted behind repositories:
- Easy to swap implementations
- Testable with mocks
- Consistent interface

---

## Anti-Patterns Avoided

### ❌ Auto-Scaling Workers

**Avoided:** Automatically spawning workers based on load  
**Why:** Violates user control principle, could exhaust resources

### ❌ Shared Memory Between Workers

**Avoided:** Workers reading each other's history  
**Why:** Breaks isolation, creates coupling, hard to debug

### ❌ Implicit Tool Access

**Avoided:** Workers having access to all tools by default  
**Why:** Principle of least privilege, explicit configuration

### ❌ Mutable Event Log

**Avoided:** Allowing events to be edited or deleted  
**Why:** Destroys audit trail, breaks replay capability

### ❌ Magic Auto-Recovery

**Avoided:** Automatically resuming projects after crash  
**Why:** User should review state before continuing, safety first

---

## Future Considerations

These decisions may be revisited in the future:

| Decision | Future Trigger |
|----------|--------------|
| Single CEO | Multi-user requires multiple CEOs or hierarchy |
| TypeScript | If Python ecosystem becomes unavoidable |
| Single office.db | If one file becomes a write bottleneck |
| CLI-first | When GUI becomes primary interface |
| Local-first | When cloud collaboration is needed |

---

## References

- [Mastra Documentation](https://mastra.ai/docs)
- [Turso Documentation](https://docs.turso.tech)
- [Commander.js](https://github.com/tj/commander.js)
- [Zod Documentation](https://zod.dev)
