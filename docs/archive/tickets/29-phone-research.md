# Research: as easy as Claude Code on a phone

Phase 29. [Roadmap](../../roadmap.md)

**Research: [as easy as Claude Code on a phone](#design).**
Files and images with what you type, and steering the office from Claude Code. It ends
with a design, and with what goes in which release.

## Design

Researched 2026-12-30, in the code and in current documentation; nothing was built or measured.
The web UI doesn't replace Claude Code: both are on your phone, side by side.

Decided by the owner (2026-12-30): 0.8.0 gets only [the web UI on your phone](29-phone-app.md), with
its notifications. Files and images with what you type come in 0.9.0, once the owner has seen this
design.

|                                     | Outcome                                                          |
| ----------------------------------- | ---------------------------------------------------------------- |
| Files and photos with what you type | Build: the CLI first, then the web UI, then Android's share menu |
| Talking to it                       | Build nothing: the keyboard's microphone does it                 |
| Steering from Claude Code           | Works now. Improve the skill for a phone; no MCP server          |

### Files and images with what you type

**What you do.** `--attach <file>`, more than once if you like, with a new project, a small job,
an answer, a message about a project, and a change you ask for. In the web UI a button takes
files, photos or the camera. A routine, and a message without a project, take none.

**Where they are kept.** In the project's folder, in `.ai-office/attachments/`, with a folder per
project or job, as jobs can share one.

- Workers read only the project's folder, so `read_file` and the sandbox work as they are. The
  office adds the paths to your text. Workers can't change the files, as with their notes.
- They stay out of save points and out of the [commits](../../decisions/035-your-own-git.md) the
  office makes: a photo of yours shouldn't end up in a repository. What belongs in the result, such
  as a logo, a worker copies.
- The office's own folder was the other choice. Workers can't read there, so each would need a
  copy or a new way in.

**How they get there.** JSON requests stay at 256 kB. A file goes first, as plain bytes, to an
address of its own, and what you send then names it. It waits in the office's own folder, since a
new project has none yet. One that isn't used is deleted after a day.

**What it takes.** Text, and PNG, JPEG, GIF or WebP, by the first bytes and not the name.

- At most 10 files at a time and 10 MB each, which is the most `read_file` reads.
- An image that is [too large to look at](../../../SCHEMAS.md#images), above 3,750 kB or 8,000 pixels
  a side, is refused at once and not when a worker opens it.
- The web UI makes a photo smaller first, to 2,000 pixels on its long side. That also takes out
  where it was taken. The CLI sends a file as it is, and says so.
- No PDF or Office file yet: `read_file` would show a worker gibberish. It says so.

**What the CEO gets.** Now it gets only your text. With this, in the analysis of a project:

- the name, kind and size of each file, and the start of each text: 10 kB of one, 30 kB together;
- the images, at most 5, if [its model can see them](../../../SCHEMAS.md#images);
- otherwise that there are images it can't see: it shouldn't guess or ask what is in them, but
  plan for a worker who can see them. The page says so before you send, and also when no model of
  the office can. Having another model describe them is left out: that is one more call, and its
  mistakes become the plan.

What is in a file is marked as [material](../../decisions/024-marking-untrusted-content.md). The CEO's
instructions don't have the line about that yet, as it read no files. The project's
[rule for its text](../../decisions/036-where-a-projects-text-may-go.md) holds for files too, since it
is checked at each call. The page says which models may get them.

**What it costs.** Keeping them, nothing. A photo of 2000 x 1500 pixels is
[3,888 tokens](https://platform.claude.com/docs/en/build-with-claude/vision#evaluate-image-size) on
current Claude models: about $0.016 on Opus 5.6 and $0.0004 on Haiku 5.5, each time it is sent, so
with every step while it is in the prompt. On a local model it takes room in its context.

**When they are deleted.** With the project, or earlier one by one. Archiving keeps them. As they
are in no save point, they are then gone from the office; a provider that was sent one has its own
rules.

**Android's share menu.** _Share > AI.Office_ on a photo opens a page that asks what it is for.

- Chrome on Android has it, for [an installed app](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/share_target);
  an iPhone [hasn't](https://github.com/mdn/browser-compat-data/blob/main/manifests/webapp/share_target.json).
  So it comes after [the web UI on your phone](29-phone-app.md).
- Files come in through the page's
  [service worker](https://developer.chrome.com/docs/capabilities/web-apis/web-share-target). It
  passes them straight to the office, so nothing stays on the phone. When you aren't signed in or
  the office is off, it says so and you share again.

### Talking to it

|                           | Where your voice goes                                                                                                                                                                                                  | On your phone and PC                                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| The keyboard's microphone | Depends on the keyboard, phone and language. Google's [advanced voice typing](https://support.google.com/gboard/answer/11197787) keeps the text on the phone, on a Pixel 6 or later, in six languages; Dutch isn't one | Works now, in every text field                                                                                                        |
| The browser's own         | [May go to a server](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API)                                                                                                         | It can be kept on the device in Chrome on a computer, [not on Android](https://caniuse.com/mdn-api_speechrecognition_processlocally)  |
| A small model on the PC   | Stays at home                                                                                                                                                                                                          | [Whisper small](https://github.com/ggml-org/whisper.cpp#memory-usage) takes about 850 MB of memory and runs without the graphics card |

- **Nothing now.** The browser's own is no better than the keyboard on privacy, and is one more
  thing to keep working.
- **If it isn't enough,** the model on the PC is [the one to build](../../tickets/later-talking.md). On the
  processor, as the card's 8 GB are for your models. The library that the office already uses for
  its wiki search [runs such models](https://huggingface.co/docs/transformers.js/index) too, so it
  may need no other program. How fast and how good it is on your PC has to be tried first.
- Claude Code is no example of keeping it at home: its dictation in the terminal
  [sends your voice to Anthropic](https://code.claude.com/docs/en/voice-dictation).

### Steering the office from Claude Code

**It works now.** Claude Code runs on the PC with
[the skill and a token of its own](../../assistants.md), and
[Remote Control](https://code.claude.com/docs/en/remote-control) puts that session in the Claude
app. It needs a Claude subscription, only connects outwards, and can notify your phone. Three things
are missing:

- **Deciding on a phone.** The skill gives you a command for your own terminal, and there you have
  none. It should give you the page of the web UI where you decide, at the address your phone
  reaches. The office has a setting for the names it answers to, but none for that address.
- **Your text goes to Anthropic.** What the session reads of a project goes to Claude, and with
  Remote Control the conversation is
  [kept on Anthropic's servers](https://code.claude.com/docs/en/remote-control). The rule _local_ or
  _private_ of a project doesn't stop that: it is about the office's own calls. The guide and the
  skill should say so, and the skill should ask before it reads such a project.
- **Photos.** A file you attach there is saved on the PC, so the skill can pass it on with
  `--attach`. A photo goes to Claude directly, and the documentation names no file of it. To pass on
  a photo, use the web UI, or try whether attaching it as a file works.

**The office as an MCP server: not now.**

|                          | The skill and the command                                                                                                              | An MCP server on the PC                                                                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What it can do           | All that the CLI can                                                                                                                   | What we make again as tools                                                                                                                                                      |
| Asking you first         | The token refuses. A [rule for the command](https://code.claude.com/docs/en/permissions) asks, but another way of writing it gets past | A tool can be marked so that Claude Code [always asks you](https://code.claude.com/docs/en/mcp#require-approval-for-a-specific-tool), on your phone too                          |
| A wall                   | No: it may be able to read your `admin` token                                                                                          | No, for the same reason                                                                                                                                                          |
| Other programs           | Those with a terminal                                                                                                                  | Also those without one, such as Claude Desktop                                                                                                                                   |
| The Claude app by itself | No                                                                                                                                     | No: a connector has to be [open to the internet](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), which the office never is |

The question that can't be skipped is the one real gain, and the page of the web UI gives the same:
you decide, signed in as yourself. An MCP server is one more client to keep working. It is worth it
once you use a program that has no terminal.

Whatever the way, what is yours to decide stays yours: another model may show you a plan, a budget
or a question, and never approves one by itself.
