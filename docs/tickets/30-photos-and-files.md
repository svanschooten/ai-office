# Photos and files with what you type

Phase 30. [Roadmap](../roadmap.md)

Give the office a photo or a file with a new project, a small job, an answer or a change you
ask for: in the CLI, in the web UI, and later from Android's share menu.

The owner decided on 2026-12-31, with [the design](../../design/PHOTOS.md). What was asked of it:

- **Does it work?** Small trials of what the [research](../archive/tickets/29-phone-research.md#design) only read
  about: a photo from the phone to a worker and to the CEO, with a cloud model and with a model
  on the PC; how large it may be; what it costs; and Android's share menu.
- **The design:** the outcome of those trials, with pictures of the pages on a phone. Where files
  are kept, who sees them, when they are deleted, and what a model that can't see images gets.
- **Backups:** files in a project's folder are in no
  [backup](../archive/tickets/27-backup-decisions.md), so photos and files kept there aren't either. The design says so,
  or finds another place.
- **Questions to bring with it:** whether files stay in the project's folder, outside save points
  and commits; when they are deleted; whether photos are always made smaller and lose where they
  were taken; what happens when the CEO can't see images; and whether Claude Code asks before it
  reads a project for local or private models only.
- **The parts to build:** [the office and the CLI](30-photos-cli.md), [the web UI and the
  building](30-photos-web.md), and [Android's share menu](30-photos-share.md).
