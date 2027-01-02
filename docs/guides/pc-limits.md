# Keep your PC usable

Workers run code in sandboxes, and each may take 512 MB (`execution.memory_mb`). Two settings limit them together:

- `scheduler.max_sandboxes`: how many run at once. As many as `scheduler.max_parallel_turns` when unset.
- `scheduler.min_free_memory_mb`: how much memory stays free before another starts. 512 at first, and 0 turns it off.

Change them in the web UI under **Settings, Office**, or in `config.yaml`; they apply at once.

`ai-office status` says how many run and how many wait for room. Waiting for room is no fault: the work starts by itself, in order. If a lot waits, allow more sandboxes, or close other programs that take memory. One sandbox may always run. On a Mac free memory can't be read, so there only the number counts.

## With bubblewrap

With `execution.runner: bwrap`, systemd sets the limits on memory, processor and processes, without root. Your user's own systemd has to run for that. `ai-office status` says so when it can't; then 512 MB is only what the office counts with.

Look with `systemctl --user is-system-running`. If that can't connect:

- **In WSL,** put `systemd=true` under `[boot]` in `/etc/wsl.conf`, and run `wsl --shutdown` in Windows.
- **If it stopped,** run `sudo systemctl start user@$(id -u).service`. The office notices by itself.
- **On a server,** `sudo loginctl enable-linger $USER` keeps it running while you are signed out.
