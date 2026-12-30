# Backups

A backup lets you put the whole office back: after a broken disk, on a new computer, or when something went wrong. Backups are off until you choose a folder for them.

## Turn them on

Choose a folder that is there already, best on another disk or in the folder of a cloud drive:

```bash
ai-office backup folder /mnt/backup/ai-office
```

The office says what goes there, and asks you to confirm. From then on it makes a backup each day while it runs, and checks it. A day on which it didn't run is made up for at the next start. When a backup can't be made, such as with the disk disconnected, your inbox says so.

In the browser this is under **Settings → Health**, and in the building in the control panel.

The folder can't be in or around the office's own folder or a project's. In WSL, a Windows folder such as `/mnt/c/Users/you/OneDrive/ai-office` works too.

## What is kept

```bash
ai-office backup keep spread
```

- `spread`, the default: one for each of the last 7 days and the last 12 months, and one for each year.
- `last 7`: the newest seven.
- `custom --days 14 --months 6`: your own numbers. What you don't name isn't kept.

An old one goes only after a new one was made and checked. The office removes only backups that it made itself.

## What is in one

The database, with your projects, conversations, routines and what the office remembers of you. Also the settings, backends, positions, playbooks, message templates and benchmark results.

**Not in one, so keep these yourself:**

- **Your API keys and sign-ins.** Keep the keys in a password manager, such as [KeePass](https://keepass.info/). `ai-office backup check` names the ones that a backup lacks.
- **The folders of your projects.** Back those up as your other files. `ai-office backup check` lists them.
- Save points, the log and downloaded models.

A backup isn't encrypted, and whoever can open it can read your conversations. When it leaves the house, use an encrypted disk or drive. Requests to connections from before version 0.8.0 can hold the whole address of the service. If you had put a key in that address, replace the key.

## Make one now, or look in one

```bash
ai-office backup make
```

```bash
ai-office backup list
```

```bash
ai-office backup check ai-office-3f9a00aa-2026-12-30T214500Z.db.gz
```

## Restore one

On the office's own computer. Stop the office first:

```bash
ai-office stop
```

```bash
ai-office backup restore ai-office-3f9a00aa-2026-12-30T214500Z.db.gz
```

If the office runs as a service, stop that instead: `systemctl --user stop ai-office.service ai-office-web.service`.

It reads the whole backup before it changes anything, and asks you to confirm. Before that it names what to look at:

- settings that open the office further than now, let more be spent, or have web searches go to another service;
- positions that may do more than now, such as with more tools or the internet, and connections that are new or have more tools on;
- models at another address than now, or newly marked as private;
- the folders its projects work in, and those that a new project couldn't have, with the reason;
- the folder for backups in it, if you have none now. If you have one, that stays, as does the folder of the log.

If something there isn't yours, say no. When the file changes before your yes, nothing is restored. On a new computer it names all of these, as there is nothing to compare with.

Then the office starts. Without a service the web UI doesn't: `ai-office start --web` starts that again.

A service of your own user is started again too, with its web UI. With a service of the whole system, start that yourself afterwards: `ai-office stop`, then `sudo systemctl start ai-office.service ai-office-web.service`.

**On a new computer**, [install the office](../../README.md#quick-start) first, in the version of the backup or a newer one. Then give the backup's whole path, such as `/mnt/backup/ai-office/ai-office-….db.gz`.

When the office's folder has the same path there, such as with the same user name, the earlier backups count as its own, and older ones go as [you chose](#what-is-kept). So don't let the office on the old computer go on with the same folder for backups: each would remove those of the other. With another path they count as those of another office, which leaves them alone. Then delete the ones you no longer need yourself.

### What to do after it

No project or routine goes on by itself. The office puts a list of what to look at in your inbox:

- **Enter the keys** that are missing, and sign in with Google again. A key that is still there is used only for the address it was given for.
- **Sign in again** on your other devices, with a new token. If they reached the office directly, it now listens only on its own computer. Make a token with `ai-office token create --name <device> --scopes read,interact,approve`, then set `server.host` again ([more](../deployment.md)).
- **Look at the projects** that were at work or waited for your approval of their plan, and resume them. Their files may be newer than the backup. Move one whose folder is named as not allowed, or allow that folder in `workspace_roots`.
- **Allow your own network again** for the positions that need it: `ai-office position allow-network <id>`.
- **Resume the routines** you want.
- Tools of connections ask you first again. Text rules, and what the office remembers of you, are those of the day of the backup, also what you changed or removed since.
- The CEO now answers the messages that waited for it when the backup was made, also if it did so before. The list says how many.

### Go back

The office you had is set aside, in a folder `before-restore-…` in `~/.ai-office`. If the office doesn't start with the backup, it comes back by itself. To go back later:

```bash
ai-office stop
```

```bash
ai-office backup restore --undo
```

```bash
ai-office start --web
```

This also finishes a restore that was cut off, such as by a power cut. The set-aside folder holds your keys, so delete it once all is well. After that you can't go back any more.

## Before an upgrade

When a new version has to change the database, the office first makes a copy of it by itself, also with backups off. It is no backup, as it is on the same disk. The copy stays there until the next upgrade, in the size the database had. With 0.8.0 most databases become much smaller, so for a while the copy can be far larger than the database itself. [How to go back to the older version](../operations.md#upgrading).
