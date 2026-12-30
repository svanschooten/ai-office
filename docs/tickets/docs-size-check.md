# A warning when a document gets long

First after 0.7.0. [Roadmap](../roadmap.md)

Documents grow a little with each change, and nobody notices. From 0.3.0 to 0.7.0
`DESIGN.md` went from 10,000 to 20,000 words, and `docs/operations.md` from 2,000 to 9,000.

- **A length in words per document,** compared in CI. Over it, CI gives a warning on the pull
  request and never fails: a tutorial or a design may well be long. The warning says how long
  the document is and how much this change added, so that somebody asks whether it can be
  shorter or split. A document that is long for a reason gets a higher number.
- **Links that lead somewhere,** in all documents. This one does fail, as a broken link is
  always wrong. The test for the roadmap does it for the roadmap, the tickets and the archive.
- The skill for assistants keeps its hard limit: a model reads all of it each time.
- Left out: generated files such as `docs/cli.md`, and the archive.

It comes after the [first cleanup](docs-cleanup.md), so that the numbers start from short
documents. A script measures length; whether a text is still of use is for the cleanup.
