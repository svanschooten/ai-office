# ADR-023: Playbooks

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-12-08

## Context

A position's whole know-how sits in its system prompt, which every turn pays
for. The shipped setup runs on a 4B model with a 16k context, where every
line counts. Most of that know-how (how to write tests, how to review a
submission) matters only for some tasks.

## Decision

- A playbook is a Markdown file with frontmatter: `id`, `title`, and `when`
  (one line on when to use it). At most 8 KB.
- Playbooks load in three layers like positions: shipped, `~/.ai-office/playbooks/`,
  and `<project>/.ai-office/playbooks/`. The project folder is a forbidden
  path for workers.
- A position lists its playbooks (`playbooks: [tdd, review-submission]`). Its
  prompt carries only the index, one `when` line each; `read_playbook(id)`
  returns the text. A worker can read only the playbooks its position lists.
- A worker keeps the playbook versions it was hired with, like its template,
  until `worker reload`.
- A few ship with the office: `review-submission` for project managers, and
  `write-tests`, `small-commits` and `cite-sources` for workers.

## Consequences

- Smaller prompts, and know-how reused across positions.
- A model has to choose to read a playbook. Small models may not, so the
  index line must say plainly when to.
- One more kind of template to validate, reload and version.


## As built (2026-12-18)

- Positions and playbooks share one loader, `LayeredRegistry`: the same
  three layers, watching, symlink and hard-link refusals and invalid-file
  notices. A playbook's version is a hash of its content, like a
  template's.
- `read_playbook` is in the tool catalogue as `office`: a project's
  playbooks are written by the user, like its position templates. A worker
  gets it when its position lists playbooks, without naming it in
  `tools.allowed`.
- A worker's config keeps `playbook_versions`, by id, and the office keeps
  each version's content (`playbook_versions` table). Hiring refuses a
  position that names a playbook the office doesn't have, as it refuses an
  unknown tool. A worker that comes back after a playbook was removed goes
  on without it, and one hired before playbooks gets the current versions.
- `worker reload` pins the playbooks again too, so it moves a worker when a
  playbook changed and its template did not.
- The index is one line to say when to read, and one per playbook,
  `- <id>: <when>`, after the shared instructions, so it stays at the front
  of the prompt where a backend can cache it.
- `ai-office playbook list`, `show` and `validate` read `GET /playbooks`,
  which also names the positions whose playbooks don't exist; `office doctor`
  warns of them.
- Measured on 2026-12-21: with one or two playbooks, the index and the tool
  add more to a prompt than moving the guidance out saved, and `qwen3.5-4b`
  seldom reads one. No project manager read `review-submission`. See
  `tests/eval/baselines/README.md`.
- So `review-submission` is gone (2026-12-22), and its guidance is in the
  `task_submission` message, which the manager gets with each hand-in. What a
  worker needs at one moment the office knows of belongs in the message of
  that moment; a playbook is for what only the worker can tell it needs.
