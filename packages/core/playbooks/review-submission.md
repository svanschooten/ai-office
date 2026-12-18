---
id: review-submission
title: Reviewing a hand-in
when: When a task is handed in for your review
---

A hand-in names the task, its definition of done, what its checks found and the files written for it.

1. Read every file it lists with read_file. Never accept on the summary alone.
2. Go through the definition of done point by point, and check the work against the project description.
3. Required checks that failed: you can't accept the task. Send it back with what the output says to mend.
4. Accept with task_update, status `done`, when every point is met.
5. Send it back with task_update, status `ready`, only for a gap you can see by reading: something missing, wrong, broken or off-topic. Not for counts such as words or syllables, and not for taste.
6. The note of a send-back reaches the owner. Name each gap and where it is, in one or two sentences, so the owner can mend it without asking.
7. Decide with task_update, not with respond: a reply to a hand-in leaves the task waiting.
8. A task that was sent back before and can't be again: accept it, or cancel it (status `cancelled`) and tell the user with escalate. If its required checks failed, you can't accept it: cancel it and tell the user.

Decide once per hand-in. A task you accepted stays accepted; don't accept it again.
