# ADR-039: The Web UI on Your Phone

[All decisions](../../DESIGN.md)

**Status:** Accepted
**Date:** 2026-12-30
**Depends on:** ADR-020

## Context

An approval can wait for hours when you aren't at your computer. The web UI fits a phone, but
a page tells nothing once it is closed. An app in a store, or a messaging service that you set
up first, is more than one user at home needs.

## Decision

**An app without a store**

- The web UI can be added to the home screen. It stays one web UI, the building included.
- Its service worker keeps no page and no answer of the API. Each page comes from the office,
  so an old version never shows after an update, and nothing of a project stays on the phone.
  Without the office it shows a short page that says so.

**Being told while it is closed**

- By Web Push, which every browser has. The office only sends, so nothing at home is opened.
- Off until you turn it on, on the phone itself. Any browser that is signed in can, a laptop's
  too. The scope `read` is enough, as it is told of nothing that it couldn't read.
- The same kinds and the same words as in the browser and the terminal: the project and what
  is asked. A token limited to some projects is told of those only.
- What waited when it was turned on, or when the office started, is not told.
- It belongs to the browser's sign-in, and is deleted with it: signed out there or elsewhere,
  expired, or its token withdrawn. When the push service says that the phone is gone, too.
- Not twice: a page that has the focus tells it, and otherwise the service worker does. Safari
  is the exception, as it takes the permission away after a push that shows nothing, so there
  the page leaves the message to the push.
- Chrome on Android lets no page show a popup itself, so the page shows it through the service
  worker, with the tag the office gives its push.

**Sending**

- With Node's own crypto, checked against the examples in RFC 8188, 8291 and 8292. It is about
  a hundred lines, and a package for it brings more than that.
- The address to send to comes from a client, so the office takes only https addresses of the
  push services of Google, Mozilla, Apple and Microsoft. It checks that again when it sends,
  refuses an address in the home network and follows no redirect.
- The office's private key is in `secrets.yaml` with the others, made when it is first needed.
  A phone's address is never shown, logged or put in the event log.
- A push service gets a public address of the project AI.Office as the contact it asks for,
  nothing of the user.

## Consequences

- The push service sees that something was sent, when, about how long it is, and from which
  internet address. It can't read it.
- It works only over https or on `localhost`. Elsewhere the page says why the switch isn't
  there.
- After a [restore](037-backup-and-restore.md) nobody is signed in, so it has to be turned on
  again on each phone. A backup has no phones in it: their addresses are as good as keys.
- Without `secrets.yaml` there is a new key, and the switch shows as off.
- A browser with a push service of its own needs that added to the list first.
- A phone that isn't used for 30 days is signed out, and no longer told.

## Alternatives considered

- **The package `web-push`.** Well known, but a dependency for something small that hardly
  changes.
- **A messaging service such as ntfy or Telegram.** Another app and account to set up, and it
  could read what is sent.
- **Pages kept on the phone, to read without the office.** They would be of a project, on a
  thing that gets lost, and could show something old as if it were now.
