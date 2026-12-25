# Brief: a new website for ai.office

Written by the user. Where it differs from another file, this one wins.

## What it is for

The current site (`reference/old-site/`, with pictures of it) is correct but
plain. It is mostly text and shows nothing of the product. Rebuild it from
scratch, much nicer. Someone who has never heard of ai.office should understand
within ten seconds what it is, want to look around, and know how to start.
Don't restyle the old page. Use it only as the one to beat.

ai.office runs AI agents the way a business runs its people. A CEO reads your
project, proposes a team, a project manager plans, the team works, and you
approve the team and the plan.

## What the site must have

1. **An opening that shows the product**, not only words. The office building is
   the most striking thing ai.office has.
2. **A building to explore.** Visitors move between floors (lobby, lounge, a
   project floor, the CEO's penthouse) and learn what each stands for. It works
   with mouse, touch and keyboard, and still says everything without scripts.
3. **A tour of the web UI**: the inbox with decisions, approving a team and a
   plan, the task board, the workers and what they cost. Use the real pictures.
4. **How a project runs**, from request to result, with the two moments where the
   user decides clearly marked.
5. **The team**: several positions, not one, and that you can write your own.
6. **Why you stay in control**: approvals, sandbox, budgets, checks.
7. **Free and open source** (MIT), with live GitHub stars and latest release.
   When GitHub doesn't answer, the page still reads well.
8. **Get started**: short and correct, with commands that are easy to copy, and
   links to the full guide.
9. **Contact** through GitHub only. No form.

Two styles, **Cyber** and **Retro**, each light and dark, as the product has. A
visitor can switch, and the pictures switch along. The first visit follows the
system's light or dark setting.

## Rules

- Audience: the general public. English only. Plain words; explain a technical
  term or leave it out. The name is written "ai.office".
- Facts come only from `reference/product/`. Invent nothing: no quotes, no
  customers, no numbers. The building is marked "preview" in the product, and
  floors marked "soon" don't exist yet. Say so where it matters.
- Plain HTML, CSS and JavaScript, without a build step, for GitHub Pages from
  `docs/`. Everything comes with the site: no CDN, no trackers. The only
  outside request is to `api.github.com`.
- A strict Content Security Policy, no inline scripts, no `innerHTML` with data
  from outside.
- WCAG AA, fully usable by keyboard, calm with reduced motion, good on a phone.
- Fast: under 1.5 MB for the first view. Load pictures further down when needed.

## Material

- `assets/ui/` and `assets/building/`: pictures of the real product with made-up
  projects. `reference/IMAGES.md` says what each shows. Look at them.
- `assets/fonts/`: the product's fonts, with their licences.
- `reference/product/DESIGN.md`: colours, type and spacing of both styles.
- `reference/product/`: README, tutorial, positions, and GAME.md on the building.

Copy what the site uses into `docs/`.

## Two phases, with the user in between

**Phase 1: design.** The designer makes two clearly different directions as real
web pages: `mockups/a/index.html` and `mockups/b/index.html`. They differ in
layout and idea, not only in colour. Each shows the opening, the building and
one part of the tour, with real text and pictures, on phone and desktop.
`mockups/README.md` says in a few lines what each is about and which one the
designer would pick. The writer can write the site's text meanwhile, in
`content/copy.md`.

**Checkpoint.** Then the project manager asks the user, with `ask_user`, to open
both and choose, mix or send them back. **Then everyone waits.** No answer is not
a yes. Don't cancel tasks, don't go on with a guess, and don't put build tasks on
the board. If the user wants changes, make a new design task and ask again.

**Phase 2: build.** Only after the user's yes. Now the project manager puts the
build tasks on the board: the site in `docs/`, testing and proofreading.

## Tasks and checks

- Small tasks: one page part or one file each, not "build the site".
- Tasks on the board before the checkpoint name their checks: `["mockups"]` for
  the task that finishes both mockups, `["none"]` for the others.
- Build tasks name `["design-approved"]` while the page isn't complete, and
  `["design-approved", "site"]` from when it is.
- `design-approved` fails until the user has approved the design. Only the user
  can change that. When it fails, wait for the user.
- Before the project is complete, all three checks must pass.
