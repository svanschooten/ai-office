# Make, list and check a backup

Phase 27. [Roadmap](../../roadmap.md)

In the CLI, while the office runs. What is in one is in [ADR-037](../../decisions/037-backup-and-restore.md).

- `backup make`, `backup list` and `backup check <backup>`. The first asks for a folder when
  none is set.
- Test that no key gets in: put one in each place that can hold one, and search the backup.
