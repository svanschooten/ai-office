# ADR-035: Your Own Git

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-12-30

## Context

A project's work lands in its folder, and often that folder is in your own git
repository. Save points (ADR-029) leave that repository alone. Phase 26 of
[the roadmap](../archive/phases-20-to-26.md) puts the work on a branch there and pushes it, when
you agree.

This is git in *your* repository, with your name and your login. A repository can name
programs for git to run: in its hooks, its settings and its attributes. Some of those files
are the project's own, such as `.husky/` and `.gitattributes`, and workers write the
project's files.

## Decision

**The office does it, after you agreed**

- No worker has a tool for it, and no model writes a file out again or gets your login.
- You first see the branch, the files and the whole message. What you agreed to is what is
  done: when the files or the branch changed since, it is refused and shown again.
- A push is a second question, which names the address and the commit. It also names your own
  commits that go along: the branch starts at yours, and the remote may not have those yet.
- A remote with more than one address is refused: git would push to all of them.
- Looking needs the scope `read`, and committing and pushing need `approve`.

**What goes in the commit**

- The files that changed since the project's first save point, as they are now. You can
  pick some of them. So your own changes to other files, from before, stay out.
- What save points leave out stays out: ignored files, `.env` files, files above 10 MB, and
  what only you or the office writes in `.ai-office`.
- A file that wasn't as in your last commit when the project began holds your own work too.
  It is named, for you to decide.
- The contents are of one moment, taken as for a save point, so nothing changes halfway.

**Where it goes**

- To a branch that nobody has checked out, `ai-office/<name of the project>` unless you
  choose another. It starts at the commit you are on. The next commit of the project goes on
  top of it.
- Your own branch, your files and what you had staged stay as they are: the office works
  with an index and a folder of its own, and sets the branch only if it is still where it was.
- A branch the office didn't make is refused, and so is one on which you changed the same
  files since.
- The project's folder can be a folder in the repository. One without a repository, or
  without a name and address in your git settings, is told so.

**Which git, with whose settings**

- Your git and your settings, for your name, your line ends, your login and the address of
  the remote. The daemon's other variables, which hold keys, aren't given to it.
- No hook runs, neither on the commit nor on the push: workers can write them. That also
  means that a check you have in a hook doesn't run, and the office says so.
- No filter program runs. A file with a filter, such as one of Git LFS, is refused by name.
- The project's folder can't pass for a repository itself: workers can write the files that
  git goes by when there is no `.git`. Where they are, the office does nothing.
- When the settings of the repository itself name a program for the push, or another address,
  the office doesn't push. Settings of your own may. Workers can't write in `.git`, but on a
  disk that ignores capitals that isn't certain.
- Commits aren't signed: a question for a passphrase could not be answered. For the same
  reason a push that needs a password that isn't kept fails, and says so.
- Never with force, no tags, and only that one branch.

**What it says**

- The name of the project, the tasks that were done, and a sign-off. No model writes it. You
  can change all of it before you agree.
- The sign-off is a template with variables, `git.sign_off_template`. It is on by default,
  off for the office with `git.sign_off`, or for one project. Off leaves out all of it. A
  line whose variables are all empty is left out too.
- Its lines are git trailers, and it isn't `Signed-off-by`, which in many projects is a legal
  statement by a person. `git.signed_off_by` adds that one in your name, and is off at first.
- You are the author. No model or office is named as one.
- A pushed commit can't be taken back. So the names of your computer and folders are no
  variables, the cost isn't in the default, and what you typed isn't added by itself, but for
  the name you gave the project.

## Consequences

- A check in a hook doesn't stop a bad commit. The checks of the project itself did run.
- A repository with Git LFS or its own login program needs you for those files, or the push.
- The office keeps which commits it made, so that it knows its own branches.

## Alternatives considered

- **`git add` and `git commit` in your folder.** It would touch what you had staged, run the
  hooks, and need your branch.
- **A worktree of your repository.** Shows up in your list of worktrees, and stays there when
  the office is stopped halfway.
- **A message by a model.** Costs money, and can say what isn't so in a place where it stays.
- **Let a worker do it.** It would need your login in the sandbox.
