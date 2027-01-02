# Photos and files, in the office and the CLI

Phase 30. [Roadmap](../roadmap.md)

As in [the design](../../design/PHOTOS.md). First a trial with a model on the PC that sees images.

- `--attach <file>`, more than once, with a project, a small job, an answer, a message about a
  project and a change; also in the skill for assistants.
- Kept in `.ai-office/attachments/`: workers can read and not change them, and they stay out of
  save points, commits and your git, each with a test.
- What the CEO and workers get, also when their model can't see images.
- The place is taken out of a photo. To settle: the smaller copy for models, as the CLI has no
  browser to make it.
  **Open:** until then an image over 3,750 kB or 8,000 pixels is not shown to a model, and the
  CLI says so. The office takes a copy a client made (`PUT /uploads/:id/copy`).
- Deleted with the project, or one by one by you; what was never sent, after a day.

## Decided while building

- A page (HTML), an SVG drawing and a PDF are refused, also as text.
- A photo keeps only what shows it: thumbnails and the second pictures of HDR or moving photos
  go too. GIF comments go as well.
- The decision is [041](../decisions/041-photos-and-files.md).
- Still to do: the trial with a model on the PC.
