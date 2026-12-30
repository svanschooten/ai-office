# The web UI on your phone

Phase 29. [Roadmap](../../roadmap.md)

**The web UI on your phone:** to add to the home screen, with notifications while it
is closed ([design](#design)). First `ai-office notifications`
lists the phones, tests and removes them; then the switch in the web UI. Tried on
Android, and on an iPhone if there is one.

## Design

The web UI becomes an app that you add to your home screen (a progressive web app), with
the notifications of the phone. No app store, and no service of someone else to set up
(2026-12-30).

- **One web UI.** Its pages fit a phone already. A separate version comes only if trying
  it shows that it needs one: at most a first page there with what waits for you.
- **Notifications with the app closed** go by
  [Web Push](https://developer.mozilla.org/en-US/docs/Web/API/Push_API): the office sends
  them to the push service of the phone's browser, such as Google's or Apple's. It only
  sends, so nothing at home has to be opened. That service can't read what it says, but
  does see that something was sent, and when. Off until you turn it on, on the phone itself.
- **It says the same** as [in the browser](../phases-20-to-26.md#notifications), with the same kinds to choose.
  A tap opens the right page, and approving is done there.
- **It needs an HTTPS address** that the phone reaches, as
  [Tailscale Serve](../../deployment.md#over-tailscale-serve) gives. On an iPhone, notifications
  come only after it was added to the home screen.
- **What was decided while building it** is in
  [decision 039](../../decisions/039-the-web-ui-on-your-phone.md). `ai-office notifications`
  shows the phones, and `notifications phone list`, `test` and `remove` are for them. The
  switch is behind the bell, and in the building in the control panel of the engine room.
- **Nothing of a project stays on the phone:** without the office it says that it can't
  reach it. A lost phone is signed out under *Settings > Access*, which ends its
  notifications too.
