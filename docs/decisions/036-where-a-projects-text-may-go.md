# ADR-036: Where a Project's Text May Go

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-12-30

## Context

The office can use models on your own computer and those of a provider, side by side. A
project's text goes to every model that works on it: a worker's, the CEO's, and those that
summarize or draft. So one worker on a provider's model is enough for a contract or
somebody's medical file to leave the house. Phase 25 of
[docs/roadmap.md](../roadmap.md) asks for a rule per project.

Providers differ in what they do with it. Venice, for one, says of each model whether it is
*private* (it keeps nothing) or *anonymized* (it passes the text on without your name).

## Decision

**A project, a small job and a routine have one of three rules**

- *anywhere*, as it was; *private*: local models and those you marked private; *local*: only
  models on your computer or network. `privacy.text_rule` is what a new one gets.

**What a model is**

- Local, when the address of its backend is on this computer or network. The models that
  Ollama runs on its own servers, whose names end in `cloud`, are not.
- Private, when you marked it so in its backend's settings. The office can fill that in from
  what Venice lists, when you ask. It takes the provider's word, and says so. The marks go
  when the backend gets the address of another server.

**The check is where the call is made**

- Every model call goes through one place, which knows the project and the model. It asks
  before each request, also between the steps of a turn. So no setting, moved worker or
  changed address gets around it.
- Creating a project, approving a team, hiring and moving a worker ask the same earlier, to
  say what to do instead.
- Where a position's own model isn't allowed and nobody chose one, the CEO's is taken if that
  is. Summaries and drafts fall back on the worker's, the lead's or the CEO's model, or are
  left out.
- A project whose worker may not go on is paused, with a message on who and what to do. A
  stricter rule is never refused: it holds at once, and the project waits.
- A CEO that may not read a project answers no questions about it, and isn't told that
  project's name when you ask how everything is going.
- Drafts of lessons and facts that you haven't approved stay the text of their project.

## Consequences

**What it doesn't do**

- It is about models. Web searches, pages and connections have their own switch per project
  (ADR-033), as what workers look up there can hold a project's text too.
- A server on your network that passes text on to a provider, such as a proxy, looks local.
- What was sent before a rule was made stricter can't be taken back.
- A lesson or fact that you approve is the office's, and goes to the models of every project
  that gets it.

**Accepted**

- A project keeps waiting while no allowed model is there, rather than using another.
