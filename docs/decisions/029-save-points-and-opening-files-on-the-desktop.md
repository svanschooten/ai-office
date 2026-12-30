# ADR-029: Save Points, and Opening Files on the Desktop

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-12-30

## Context

What a team makes lands in the project's folder, and the office can't show what
changed, nor take it back. A folder needn't be a git repository, and where it is
one, the user's branch, index and stashes are not the office's to touch. The
full plan is in [the archive](../archive/phases-20-to-26.md), phase 21.

Two parts of it run programs of the user's computer, outside the sandbox, on
files that workers wrote: git, and the editor and file browser. A repository can
name programs for git to run, in its hooks, filters, diff drivers and
`core.fsmonitor`, and opening a script can start it.

## Decision

**What a save point is**

- The project's files, in a bare git repository per project in the office's data
  folder, together with the task board as it was, in the database. It goes when
  the project is deleted.
- One is made when the plan is approved, each time the project manager accepts a
  task, when the project is completed, and before going back. Reaching
  a checkpoint (ADR-030) makes one too. Without a change
  since the last one, the files take no extra room.
- The first is always kept, and the newest 100.
- Other workers can be writing while one is made. It is what was on the disk, not
  a tested state.
- A save point that fails holds up no work. The list says why it is missing.

**What is saved**

- Every file, except what a `.gitignore` leaves out, `node_modules`, files above
  10 MB, and what isn't a file or a link. A link is saved as a link, not as what
  it leads to.
- A git repository inside the project is left out when it was there at the first
  save point: it has a history of its own. Of one that came later the files are
  saved, without its `.git`: tools that set up an app often make one, and git by
  itself would save only a reference, and none of the work.
- A file that was saved before stays in it when a later `.gitignore` names it, so
  a worker can't take it out of the comparison that way.
- The office compares every `.gitignore` with how it was at the first save point, and
  names those that changed and the files that hides. The text of one that ignores itself,
  as tools write in a folder of their own, is kept next to the save point and not in it:
  going back would remove it, and make all in that folder part of the project.
  Of a very large one only a hash is kept, so a change to it shows all the same.
- `.env` and `.env.*` are never saved, also without a `.gitignore`: a copy of a
  key in a second place, shown in a comparison, is worse than a key that has to
  be typed again.
- Nor is what only you or the office writes in `.ai-office`: positions,
  playbooks, checks, `project.md` and the workers' notes. Going back takes back
  work, not your rules or what was learnt.
- A project of more than 100,000 files or 1 GB gets no save points.
- Large files, `.env` files and repositories that were left out are listed with the
  save point.
- Of a file's permissions, git keeps only whether it can be run, and it keeps no
  empty folders. So the office keeps the permissions with the save point.

**How git runs**

- With its own `--git-dir`, and the project only as the work tree. The project's
  own `.git` is never read or written.
- With an environment made for it: no system or user configuration, no
  attributes from there, no variables of the daemon, and so no keys.
- Hooks and `core.fsmonitor` are off. The office's repository has attributes that
  overrule those of the project: no filters, no line-end or encoding changes, no
  diff drivers. So files come back byte for byte, and nothing in the project says
  what git runs.
- By `git` from the `PATH`, with a time limit. Without git there are no save
  points, and the office says so.

**Going back**

- Only while the project is paused and no worker is finishing a turn. A project
  that has ended can be looked at, not taken back, until it can be taken up again
  with *Ask for a change*.
- The office first shows the files that will change and the tasks that will be
  open again. What was agreed to is what is done: when the files have changed
  since, it is refused and shown again.
- It makes a save point first, so going back can itself be undone. If that fails,
  nothing is changed.
- It changes only files that are in one of the two save points. A file that isn't
  saved, such as an ignored one, and is in the way of one that comes back makes
  the office refuse, by name. It never writes through a link.
- A file that isn't in the save point because it was left out of it stays: one
  that its `.gitignore` left out, that was too large, or in a repository of its
  own. It was there, so taking it away would be no going back. The office names
  these files first.
- A folder that the office can't write in makes it refuse, before it changes
  anything. When going back fails halfway all the same, it names the save point
  it made first.
- Git writes a file that comes back for its owner only, and the office then
  gives it the permissions it had, so that a private one is at no time open to
  others. Empty folders don't come back.
- The files come first, then the board. If the daemon stops in between, the
  next start finishes it.

**The board**

- A task that was done at the save point is done. One that was cancelled, then or
  since, is cancelled, as that is a decision and not work.
- One that was handed out, in progress or blocked counts as not started, so its
  owner is told of it again. The message it waited on has been dealt with since:
  as blocked, it would wait for an answer that was given long ago.
- One that was in review is in review, and the project manager is asked again to
  decide on it.
- Tasks made since stay, as not started.
- Titles, descriptions and owners stay as they are now: the plan may have been
  improved, and an owner may have left.
- The project manager hears which tasks are open again and why. The tasks say so
  too, as their owners remember work that is gone.

**Who may do what**

- Listing and comparing need `read`, going back needs `approve`, as with the
  other decisions about a project. A comparison is the text of workers: the
  clients show it as text, without its control characters.

**Reading and downloading files**

- What a client can list, read or download is what a save point has, or would have
  now. It is read from the office's repository and not from the project's folder, so
  a `.env` file, a link and a path that leads outside are never followed or given.
- A download is data in JSON, not a page or file at an address of the office: what a
  worker wrote never runs as if it were the office's own.

**Opening on the desktop**

- Off, unless the office knows that the browser is on its own computer. An
  address doesn't prove that, as an SSH tunnel is `localhost` too. `ai-office
  open` proves it with a random value that the office writes in its data folder,
  and that works once. You can also say so yourself, in that browser. It is
  kept with the browser's session and ends with it. A link that is printed proves
  nothing, as it can be opened anywhere. The CLI proves it the same way for each
  file it opens, and refuses in an SSH session.
- Only for the `admin` scope, and refused by the API, not only hidden. Always off
  in Docker, over SSH and without a desktop.
- Two things can be started: the file browser, showing a file in its folder, and
  an editor picked from those the office knows and found. Never a command
  someone typed, and never the default program for a file, which would run a
  script.
- An editor gets the file, not its folder: a folder can hold tasks and settings
  that an editor runs. For the same reason it gets no file that lists folders to
  load, such as a `.code-workspace`.
- A folder inside the project is shown in the folder it is in and not opened: on
  macOS a folder can be a program.
- What is started gets only the variables a desktop program needs: those of the
  office hold API keys.
- The path is resolved first. One that is gone, or that leads outside the
  project, opens nothing.

## Consequences

- Going back works the same with and without git in the project, and never shows
  in the user's own history. Who wants it there commits it.
- The files are kept twice, and a file that was deleted from a project stays in
  its save points until those go. That holds for a secret in a file with another
  name than `.env`, too.
- Going back doesn't undo what happened outside the files: installed packages, a
  database, a message that was sent.
- The Docker image needs git.
- A save point per accepted task takes a moment of each: git compares the times
  and sizes of files, and reads only those that changed.

## Alternatives considered

- **Commits or a branch in the user's repository.** Simple to look at with the
  user's own tools, but it changes their history or index, runs their hooks, and
  gives nothing to a folder without git.
- **Copies of the folder.** No git needed, but every save point takes the room of
  the whole project, and a comparison has to be made by hand.
- **`git stash` or a worktree.** Both live in the user's repository.
- **Undoing the changes that `write_file` recorded.** Misses what commands
  changed, which is much of what a developer does.
