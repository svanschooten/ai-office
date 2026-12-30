# A size limit for each document

First after 0.7.0. [Roadmap](../roadmap.md)

Documents grow a little with each change, and nobody notices. From 0.3.0 to 0.7.0
`DESIGN.md` went from 10,000 to 20,000 words, and `docs/operations.md` from 2,000 to 9,000.

- **A limit in words per document,** checked in CI, as the skill for assistants has already.
  Who goes over it shortens the document, splits it, or raises the limit in the same pull
  request and says why.
- **Links that lead somewhere,** in all documents. The test for the roadmap does it for the
  roadmap, the tickets and the archive.
- Left out: generated files such as `docs/cli.md`, and the archive.

It comes after the [first cleanup](docs-cleanup.md), so that the limits start from short
documents. A script measures length; whether a text is still of use is for the cleanup.
