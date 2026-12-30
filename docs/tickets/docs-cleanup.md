# Clean up the documents

First after 0.7.0. [Roadmap](../roadmap.md)

Text that is outdated, said twice or in the wrong place goes. What is old but worth keeping
moves to the [archive](../archive/README.md) and is never just deleted.

- **`DESIGN.md`:** done. It is the list of decisions now, with a file for each in
  `docs/decisions/`. The text itself was moved, not shortened.
- **`docs/operations.md`:** done. It is about running the office, and each subject has a guide
  in `docs/guides/`. Its headings stayed, with a link, as 0.7.0 and older point to them. The
  text itself was moved, not shortened.
- **`CHANGELOG.md`:** done. Three versions stay, 0.6.0, 0.6.1 and 0.7.0, with what is
  unreleased. The older ones are in the [archive](../archive/changelog.md). Nothing reads the
  file: no workflow, script, test or package list.
- **After that, a fixed step before each release:** an agent reads the documents that changed
  since the last one. It goes into the ticket of each release.

A pull request per document. No other work on that document is open meanwhile.
