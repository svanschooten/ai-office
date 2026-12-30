# Research: as easy as Claude Code on a phone

Phase 29. [Roadmap](../roadmap.md)

**Research: [as easy as Claude Code on a phone](#design).**
Files and images with what you type, and steering the office from Claude Code. It ends
with a design, and with what goes in which release.

## Design

To research (2026-12-30). The web UI doesn't replace Claude Code: both are on your phone, side
by side, and a Claude backend can do the work of the office. What Claude Code does well on a
phone is worth learning from: talking to it, and giving it files and photos as an example.

**Files and images with what you type:** for a new project or small job, an answer, a
message, and a change you ask for.

- Workers can [see images](../../SCHEMAS.md#images) and read files already, but only those in the
  project's folder. The CEO reads none, so it asks about what is in them.
- To find out: where they are kept, in the project's folder or the office's own; what the CEO
  gets of them, on a model that can't see images too; how large they may be, as the API takes
  256 kB now; what they cost; and when they are deleted.
- What is in them is material and never an instruction, as with any file, and it goes to the
  models of the project. The page says so.
- In the CLI first, such as `--attach`, then in the web UI: from files, photos or the camera.
  Installed on Android, the web UI can also be in the phone's
  [share menu](https://developer.mozilla.org/en-US/docs/Web/Manifest/Reference/share_target).

**Talking to it.** The microphone on the phone's keyboard works in every text field already. A
button of our own comes later, if that isn't enough. To compare: the
[browser's own](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally),
which may send your voice to a service unless it can be kept on the device, and a small model on
your PC. It fills in the text, and you send it.

**Steering the office from Claude Code,** while you watch it in the web UI.

- This can be done now: a Claude Code session on the PC uses the `ai-office` command with
  [the skill](../../skills/ai-office/SKILL.md), and you talk to that session from your phone.
- To find out: what the office as an MCP server on the PC adds to that. It would be for Claude
  Code and other programs on the same PC.
- The Claude app can't reach it by itself: a connector there has to be
  [open to the internet](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp),
  which the office never is.
- Whatever the way, what is yours to decide stays yours: another model may show you a plan, a
  budget or a question, and never approves one by itself.
