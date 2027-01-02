# ADR-042: Giving a Sent File Back

[All decisions](../../DESIGN.md)

**Status:** Accepted
**Date:** 2027-01-02
**Depends on:** ADR-024, ADR-041

## Context

The web UI and the building show the photos and files that were sent to a project. So the API has
to give their bytes back, and what is in a file may come from anybody.

## Decision

- **The same right as reading the project** (`read`), also for a token limited to some projects.
- **Only what the office checked:** a file it keeps for that project, read from
  `.ai-office/attachments/` through no link, still of the same size and kind. The type is the one
  from its first bytes, never from its name.
- **Never run:** `nosniff`, `Content-Disposition: attachment`, a `Content-Security-Policy` of its
  own (`default-src 'none'; sandbox`), text as plain text, and `Cache-Control: private, no-store`.
- **The page fetches it with its header**, like every request, and does not link to it. A link or
  picture on another site can't read it: the session cookie alone is refused.
- **The page's own policy stays as it is.** A picture is drawn on a canvas and shown as a `data:`
  URL, which `img-src` allows; `blob:` pictures stay refused. A text is shown as text.

## Consequences

- There is no address to a file that a browser opens by itself.
- A file that was changed in the folder by hand may no longer be given; it is still on disk.
- The picture in a list is the smaller copy where the office keeps one (`?small=true`).
