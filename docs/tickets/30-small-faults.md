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
