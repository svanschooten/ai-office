# Say why a project is paused, with a way there

Phase 29. [Roadmap](../../roadmap.md)

Seen by the owner on their phone: the inbox says that a project is paused and which command
resumes it, also when its budget ran out and resuming alone doesn't help.

- **Why, and what helps:** its budget, a stop of the office, a restore, or its owner, from what
  `ai-office office doctor` already knows.
- **In the web UI and the building,** no command but a link to the project, with buttons for what
  helps there: raise the budget, resume, or call it off. The CLI keeps the command.

## What was decided

- The inbox item has the action `go_on_project`. The web UI then shows its own words and one link to
  the project, where the budget, resume and cancel are. Without it, the office's text with commands stays.
- A project whose folder reaches the office's own can only be moved with the CLI, so the web UI names
  that command there.

