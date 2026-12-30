# Save points

The office saves a project's files when you approve its plan, each time the project manager accepts a task, and when the project is completed. So you can see what changed, and go back:

```bash
ai-office save-point list
```

```bash
ai-office save-point diff
```

Without more, `diff` compares the files as they are now with the first save point. `diff S2 S3` compares two, `--patch` shows the changes themselves, and `--file <path>` only those of one file. `--output changes.patch` saves the changes on your computer, to use with `git apply`.

To go back, pause the project first, and look at what it would do:

```bash
ai-office save-point restore S3 --dry-run
```

```bash
ai-office save-point restore S3
```

- It takes back **every** change since then, your own included. It makes a save point first, and says which, so you can undo it.
- Files that a save point left out stay as they are, also when they would be saved now: ignored then and no longer, too large then, or in a git repository of their own. It names them first.
- Files get the permissions they had. Empty folders don't come back.
- The tasks go along: one that was finished after the save point, or that someone was working on, is open again. The project manager and the owners of those tasks hear of it when you resume the project.
- A completed project can be compared, not taken back. If you want that, [ask for a change](results.md#accept-a-result-or-ask-for-a-change) first, then pause it.
- What happened outside the files, such as a changed database, stays as it is.

They are made with git, in `save-points` in the office's home folder. A project needs no git for it, and one that has it keeps its own history, branches and settings as they are. Not in a save point are:

- what a `.gitignore` leaves out, and `node_modules`;
- `.env` and `.env.*`, as they can hold keys;
- files above 10 MB, and git repositories that were inside the project at the first save point; `save-point list` names them. Of a repository that came later the files are saved, without its `.git`;
- what only you or the office writes in `.ai-office`: positions, playbooks, checks, `project.md` and the workers' notes.

A worker can change a `.gitignore`, and so hide files from you. The office compares each `.gitignore` with how it was at the first save point. `save-point list` and `save-point diff` name those that changed, and the files that are hidden since. To be told when it happens, switch that on:

```bash
ai-office notifications on gitignore
```

A project of more than 100,000 files or 1 GB gets none; a `.gitignore` can bring it below that. The office keeps the first save point and the newest 100, and deletes them with the project. Until then they hold every version of a file, also one that was deleted from the project: if a key ended up in a file, replace the key.
