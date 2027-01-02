# Roadmap

What comes next, in order. Each item links to its ticket, which says what it is about. What
is done is in the [archive](archive/README.md), and what each version brought is in the
[changelog](../CHANGELOG.md).

## How work goes

1. **Look what is taken:** an item with an open pull request, draft or not, is somebody's
   (`gh pr list`). Leave it to them.
2. **Claim it:** before you start, open a draft pull request that links the ticket and says
   what you will do. On this page it ticks that item and changes nothing else. The tick
   reaches `master` with the work.
3. **Build it,** in the CLI first, then the web UI and the building. Along the way, write in
   the ticket what was decided or turned out otherwise.
4. **Test** what you changed, on your own computer, and what CI doesn't run, such as
   [real models](testing.md). Not the full suite: CI runs that. For documents alone, run
   no tests.
5. **Have it reviewed:** mark the pull request ready. The review agent looks at it at least
   once, and what it finds is fixed before the merge.
6. **Merge** after the review, with CI green. Between releases that needs no further yes. A
   release, or a decision that is the owner's, always does.

One item is one pull request. New work gets a ticket in `tickets/`, named after its phase, and
a line here, in a pull request of its own. A fault that is fixed at once needs no ticket.
When all of a phase is done, its tickets move to `archive/tickets/`, and its lines to the
archive.

## First: shorter documents

Goal: you and the agents find what you need without reading everything.

- [ ] [Clean up the documents](tickets/docs-cleanup.md)
- [x] [A warning when a document gets long](tickets/docs-size-check.md)

## Phase 30: The last features, the full audit, and release 0.9.0

Goal: all that 1.0.0 will hold is in it, and was looked at for safety.

- [x] [Compare results yourself](tickets/30-compare-results.md)
- [ ] [A light building](tickets/30-light-building.md)
- [ ] [Notifications and opening files on Linux](tickets/30-linux.md)
- [ ] [Choose per kind how you are told](tickets/30-notifications-per-kind.md)
- [x] [Photos and files with what you type: trials and a design first](tickets/30-photos-and-files.md)
- [ ] [Photos and files, in the office and the CLI](tickets/30-photos-cli.md)
- [ ] [Photos and files, in the web UI and the building](tickets/30-photos-web.md)
- [ ] [Share a photo with the office on Android](tickets/30-photos-share.md)
- [x] [What a new office starts with](tickets/30-defaults.md)
- [ ] [Your own MCP server, easier to add](tickets/30-own-mcp-servers.md)
- [x] [Small faults](tickets/30-small-faults.md)
- [ ] [Proof that the tests notice](tickets/30-proof-of-tests.md)
- [ ] [Limits for every sandbox](tickets/30-sandbox-limits.md)
- [ ] [A turn that runs again](tickets/30-turns-that-run-again.md)
- [ ] [Tests on a Mac in CI](tickets/30-mac-in-ci.md)
- [ ] [The full audit](tickets/30-full-audit.md)
- [ ] [Release 0.9.0](tickets/30-release-0.9.0.md)

## Phase 31: Release 1.0.0

Goal: a version you can rely on. Nothing new. [What it means](tickets/31-release-1.0.0.md#what-100-means).

- [ ] [What stays the same from now on](tickets/31-what-stays.md)
- [ ] [Remove settings without effect and old ways](tickets/31-remove-old-ways.md)
- [ ] [Try an upgrade and a restore](tickets/31-upgrade-and-restore.md)
- [ ] [Claude Code asks before it reads a project for local models](tickets/31-ask-before-reading.md)
- [ ] [Somebody else installs it](tickets/31-someone-else.md)
- [ ] [A round of checks on a Mac](tickets/31-mac.md)
- [ ] [Read all documentation once](tickets/31-read-documentation.md)
- [ ] [Release 1.0.0](tickets/31-release-1.0.0.md)

## Phase 32: Which model for which work, and release 1.1.0

Goal: you can choose models and see progress on facts.

- [ ] [Swaps between a small and a cloud model](tickets/32-swaps.md)
- [ ] [Advice on models per position](tickets/32-model-advice.md)
- [ ] [Cost and time per completed project](tickets/32-cost-per-project.md)
- [ ] [An estimate of cost and time with the plan](tickets/32-project-estimate.md)
- [ ] [Reproduced results](tickets/32-reproduced-results.md)
- [ ] [An admin key for OpenAI: research, then build](tickets/32-openai-admin-key.md)
- [ ] [A small benchmark before each release](tickets/32-benchmark-before-release.md)
- [ ] [Better tools for files](tickets/32-file-tools.md)
- [ ] [MCP servers that the office runs itself](tickets/32-mcp-servers-here.md)
- [ ] [People who work on the empty floors](tickets/32-people-on-floors.md)
- [ ] [Release 1.1.0](tickets/32-release-1.1.0.md)

## Optional, for later

Not planned; picked up only when there is a wish for it.

- [ ] [Taking part on the task board](tickets/later-task-board.md)
- [ ] [Specialties chosen by the CEO, and fewer positions](tickets/later-specialties.md)
- [ ] [Talking to the office](tickets/later-talking.md)
- [ ] [Open files on a laptop](tickets/later-open-on-laptop.md)
- [ ] [The building on a tablet](tickets/later-building-on-tablet.md)
- [ ] [A password or passkey, and a desktop app](tickets/later-password-or-app.md)
- [ ] [Let the CEO propose the models](tickets/later-propose-models.md)
- [ ] [Build your own UI](tickets/later-own-ui.md)
- [ ] [Your own theme](tickets/later-themes.md)
- [ ] [See what was made](tickets/later-preview.md)
- [ ] [Internet only with Podman](tickets/later-podman.md)
- [ ] [Chatter between projects that run at the same time](tickets/later-chatter.md)
- [ ] [Chat with the people on the floors](tickets/later-chat-on-floors.md)
- [ ] [Rumours in the building](tickets/later-rumours.md)

## Decided

- The web UI and the daemon are hosted separately, and the daemon is for local development.
- The office is for one user, and features are made in the CLI first.
- On Windows the office runs in WSL2; Windows itself is not supported for now
  ([why](archive/phases-10-to-14.md#what-breaks-on-windows-itself)).
- No phase to split the large files, such as `agents/worker/instance.ts`, `ceo/projects.ts`
  and `runtime/turn-runner.ts`: whoever changes one takes out the part that they work on.
