# The review of 2026-12-30

What phases 27 to 31 come from. The design of each part is in its [ticket](../roadmap.md).

## Towards 1.0.0: review and design

The project was reviewed from the outside on 2026-12-30, from its documents and published
results; the reviewer didn't run it. The advice was to keep the architecture, and to work
on safety, recovery and measuring before more features. Each point was then compared with
the code, and the reviewer refined the advice with what we found.

### What was there already

- The doctor checks the backends, the sandbox, disk space, permissions and the database's
  migrations.
- Tests for `..`, symlinks, hard links and drives that ignore case. A file is checked again
  once it is open, in case it was swapped in between.
- Sessions with the time they were last used, a hash-chained event log, and no network in
  the sandbox unless you open it.
- As many rounds of a benchmark as you like, with time, cost, tokens and tasks sent back in
  each result.
- Most of the rules for connections, in [ADR-033](../decisions/033-connections.md).

### What was missing

| | Today | Phase |
|---|---|---|
| Backup | Copy the folder while the office is stopped, says the guide for upgrading. No restore was ever tested | 27 |
| Network for agents' code | `none`, or `egress`, which also opens your home network | 28 |
| A worker that attacks | Tests per part, none against a whole office | 28 |
| Load on the PC | A limit per container, none on how many run at once | 29 |
| Health | A command only; it doesn't check whether the database is damaged, how old a backup is, or what can be resumed | 29 |
| Whether the work is good | Checks find what is missing or wrong, nothing more | 30 |

### What we do otherwise

- **No model judges the quality of work.** You compare two results yourself.
- **Advice on models is advice.** The office never changes a model by itself.
- **No phase to split large files.** That goes along with other work.
- **The building on a tablet** is [optional](../roadmap.md#optional-for-later).
- No Kubernetes, separate services or other database: the review advises against them too.
