# ADR-037: Backup and Restore

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-12-30

## Context

All of an office is in one folder, `~/.ai-office`. Copying it by hand works only while the
office is stopped, takes the keys along, and is easily forgotten. A new version changes the
database, and an older one can't open it after that. Phase 27 of
[docs/roadmap.md](../roadmap.md) asks that a broken disk or a bad upgrade costs a day at most.

Measured on an office of 13 projects: the database was 570 MB, of which 535 MB was the search
index over the documents of projects. Without it, a compressed copy was 14 MB. SQLite's
`VACUUM INTO` took 32 seconds for the whole, and left that index damaged in the copy. No
project was large enough for the index to be used, so the office no longer has one.

## Decision

**Backups are off until you turn them on**

- Turning them on takes a folder to put them in, and how long to keep them. The folder can be
  on another disk or a cloud drive. It can't be in or around the office's folder or a project's.
  Before you confirm it, the office says that the text of every project goes there, and names
  those whose text may only go to local or private models (ADR-036).
- What to keep is one of three:
  - *spread* (suggested): one for each day of the last week, one for each month of the last
    year, and one for each year before that;
  - *last*: the last so many;
  - *custom*: your own numbers of days, weeks, months and years.
- One is made each day. A day on which the office didn't run is made up for at the next
  start. When one can't be made, such as with the disk gone, your inbox says so once.
- Only a new backup that was checked removes an old one, and only files that the office made
  there itself are ever removed.

**What is in one**

- One compressed file, made while the office runs, and checked right after: the database, the
  settings, backends, positions, playbooks, message templates and your benchmark results. It
  is a list of what goes in, so a file that somebody left in the folder doesn't.
- **Never a key.** Not `secrets.yaml`, the CLI's token, a TLS key or the tokens and sign-ins
  of the office. A key typed into `backends.yaml` is taken out, as are the values of
  `execution.env`, the comments in both settings files, and what follows the `?` in an
  address. The backup has the names of the keys that are missing, and the guide says to keep
  the keys themselves in a password manager, such as KeePass.
- Not the log files, downloaded models or save points, and not the project folders, which are
  yours. It lists where those are.

**Before an upgrade**

- When a new version is about to change the database, the office first copies the whole
  database file in its own folder, also with backups off. Nothing else has it open then, so a
  plain copy is exact, and the older version can use it as it is.
- It is named after the version of the database it came from. A start that failed halfway and
  is tried again keeps the copy that is there. The next upgrade replaces it.
- What is still in the log beside the database, as after a crash, is put in it first. The
  copy has another name until it is whole and checked, so one that was cut off never counts.
- If the copy can't be made, the office doesn't start and nothing is changed. It says why, how
  much space it needs, and that the version you had still works.

**A restore**

- It checks the backup, and that this version can open it, before it touches anything. The
  office has to be stopped.
- What is there now is set aside, not deleted. Keys that are still there stay. If the office
  doesn't start after it, what was set aside comes back.
- The backup is not trusted, as others may reach the folder it was in. Only files on the
  office's own list are taken out, to the places the office knows, never to a path that the
  backup names. Of its database only the rows are used, in a new one that the office makes
  itself. The list of variables that may be used as keys stays yours.
- A key that is still there goes only to the server it was given for. When the backup has
  another address for a backend or a connection, its key or Google sign-in is not used until
  you give it again.
- **Before the yes it names what comes along:** settings that open, send or spend more
  than those of now, such as another service for web searches; positions that may do more, with
  a count of those with other instructions; connections with more tools; model
  backends that are new or at another address, models marked private that aren't now, and the
  folders of projects. On a new computer there is nothing to compare with, so it names them all.
- Folders of projects are checked as for a new project. In one that fails, a project that was
  at work or proposed is paused, and the office says why. Allowed are the workspace roots of
  the backup: when those are wider than now, that is one of the settings it names.
- The folder for backups of now stays, with how many are kept. If there is none, that of the
  backup is used, with the warning and checks of `ai-office backup folder`, under the same yes.
  One that fails the checks is left out.
- The folder of the log, the file of names and the path of the socket stay those of now too. On a
  new computer the folder of the log comes from the backup, if a client could choose it.
- What is restored is what was shown: when the file changed after that, nothing is.
- Unpacking stops before the disk is full.
- **Nothing goes on by itself.** Every project that isn't at rest and all routines are paused:
  folders may be newer than the database, and a routine would make up for what it missed.
  Calls of connections that waited are closed, as they may have been sent since.
- **What you withdrew stays withdrawn where that matters.** Every token and sign-in of the
  office ends, and you get a new token for the CLI. The yes for your own network (ADR-038) is
  asked again: of what the office notes about itself, only what is on a list comes along. Every tool of a connection that was
  allowed asks first again. An office that other devices could reach listens on its own
  computer only, until you make a token and open it again.
- Documents of projects are read again, as their folders may be newer than the backup.
- A restore can be undone, also one that was cut off halfway: the office doesn't start until
  then.
- At the end it says what to look at: keys to enter, Google sign-ins to do again, project
  folders that aren't there, the routines it paused, and that text rules, the connections of
  projects and facts about you are those of the day of the backup, also what you changed or
  erased since.

## Consequences

- An office with backups off that loses its disk is lost, except for what is in the project
  folders. The doctor says that backups are off, without a warning.
- A backup holds your conversations and the text of projects, so it is readable by you alone.
  It isn't encrypted: use an encrypted disk or drive when it leaves the house.
- Save points are no backup: they are on the same disk, and of project folders only.
