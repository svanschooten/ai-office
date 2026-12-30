# Be told what waits for you

```bash
ai-office inbox --watch --notify
```

Leave this running in a terminal. It lists your inbox, and tells you when something new waits for you or a project is completed. What waited already is only counted, also when you switch its kind on, and several at once are told as one. A notification names the project and what is asked, not what is in it, as others may see your screen. You approve and answer in the office itself.

Try it first. This shows a popup, makes a sound and changes the title of the terminal, whether they are on or not, and says how each was sent:

```bash
ai-office notifications test
```

`ai-office notifications` shows what is on. Switch a kind or a way with `on` or `off`, which takes an admin token, as every setting does:

```bash
ai-office notifications on sound
```

- Kinds: `approvals`, `questions`, `answers`, `budgets`, `problems` and `finished` are on at first. `gitignore` is off: a team changed a `.gitignore`, which can [hide files from you](save-points.md). So is `other`: that is what can wait, such as lessons to look at.
- Ways: `popup` and `title` are on at first, `sound` is off.
- They are the section `notifications` of `config.yaml`, so you also find them in the settings of the web UI and the building. They hold for every terminal that watches, and apply at once.

Where the popup shows depends on where you run the command:

| Where | Popup |
|---|---|
| WSL and Windows | One of Windows, under the name Windows PowerShell. A click opens the web UI if it runs on this machine |
| Mac | One of macOS |
| Linux with a desktop | One of the desktop, through `notify-send` (package `libnotify-bin` on Debian and Ubuntu) |
| Over SSH, or Linux without those | One of your terminal, on the computer you sit at. kitty, iTerm2, WezTerm and Ghostty support it, and Windows Terminal from 1.26, a preview at the end of 2026, where you switch it on in its settings first. Others ignore it, and leave you the title and the sound |

## In the browser

The web UI and the building do the same while a page of the office is open, also in the background. The bell in the top bar shows what is on, with a switch and a test for each kind and way; in the building it is also in the control panel of the engine room.

- Allow popups once per browser, with the button there. A click on one opens the project, or its floor if you were in the building.
- Browsers show popups only for a page on `localhost` or on `https`: on this computer, through an SSH tunnel, or with Tailscale Serve. On a plain `http` address in your network you still get the sound and the number in the title.
- While you use a page of the office there is no popup or sound, as you see it there: only the number changes. They come again once you look elsewhere, or do nothing on the page for two minutes.
- With several tabs open, one of them tells you. A browser makes no sound in a page you haven't clicked in yet; the popup then makes its own.
- With a browser and `inbox --watch --notify` both open, both tell you.

## On your phone

The web UI can tell your phone while it is closed: [how to turn it on](../deployment.md#on-your-phone). It follows the same kinds. The ways (`popup`, `sound`, `title`) are for computers; on the phone its own settings decide.

- `ai-office notifications phone list` shows which phones are told, `phone test <id>` tries one and `phone remove <id>` stops it.
- The office's key for this is in `secrets.yaml`. Without that file, for instance after a restore, turn it off and on again on each phone.

## In a terminal

The office can't tell whether your terminal showed the popup. In tmux, that needs `set -g allow-passthrough on`.
