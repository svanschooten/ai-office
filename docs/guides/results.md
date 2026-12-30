# Results of a project

## Accept a result, or ask for a change

A project is complete when its project manager says so and the required checks pass. Look at the result, then accept it, or have something changed:

```bash
ai-office project accept
```

```bash
ai-office project change "Make the header blue, and add a contact page" --cost 1
```

In the web UI the project's *Overview* has both. In the building they are at the *Delivery table* in the lobby, and at the *Finished work* of the project's floor.

You don't have to do either: a completed project stays complete, and can be archived. Accepting notes that you are content, and when.

Asking for a change makes the project go on at once, without a new plan to approve:

- It first shows what the project spent, and what the change may use. `--cost` and `--tokens` are on top of what was spent so far. Without them the change may use what is left of the budget, or has no limit when the project has none.
- Your words become a task on the board, and the project manager gets them. The project isn't complete again before that task is closed. To call the change off, run `ai-office task cancel <id>`, and have the manager complete the project; a [small job](small-jobs.md) is completed by it.
- The team comes back with what it remembers. Until then its workers stay with the project, and use no model. If the project manager has left, the project pauses, and your inbox has the new one to approve.
- For a large change with a plan of its own, create a new project in the same folder once this one is archived.

## A project's files

See what the team made, also when the office is on another machine:

```bash
ai-office file list
```

```bash
ai-office file show src/app.js
```

```bash
ai-office file download report.pdf
```

`list src` shows a folder, `--at S2` the files as they were at a [save point](save-points.md), and `--output` says where a download goes. The files are the same as those of a save point: what a `.gitignore` leaves out, `.env` files and files above 10 MB are not among them. A file above 200 kB, or one that isn't text, can be downloaded but not shown. Workers wrote them, so look at a script or program before you run it.

### Open them on this computer

At the computer the office runs on, you can also open them in your own programs:

```bash
ai-office file reveal src/app.js
```

```bash
ai-office file open src/app.js
```

`reveal` shows the file in the file browser, or the project's folder without a path. `open` opens it in an editor, and `ai-office save-point diff --open` does that with the changes. The office looks for the editors it knows, such as Visual Studio Code, Cursor, Zed, Sublime Text and Notepad++. `ai-office file editors` lists those it found, and `--use <id>` chooses one, as does `desktop.editor` in the settings.

- It works on Windows, macOS and a Linux desktop. From WSL it opens the programs of Windows. Visual Studio Code then asks once whether it may open files from `wsl.localhost`, which is where Windows sees them.
- It takes an `admin` token. The commands are refused over SSH, for an office on another computer (also through a tunnel) and in Docker. Use `file download` there.
- An editor gets one file. It gets no folder, nor a file such as `.code-workspace`: these can hold tasks and settings that an editor runs, and a worker may have written them. For the same reason no file is opened with its default program.
- `reveal` can't show a path with a comma in it on Windows, as Explorer would split it.

In the web UI and the building the same is there as buttons beside the files and the changes, for a browser that is at the office's computer:

- One that `ai-office open` opened by itself is. One that signed in with a printed link or a token isn't, as that can be anywhere.
- Is it, all the same? Then say so with **Open files on this computer**, below the list of files or in **Settings → Access**. It is only offered at a `localhost` address. That can be a tunnel from another computer too: leave it off there, or the files open on a screen you don't see.
- **Settings → Access** shows which browsers may, and stops it for the one you use. Signing a browser out ends it as well.

In the web UI the files are in the *Files* tab of a project, and in the building in the *Finished work* of its floor: what changed between two save points or since one, line by line for a small change, and all files, with downloads.

## Compare completed projects

```bash
ai-office project results
```

It lists completed projects, newest first, also those you archived after that. **Total time** runs from creation to the last completion. **At work** is the time in which at least one agent had a turn, so waiting for you doesn't count. Cost is an estimate, and says so when a model has no price. Add `--all` for small jobs and the runs of routines.
