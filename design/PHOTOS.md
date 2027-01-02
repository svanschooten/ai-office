# Photos and files with what you type: the design

Phase 30. [Ticket](../docs/tickets/30-photos-and-files.md), after the [research](../docs/archive/tickets/29-phone-research.md#design).
**Decided by the owner on 2026-12-31. Nothing is built yet.**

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

## Decided

1. **Where they are kept:** in the project's folder, in `.ai-office/attachments/`. Workers can read
   and not change them. They stay out of save points, commits and your git.
2. **When they are deleted:** with the project, or one by one by you. One that was never sent goes
   after a day.
3. **Your photo keeps its size;** it isn't made smaller. Where it was taken is taken out, in the web
   UI and in the CLI. A model can't be shown [an image above 3,750 kB or 8,000
   pixels](../SCHEMAS.md#images), which photos of a phone often are, and a large one costs more. So the
   office also makes a copy of at most 2,000 pixels, upright and without notes, kept beside it, and
   that is what models look at. A worker can still use your photo itself, such as for a website.
   *Changed on 2027-01-02:* first the web UI was to make the copy. The office makes it, for every
   client, in one place that is checked; no client sends one.
4. **When the CEO can't see images:** it is told that there are some, and plans for a worker who can.
   The page warns you before you send.
5. **Backups:** they are not in them, like the rest of a project's folder, and the page says so.
6. **Claude Code and a project for local or private models only:** that the skill asks you first is
   [for 1.0.0](../docs/tickets/31-ask-before-reading.md).

The first page in the picture says "made smaller": it will say that your photo keeps its size and
that models look at a smaller copy.

## The parts, each a pull request

1. **The office and the CLI:** `--attach`, also in the skill, keeping, protecting and deleting them, and what the models
   get. First a trial with a model on the PC.
2. **The web UI and the building:** the buttons and the warnings. First a trial with photos from
   the owner's phone.
3. **Android's share menu:** first a trial on the owner's phone. An iPhone doesn't have it.

PDF and Office files come later, as `read_file` can't read them yet.
