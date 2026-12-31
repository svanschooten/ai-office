# Restore a backup

Phase 27. [Roadmap](../../roadmap.md)

As in [ADR-037](../../decisions/037-backup-and-restore.md). Tested into an empty office and over an existing one, with a backup of an older
version, one that is damaged, and an office that doesn't start after it.

Also tested: a routine that missed its time, a token withdrawn after the backup, a backend
whose address was changed in the backup, and a file in it with a path out of the folder.
