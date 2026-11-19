# 010 · Sandbox path guard for file tools

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 1 · Security | P0 | Security | S | C2 (reproduced) |

## Problem

`read_file`, `write_file` and `list_files` (`src/worker/tools/fileTools.ts:25` and similar) check `fullPath.startsWith(path.resolve(root))`.

- A sandbox at `/work/proj` can reach `/work/proj-secret`. This was reproduced: `read_file('../proj-secret/key.txt')` returned the secret.
- Symlinks inside the project are followed out of the sandbox.
- The `allowed_extensions`, `forbidden_paths` and `max_size_mb` settings in the position schema are never enforced.

## Goal

One shared, tested guard that every file-system tool uses.

## Tasks

- [x] Add `src/tools/fs-guard.ts` with `resolveInside(root, userPath, { mustExist })`:
  - realpath the root once
  - resolve the target (the parent's realpath for files that don't exist yet)
  - `const rel = path.relative(root, target)`; reject if `rel.startsWith('..')` or `path.isAbsolute(rel)`
  - reject symlinks that resolve outside the root
- [x] Enforce `workspace.forbidden_paths` (always include `.git/`, `.env*`, `.ai-office/*.db`), `allowed_extensions` and a per-file and total size limit.
- [x] Use the guard in all file tools and in `manage_project_doc`.
- [x] Unit tests: sibling prefix, `..`, absolute paths, symlink escape, Windows-style separators, creating a new file in a new folder.

## Acceptance criteria

- The reproduction from the audit (sibling folder read) is denied.
- A symlink pointing outside the project can't be read or written through.

## Related

- Blocks: [012](012-isolated-execution-runner.md) (mounts must use the same root), [071](071-security-test-suite.md)
- Related: [011](011-enforce-position-tool-allowlist.md)
