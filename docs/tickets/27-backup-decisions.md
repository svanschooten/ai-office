# Backup: decide what is in it

Phase 27. [Roadmap](../roadmap.md)

An ADR first: what is in a backup, what isn't, and what a restore does with projects
that were at work.

## Design

- **The office makes one while it runs,** with SQLite's own way to copy a database in use:
  the database, the configuration, positions, templates and playbooks, and your own benchmark
  results. Each copy is checked right after it is made.
- **When:** once a day and before a new version changes the database, with a number of
  copies to keep. All of it is a setting, on by default.
- **Keys and tokens** are left out unless you ask for them, as a backup may go to another
  disk or a cloud drive. A restore says which ones to enter again.
- **Project folders are yours,** and not in it: the backup lists where they are. Save points
  are not a backup, as they are on the same disk.
- **A restore** checks the copy, and that this version can open it. It sets aside what is there now, and pauses the projects that
  were at work, since their folders may be newer than the database. If the office doesn't
  start after it, what was set aside comes back.
