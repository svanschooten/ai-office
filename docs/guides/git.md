# Your own git

When a project's folder is in a git repository of yours, the office can commit the work there. It does nothing by itself: you see the files, the branch and the message first.

```bash
ai-office git commit --dry-run
```

```bash
ai-office git commit
```

The commit goes on a branch of its own, `ai-office/<name of the project>`, that starts at the commit you are on. `--branch` names another. Your own branch, your files and what you had staged stay as they are, so you can look at the commit, merge it, or delete the branch. The next commit of the project goes on top of it.

- In it are the files that the project changed since you approved its plan. `--file` picks some of them. What [save points](save-points.md) leave out stays out, such as `.env` files.
- A file that you had changed but not committed when the project began has work of your own too. It is marked, so that you can leave it out.
- `--message` gives your own text; without it you get the project's name, the tasks that were done, and the sign-off below.
- A branch that the office didn't make, or that you are on, is refused. So is one where you changed the same files since the office's last commit.
- **No hooks run,** also none that check your code: the project's workers can write them. Files with a filter, such as those of Git LFS, are refused, and commits aren't signed.

To push the branch, after you saw the commit and the address:

```bash
ai-office git push
```

The branch starts at the commit you are on. So commits of your own that you didn't push yet go along, and it names them first. It uses your own login, as git keeps it. A remote with more than one address is refused. It never pushes with force, and a push that would need you to type a password fails. What is pushed can't be taken back. `ai-office git list` shows the commits, and where they went.

In the web UI this is under **Files → Your own git** on a project's page, and in the building in the *Finished work* of its floor: tick the files, change the message, commit, and push.

## The sign-off

Below the message, the office says how the work was made:

```text
Assisted-by: AI.Office 0.7.0 (claude-haiku-5-5)
Office-Project: Order form
Office-Tasks: T1, T2
Office-Workers: Jordan (coder), Sam (tester)
```

`ai-office git sign-off off` leaves it out for a project, and the setting `git.sign_off` for all. In the web UI and the building, that is a tick below the message, and **Settings → Office**. `git.sign_off_template` has the lines. It can name `project.id`, `project.name`, `routine.name`, `tasks`, `workers`, `models`, `checks`, `approved.by`, `office.version`, `date`, `tokens` and `cost`, each between `{{` and `}}`. `Signed-off-by` isn't in it, as that is often a legal statement by a person; `git.signed_off_by` adds it in your name.
