# Photos and files with what you type: the design

Phase 30. [Ticket](../docs/tickets/30-photos-and-files.md), after the [research](../docs/tickets/29-phone-research.md#design).
**Waits for the owner's approval. Nothing is built.**

![Three pages on a phone: a small job with a photo, an answer whose model can't see images, and a photo shared from Android](photos-and-files.png)

## What was tried (2026-12-31)

A test photo of a printed page: 4000 x 3000 pixels, 2.3 MB, lying on its side, with a place in it,
and 16 codes in four sizes of letters. The smallest are about 8 points on an A4 page.

| What | Outcome |
| ---- | ------- |
| Making it smaller in the browser (Chromium on the PC) | To 2,000 pixels: 303 kB, 0.15 s, upright, and the place is gone |
| Shown as the CEO would get it, with an answer in fixed fields | Haiku 5.5, Sonnet 5.6 and Luna read all 16 codes, at 2,000, 1,500 and 1,000 pixels |
| The photo not made smaller | Luna got 1 code wrong, and it took 4 times as many tokens |
| A worker in an office, with the photo in `.ai-office/attachments/` | Haiku read it and wrote all 16 to a file, for $0.0025 in all |
| The same with a model marked as not seeing images | It guessed nothing, and asked for help |

At 2,000 pixels the call cost $0.0006 on Haiku and Luna, and $0.012 on Sonnet.

**Found,** partly by reading the code: as it is now, such a photo comes along in save points, shows up in your own
git, and can be changed by code of a worker. The design below prevents that.

**Not tried:** a model on the PC, as LM Studio was off; the phone itself, with its camera and larger
photos; and Android's share menu, which needs a changed app on the phone. Those are the first step of
the part they belong to. A clean print is easier to read than a dark or blurred photo.

## The design

- **Where:** with a new project, a small job, an answer, a message about a project, and a change you
  ask for. At most 10 at a time and 10 MB each: PNG, JPEG, GIF, WebP and text.
- **Before you send,** the page says which model gets them, and warns when it can't see images.
- **How they get there:** each file first goes to the office by itself, and what you send names it.
  The first bytes decide what it is, never the name.
- **What the models get:** the CEO the images, at most 5, and the start of each text; a worker the
  paths, and it looks when it needs to. What is in a file is material, never an instruction.
- **Who gets them** follows the [rule for the project's text](../docs/decisions/036-where-a-projects-text-may-go.md).

## To decide

| | Proposed | The other way |
| - | -------- | ------------- |
| 1. Where they are kept | In the project's folder, in `.ai-office/attachments/`. Workers can read and not change them; they stay out of save points, commits and your git | In the office's own folder: every worker then needs a copy |
| 2. When they are deleted | With the project, or one by one by you. One that was never sent goes after a day | By themselves, some time after the project is done |
| 3. Smaller, without the place | Always in the web UI, to 2,000 pixels. The CLI sends the size as it is, and takes the place out too | A choice per photo |
| 4. The CEO can't see images | It is told that there are images and plans for a worker who can see; the page warns you first | Another model describes them: one more call, and its mistakes end up in the plan |
| 5. Backups | Not in them, like the rest of a project's folder; the page says so | Copy them along: larger backups, with your photos in them |
| 6. Claude Code and a project for local or private models only | The skill asks you before it reads such a project | Only a line in the guide |

## The parts, each a pull request

1. **The office and the CLI:** `--attach`, keeping, protecting and deleting them, and what the models
   get. First a trial with a model on the PC.
2. **The web UI and the building:** the buttons, making photos smaller, and the warnings. First a
   trial with photos from the owner's phone.
3. **Android's share menu:** first a trial on the owner's phone. An iPhone doesn't have it.
4. **The skill for Claude Code:** `--attach`, and question 6.

PDF and Office files come later, as `read_file` can't read them yet.
