# Share a photo with the office on Android

Phase 30. [Roadmap](../roadmap.md)

As in [the design](../../design/PHOTOS.md), after [the web UI](30-photos-web.md). First a trial on
the owner's phone.

- _Share > AI.Office_ opens a page that asks what it is for. Nothing is sent before you choose.
- When you aren't signed in or the office is off, it says so, and nothing stays on the phone.
- An iPhone doesn't have this.

## Done ([ADR-044](../decisions/044-sharing-from-android.md))

- `share_target` in the manifest, files only. The service worker takes the post, and `serve.mjs`
  answers a post that reaches it with a plain page.
- The files wait in memory only; nothing is cached, so there is nothing to clean up.
- Signed out or without the office, nothing is taken, and the page says which.
- The page offers what the sign-in may: a small job, a project, an answer to a message in the
  inbox, a message about a running project, a change to a finished one. Not: the questions on a
  project's own page, and help for a paused small job.
- A share of more than 10 files, or one over 10 MB, is refused as a whole.
- Tried in Chromium on the PC with a form that posts like the share menu. **Still to try on the
  owner's phone:** Android's menu itself, and the update of an installed app.
