# ADR-034: What the Office Remembers of You

[All decisions](../../DESIGN.md)

**Status:** Accepted
**Date:** 2026-12-30
**Depends on:** ADR-024, ADR-025, ADR-026

## Context

You tell each project the same things again: that you write British English, that you want no
extra packages, that you read results on a phone. A lesson (ADR-025) doesn't fit: it is for
one position and comes from a review. What is remembered of a person is also private, and it
goes to every model that works for you, some of them on other people's computers.

## Decision

**What is remembered**

- Short facts in your own words, for all your projects: at most 20, of 300 characters. Every
  agent reads them all each turn, so a long list costs money and makes a small model lose
  track.
- They are in the office's database, not in its settings or in a project's folder. What
  copies settings or a folder, such as a benchmark with your own configuration or a commit,
  doesn't take them along.
- You can read, change and remove each. The text of a removed fact is overwritten in the
  database file, and the event log says only that it changed, never what it said. This
  differs from lessons, whose text the log keeps. A backup you made before still has it.
- No agent has a tool to read or change them. Reading needs the scope `read`, changing
  `approve`, and a token limited to some projects can do neither.

**Who gets them**

- The CEO when it analyses a project, and each worker of a project or small job, its manager
  too. They come with the instructions, as they are your words and not material from outside
  (ADR-024), and are not stored with messages. A change counts from the next turn, also for
  workers hired before. A worker whose instructions can't be made again takes no turn, so a
  removed fact doesn't go out once more.
- What you say about a project goes first. The instructions also say not to put anything
  about you in files, messages or web searches unless the work asks for it. That is a
  request to a model, not a lock, and any tool that reaches the outside sends its arguments
  there, one that only reads too: don't have the office remember a password, or anything
  that may not leave your computer.
- You can leave a project out, when you create it or later. Its agents then get none.
- They go to whichever model does the work, hosted ones too, as the project's own text does.
  The rule per project on where its text may go will hold for them as well.

**What the office may propose**

- Off at first (`memory.propose`). When it is on, the office may draft a fact from what you
  typed yourself for a project: an answer, a reason to turn something down, a change you
  asked for. Never from files, the web or what agents wrote, as anyone could plant a fact
  there.
- So your words are taken where they come in, in the API, and the drafting model gets only
  those: not even the question you answered. An answer of just "yes" then teaches nothing,
  which is the price. Each draft has to quote you, or the office drops it, and you see that
  quote when you decide.
- It happens once, when the project or small job is completed, with the CEO's model unless
  you choose another: at most three drafts, and twenty that wait. What you typed is kept for
  it only while this is on, and erased after it, also when the drafting failed for good or
  you left the project out meanwhile. The project's own messages and documents still have it.
- Nothing is taken from a project you left out, or that came in with a token limited to some
  projects. The office can't tell who holds a token: a program that types with yours is you.
- A draft reaches no agent until you approve it. When you turn it down its text is erased,
  so the office can't know later that you did, and may propose it again when you type
  something like it for another project. The notice in your inbox doesn't have the text.

## Consequences

- Each turn is a little longer by the facts there are. Many providers keep the instructions
  cached, and a change to a fact makes them read those once more in full.
- What was made with a fact stays: a file, or an answer in which a worker repeated it.
- A run of a routine gets them like any project; a routine can't be left out by itself yet.

## Alternatives considered

- **A file in the settings, as for lessons.** Easy to edit by hand, but it goes wherever the
  settings go: into a copy you share, or a benchmark.
- **A search for the facts that fit** (embeddings). Not worth it for 20 lines, and what is
  left out is hard to see.
- **Let workers remember by themselves.** They would write down what a web page told them.
