# ADR-044: Sharing From Android

[All decisions](../../DESIGN.md)

**Status:** Accepted
**Date:** 2027-01-02
**Depends on:** ADR-039, ADR-041

## Context

A photo is often in another app when you want the office to have it ([the design](../../design/PHOTOS.md),
which the owner decided). Android offers an installed web app in its share menu, when its manifest
has a `share_target`. The app then gets a form posted to it. Any website can post the same form.

## Decision

- **The service worker takes the post** (`POST /share`, files only). The server never does:
  without a service worker it answers with a plain page and reads the body only to drop it.
- **The share only shows a page.** It asks what the files are for, and shows that form. The upload
  starts at the choice; the form's button sends. A title, text or link is ignored, names are text.
- **Nothing is put on the phone.** The files are in the service worker's memory until the page asks
  for them, for a minute at most, and then in the page's. No cache. Chrome itself may put large
  files in its own temporary storage while they are held.
- **Signed out, or without the office, nothing is taken.** The service worker asks the office
  before it reads the files, and says which of the two it is.
- **Limits before reading:** it stops reading past 10 files of 10 MB, and refuses more or larger.
- The service worker keeps no page and no answer, as before. It answers one thing more: a post to
  `/share` that would open a page, not one in a frame.

## What a hostile website can reach

It can have your browser post up to 10 files of its choosing to your office's address, which it
has to know. You then see the share page with them, or a page that says that you're signed out.
It reads nothing back, and nothing is uploaded or sent. Only if you then choose a form, write and
press its button do its files go along, as a file somebody sent you does: material for a model,
never an instruction ([ADR-024](024-marking-untrusted-content.md)). A file you only chose and left
goes after a day. It can do this again and again, and hold 100 MB of memory for a minute. It can't
put its files in place of yours: a page gets those of its own share only, by an id in its address.
Posted at the same moment, they can make you share yours again.

The service worker can't tell such a post from Android's: a website can leave out where it came
from. So the page says "Shared with the office", and shows what it got.

## Consequences

- An iPhone or iPad doesn't have this: Safari has no share menu for web apps.
- Text or a link shared without a file can't be shared with the office.
- The files are gone when the page is closed or loaded again; share them again.
- An app installed before gets the share menu once Chrome has updated it ([the guide](../guides/files.md#from-androids-share-menu)).

## Alternatives considered

- **Taking the post on the server.** The office would keep files of anybody who can make your
  browser post them, before you saw them.
- **A cache on the phone between the post and the page.** It would survive a stopped service
  worker, and could leave a photo behind.
