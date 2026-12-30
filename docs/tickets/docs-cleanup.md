# Clean up the documents

First after 0.7.0. [Roadmap](../roadmap.md)

Text that is outdated, said twice or in the wrong place goes. What is old but worth keeping
moves to the [archive](../archive/README.md) and is never just deleted.

- **`DESIGN.md`:** done. It is the list of decisions now, with a file for each in
  `docs/decisions/`. The text itself was moved, not shortened.
- **`docs/operations.md`:** a guide per subject, such as connections, memory and git. The
  office and the web UI link to parts of it: those links move along.
- **`CHANGELOG.md`:** done. Three versions stay, 0.6.0, 0.6.1 and 0.7.0, with what is
  unreleased. The older ones are in the [archive](../archive/changelog.md). Nothing reads the
  file: no workflow, script, test or package list.
- **After that, a fixed step before each release:** an agent reads the documents that changed
  since the last one. It goes into the ticket of each release.

A pull request per document. No other work on that document is open meanwhile.
