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
`VACUUM INTO` took 32 seconds for the whole, and left that index damaged in the copy.

## Decision

**Backups are off until you turn them on**

- Turning them on takes a folder to put them in, and how long to keep them. The folder can be
  on another disk or a cloud drive. It can't be inside the office's folder or a project's.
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
- **Never a key.** Not `secrets.yaml`, the CLI's token or a TLS key, and a key typed into
  `backends.yaml` is taken out. The backup has the names of the keys that are missing, and
  the guide says to keep the keys themselves in a password manager, such as KeePass.
- Not the search index, which is built again; not the log files, downloaded models or save
  points; and not the project folders, which are yours. It lists where those are.

**Before an upgrade**

- When a new version is about to change the database, the office first makes one copy in its
  own folder, also with backups off. The next upgrade replaces it. If that copy fails, such as
  on a full disk, the office doesn't start and nothing is changed.

**A restore**

- It checks the backup, and that this version can open it, before it touches anything. The
  office has to be stopped.
- What is there now is set aside, not deleted. Keys that are still there stay. If the office
  doesn't start after it, what was set aside comes back.
- Projects that were at work are paused, as their folders may be newer than the database.
  Calls of connections that waited are closed, as they may have been sent since.
- Every token and sign-in of the office ends, as one that you withdrew after the backup would
  work again. You get a new token for the CLI.
- At the end it says which keys to enter, which Google sign-ins to do again, and which project
  folders aren't there.

## Consequences

- An office with backups off that loses its disk is lost, except for what is in the project
  folders. The doctor says that backups are off, without a warning.
- A backup holds your conversations and the text of projects, so it is readable by you alone.
  It isn't encrypted: use an encrypted disk or drive when it leaves the house.
- After a restore, searching documents works again once the index is built, which took under a
  minute for the office above.
- Save points are no backup: they are on the same disk, and of project folders only.
