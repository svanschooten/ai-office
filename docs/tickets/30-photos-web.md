# Photos and files, in the web UI and the building

Phase 30. [Roadmap](../roadmap.md)

As in [the design](../../design/PHOTOS.md), after [the CLI](30-photos-cli.md). First a trial with
large photos from the owner's phone.

- Buttons for the camera, photos and files, wherever the CLI takes `--attach`.
- Your photo keeps its size, without the place; models look at a copy of at most 2,000 pixels.
- Before you send: which model gets them, a warning when it can't see images, and that they are in
  no backup.
- See and delete them with the project.

## Done

- One component, `AttachFiles.vue`, wherever the CLI takes `--attach`. The camera button shows on a
  touch screen only.
- The browser makes no copy and changes nothing in a file: the office does both.
- Sending waits until every chosen file is in. One the office refuses stays, with why, until you
  take it off, so that nothing is left out without you seeing it.
- `GET /projects/{id}/attachments/{fileId}/content` gives a file back ([ADR-042](../decisions/042-giving-a-sent-file-back.md)).
- Still to try: the camera and large photos on the owner's phone. The building needs 1024 pixels, so
  a phone uses the other pages.
