# Small faults

Phase 30. [Roadmap](../roadmap.md)

Known, small, and each fixed with a test, in one or two pull requests. The first is from the
[review of 0.8.0](../archive/review-of-0.8.0.md), the others were left over from reviews in December.

- **The web server stops when it can't read one of its files,** such as during an update. It
  should answer with an error and go on.
- `ai-office connection show ""` ends in an error of the program itself.
- A project can go on while its folder is missing, without a warning.
- The plan of a restore doesn't name playbooks, message templates, the office's memory, or the
  positions of workers already hired, when their versions differ.
- An entry in `.ai-office/hidden.json` can only be taken off by hand: a command and a button.

## Decided

- Work in a project whose folder is missing is refused, as a change to a completed one already was:
  approving its team, plan or a new hire, resuming, analysing it again and going on with a job.
- An empty id or name is refused for every command, in the CLI.
- The restore plan names at most five of each kind and counts the rest. A new office has nothing to
  compare with, and a database of now that can't be read leaves out workers and facts.
- A hidden file is taken off with `ai-office project unhide`, and listed with `project hidden`.
  Both need a token with `admin`. A link that still leads to the file hides it again.

