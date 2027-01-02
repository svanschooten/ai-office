# ADR-041: Photos and Files With What You Type

[All decisions](../../DESIGN.md)

**Status:** Accepted
**Date:** 2027-01-02
**Depends on:** ADR-021, ADR-024, ADR-036

## Context

The user wants to send a photo or a file with a project, a job, an answer, a message or a
change ([the design](../../design/PHOTOS.md), which the owner decided). A photo holds where it
was taken, a file can hold orders for a model, and a name can be a path.

## Decision

- **A file goes to the office by itself first** (`POST /uploads`), and what is sent names it as
  `files`. Only the token that gave it can send it. One that is never sent goes after a day.
- **The first bytes decide what it is.** PNG, JPEG, GIF, WebP and UTF-8 text. A page, an SVG
  drawing and a PDF are refused.
- **A photo loses its notes by editing the file, not by drawing it anew.** Only the segments
  that show the picture are kept, so what a camera adds that nobody knows of goes too. Which
  way is up is written back. A file that can't be read to its end for sure is refused.
- **Kept in `.ai-office/attachments/`**, which the sandbox mounts read-only with the office
  folder and the file tools don't write. A `.gitignore` of its own keeps it from the user's
  git, and save points leave it out whatever the rules say.
- **The CEO gets at most 5 images and the start of each text, workers the paths.**
- **No new dependency to resize.** The web UI will send a smaller copy with the photo
  (`PUT /uploads/:id/copy`). The CLI can't make one yet: it says so when a photo is too large
  to be shown to a model.

## Consequences

- A photo's thumbnail, a second picture in it (as for HDR or a moving photo) and its colour
  notes other than the ICC profile are gone.
- A web page or SVG drawing can't be attached, also when you only want it reworked. Put it in
  the project's folder yourself.
- A picture's words can't be marked as a text's can. The model is told, which is no wall.
