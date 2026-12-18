---
id: small-commits
title: Small, checked steps
when: When you change code, in files that exist or new ones
---

Change code the way you would commit it: one small, finished step at a time. The office keeps the history; you don't commit yourself.

1. Read a file before you change it, and change only what the task needs.
2. Make one change, run the code or its tests, then make the next. Don't write a whole program before you run any of it.
3. Keep each file to one concern. Add a new file rather than growing one that does something else.
4. Rewriting a file replaces all of it. To add to its end, write with mode `append`; to change a part, write the whole file with that part changed, and check you kept the rest.
5. Leave the code working after every step: a turn can end at any step, and the next one starts from what is in the files.
6. Remove code you no longer use, and leave no commented-out code behind.
