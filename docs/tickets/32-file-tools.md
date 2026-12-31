# Better tools for files

Phase 32. [Roadmap](../roadmap.md)

Workers read a file whole or not at all, and search, move and delete only with a command in the
sandbox, which not every position has ([review of 0.8.0](../archive/review-of-0.8.0.md)).

- **Read part of a file,** by lines. A large file now fills what a small model can hold.
- **Search in files,** with the file and line of each hit, and no more hits than a model can use.
- **Move and delete,** within the same rules as writing: what is protected stays, and a save point
  brings it back.
- Measure it with the benchmarks: each tool costs tokens in every call, and small models lose their
  way with many. One that doesn't help goes out again.
