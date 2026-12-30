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

## Phases 25 and 26: Connections, memory, your own git, and release 0.7.0

Most of it is [done](archive/phases-20-to-26.md#phase-25-connections-and-memory).

- [x] [Sign in with a browser, for Gmail and Google Calendar](tickets/25-browser-sign-in.md)
- [x] [Answer a service that asks you something first](tickets/25-service-questions.md)
- [x] [Release 0.7.0](tickets/26-release-0.7.0.md)

## First after 0.7.0: shorter documents

Goal: you and the agents find what you need without reading everything.

- [ ] [Clean up the documents](tickets/docs-cleanup.md)
- [ ] [A warning when a document gets long](tickets/docs-size-check.md)

## Phase 27: Backup and restore

Goal: a broken disk or a bad upgrade costs you a day at most.

- [ ] [Backup: decide what is in it](tickets/27-backup-decisions.md)
- [ ] [Make, list and check a backup](tickets/27-backup-make.md)
- [ ] [Backups by themselves](tickets/27-backup-by-itself.md)
- [ ] [Restore a backup](tickets/27-restore.md)
- [ ] [Backups in the web UI and the building](tickets/27-backup-web-and-building.md)
- [ ] [A guide for backups](tickets/27-backup-guide.md)

## Phase 28: Boundaries, and the audit

Goal: whatever a model tries, it stays in its project.

- [ ] [The threat model](tickets/28-threat-model.md)
- [ ] [Internet without your own network, for agents' code](tickets/28-internet-only.md)
- [ ] [A hostile worker](tickets/28-hostile-worker.md)
- [ ] [The audit](tickets/28-audit.md)
- [ ] [Change or withdraw a key or token](tickets/28-withdraw-keys.md)

## Phase 29: The PC it runs on, and release 0.8.0

Goal: it doesn't get in the way of your PC, and you see what is wrong, also on your phone.

- [ ] [Limits for the PC](tickets/29-pc-limits.md)
- [ ] [More in the doctor](tickets/29-doctor.md)
- [ ] [Health in the web UI and the building](tickets/29-health.md)
- [ ] [What credit is left, per backend](tickets/29-credit-left.md)
- [ ] [What happens when the PC, WSL or a model stops](tickets/29-when-things-stop.md)
- [ ] [The web UI on your phone](tickets/29-phone-app.md)
- [ ] [Research: as easy as Claude Code on a phone](tickets/29-phone-research.md)
- [ ] [Release 0.8.0](tickets/29-release-0.8.0.md)

## Phase 30: How well it works, and release 0.9.0

Goal: you can choose models and see progress on facts.

- [ ] [Swaps between a small and a cloud model](tickets/30-swaps.md)
- [ ] [Advice on models per position](tickets/30-model-advice.md)
- [ ] [Compare results yourself](tickets/30-compare-results.md)
- [ ] [Cost and time per completed project](tickets/30-cost-per-project.md)
- [ ] [Reproduced results](tickets/30-reproduced-results.md)
- [ ] [A light building](tickets/30-light-building.md)
- [ ] [Notifications and opening files on Linux and Mac](tickets/30-linux-and-mac.md)
- [ ] [Release 0.9.0](tickets/30-release-0.9.0.md)

## Phase 31: Release 1.0.0

Goal: a version you can rely on. Nothing new. [What it means](tickets/31-release-1.0.0.md#what-100-means).

- [ ] [What stays the same from now on](tickets/31-what-stays.md)
- [ ] [Remove settings without effect and old ways](tickets/31-remove-old-ways.md)
- [ ] [Try an upgrade and a restore](tickets/31-upgrade-and-restore.md)
- [ ] [Somebody else installs it](tickets/31-someone-else.md)
- [ ] [Read all documentation once](tickets/31-read-documentation.md)
- [ ] [Release 1.0.0](tickets/31-release-1.0.0.md)

## Optional, for later

Not planned; picked up only when there is a wish for it.

- [ ] [Taking part on the task board](tickets/later-task-board.md)
- [ ] [Specialties chosen by the CEO, and fewer positions](tickets/later-specialties.md)
- [ ] [Talking to the office](tickets/later-talking.md)
- [ ] [Open files on a laptop](tickets/later-open-on-laptop.md)
- [ ] [The building on a tablet](tickets/later-building-on-tablet.md)
- [ ] [A password or passkey, and a desktop app](tickets/later-password-or-app.md)
- [ ] [Chatter between projects that run at the same time](tickets/later-chatter.md)
- [ ] [Rumours in the building](tickets/later-rumours.md)

## Decided

- The web UI and the daemon are hosted separately, and the daemon is for local development.
- The office is for one user, and features are made in the CLI first.
- On Windows the office runs in WSL2; Windows itself is not supported for now
  ([why](archive/phases-10-to-14.md#what-breaks-on-windows-itself)).
- No phase to split the large files, such as `agents/worker/instance.ts`, `ceo/projects.ts`
  and `runtime/turn-runner.ts`: whoever changes one takes out the part that they work on.
