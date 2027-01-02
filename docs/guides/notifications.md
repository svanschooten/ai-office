# Be told what waits for you

```bash
ai-office inbox --watch --notify
```

Leave this running in a terminal. It lists your inbox, and tells you when something new waits for you or a project is completed. What waited already is only counted, also when you switch its kind on, and several at once are told as one. A notification names the project and what is asked, not what is in it, as others may see your screen. You approve and answer in the office itself.

Each kind of news has one choice: `all` (a popup and a sound), `popup`, `sound` or `none`. See them with `ai-office notifications`, and change one, or `all` kinds at once, with `set` (an admin token, as every setting takes):

```bash
ai-office notifications set budgets sound
ai-office notifications set all popup
```

`on <kind>` is short for `all`, and `off <kind>` for `none`. Try a kind with `test`: it tells you an example in the way that kind has.

```bash
ai-office notifications test questions
```

- `approvals`, `questions`, `answers`, `budgets`, `problems`, `finished` and `checkpoints` are on `popup` at first. `gitignore` is on `none`: a team changed a `.gitignore`, which can [hide files from you](save-points.md). So is `other`: what can wait, such as lessons to look at.
- A kind on `none` gives no popup, no sound and nothing on your phone, but is still counted: the title of the terminal or the browser tab says how many wait, of every kind. One exception: with `gitignore` on `none` no message is sent at all.
- The choices are `notifications.kinds` in `config.yaml`. They hold for every terminal that watches, and apply at once.
- A popup alone asks to be silent. Windows and macOS are; a Linux desktop or a terminal may play a sound of its own all the same, which you turn off in its settings.
- **From before 0.9.0:** the switches for `popup`, `sound` and `title` are gone. A kind that was off is `none`, and one that was on follows your old `popup` and `sound`. With both off it is now `none`, which is still counted in the title.

Where the popup shows depends on where you run the command:

| Where | Popup |
|---|---|
| WSL and Windows | One of Windows, under the name Windows PowerShell. A click opens the web UI if it runs on this machine |
| Mac | One of macOS |
| Linux with a desktop | One of the desktop, through `notify-send` (package `libnotify-bin` on Debian and Ubuntu) |
| Over SSH, or Linux without those | One of your terminal, on the computer you sit at. kitty, iTerm2, WezTerm and Ghostty support it, and Windows Terminal from 1.26, a preview at the end of 2026, where you switch it on in its settings first. Others ignore it, and leave you the title and the sound |

## In the browser

The web UI and the building do the same while a page of the office is open, also in the background. The bell in the top bar shows each kind with its four choices and a test; in the building it is also in the control panel of the engine room.

- Allow popups once per browser, with the button there. A click on one opens the project, or its floor if you were in the building.
- Browsers show popups only for a page on `localhost` or on `https`: on this computer, through an SSH tunnel, or with Tailscale Serve. On a plain `http` address in your network you still get the sound and the number in the title. A popup that should be silent may still sound: some browsers and computers decide that themselves.
- On a phone the popup is a notification of the phone, also on Android. It needs the same `https` or `localhost` address. With **Tell me on this phone** on as well, each message comes once.
- While you use a page of the office there is no popup or sound, as you see it there: only the number changes. They come again once you look elsewhere, or do nothing on the page for two minutes.
- With several tabs open, one of them tells you. A browser makes no sound in a page you haven't clicked in yet; the popup then makes its own.
- With a browser and `inbox --watch --notify` both open, both tell you.

## On your phone

The web UI can tell your phone while it is closed: [how to turn it on](../deployment.md#on-your-phone). A phone is told of each kind that isn't on `none`, also one on `sound`; whether it makes a sound or shows a popup is up to the phone's own settings. This goes for a computer's browser too while its page is closed.

- `ai-office notifications phone list` shows which phones are told, `phone test <id>` tries one and `phone remove <id>` stops it.
- It ends with the phone's sign-in. Turn it on again on the phone after you sign in anew there, and after a [restore](backup.md).

## In a terminal

The office can't tell whether your terminal showed the popup. In tmux, that needs `set -g allow-passthrough on`.
