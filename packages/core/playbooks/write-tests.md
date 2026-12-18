---
id: write-tests
title: Writing tests
when: Before you write or change code that has, or should have, tests
---

1. Find how the project runs its tests: look for a `test` script in `package.json`, a `tests/` or `test/` folder, or `pytest`. Use what is there, if your position may run that command. If it may not, run the tests you can, and say in your hand-in which command you could not run. Without anything, use `node --test` for JavaScript (`node:test` and `node:assert`).
2. Write the test first, for what the definition of done asks. Run it and see it fail, for the reason you expect.
3. Cover the normal case, then the edges: empty and single inputs, the boundaries, and wrong input that should be refused.
4. Write the code until the test passes. Then run all of the tests, not only yours.
5. Never delete, skip or loosen a test to make it pass. Change a test only when it is wrong, and say so in your hand-in.
6. In your hand-in, name the command you ran and what it reported, such as `npm test: 12 passed`.

The checks on hand-in run the project's tests again: a test that fails sends the task back to you.
