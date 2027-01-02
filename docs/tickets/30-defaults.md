# What a new office starts with

Phase 30. [Roadmap](../roadmap.md)

**All positions follow the CEO's model unless you choose another** (2026-12-31). Now every position
that comes with the office names LM Studio and one model on it, as do the CEO, the office's default
backend and the summaries. Whoever connects Anthropic and moves the CEO there still hires teams that
look for LM Studio. The web UI already says that a position without a backend follows the CEO, but no
position that comes with the office is without one.

- **The positions name no backend and no model.** You can still choose one per position, in a team
  proposal and in your own copy.
- **One rule for who follows whom,** in one place: your choice for this hire, then the position, then
  the CEO. Today a proposal falls back on the CEO, and hiring on the office's default backend and a
  fixed model. Decide whether that default backend still has a use, or goes
  ([old ways](31-remove-old-ways.md)).
- **Summaries, lessons and memory** follow the CEO too when nothing is chosen. The office shows what
  that costs, as a small model is enough for those.
- **A new office has no backend until you connect one,** rather than an address where nothing may
  listen. The first start, the health check and the tutorial say what to do.
- **An office that exists keeps what it does.** After an upgrade no team may move from the PC to a
  cloud model by itself: that costs money, and sends text of your projects out. The office asks once,
  and says what would change.
- **Settings show where a model comes from:** "as the CEO", with its name, or your own choice.
- **The rest of what comes with the office,** looked at once: each setting, position, playbook and
  message, whether it suits somebody who starts today. Such as the log, which writes at `debug`.
- The benchmarks set the model of each position themselves; that has to keep working.

In the CLI first, then the web UI and the building.

## Decided

[ADR-040](../decisions/040-who-follows-whom.md), 2027-01-02.

- `default_backend` is no longer read. The field stays until the
  [old ways](31-remove-old-ways.md) go.
- What an older office ran on is in `kept_models` in `config.yaml`.
- What 0.8.0 did for an own position that named no backend, or half: every hire, through a
  proposal, a staff request or a small job, took what the position named and the CEO's for the
  rest (`ceo/context.ts`). The fall back on `default_backend`, `ollama` and `llama3` in
  `spawner.ts` was never reached, as its one caller always gave both. So those keep following
  the CEO, and an older office fills in half a choice as before.
- In a new office half a choice is refused, unless the CEO's own half agrees.
- A local worker's text doesn't go to a CEO elsewhere for summaries, lessons or facts.
- `backend connect lmstudio` and `ollama` set `max_concurrent: 2` and
  `max_tokens_per_call: 4096` on a new backend.
- `ai-office backend connect` gives a CEO without a model the one it connects. In the web UI
  its switch for that is on already.

## The rest of what ships, looked at once

Changed: the log is at `info`. Proposals, not changed:

| What | Now | Proposal |
|---|---|---|
| `features.require_plan_approval`, `require_team_approval`, `default_brave_mode` | No effect | Remove with the old ways |
| The CEO's `user_prompt_extension` | Security and code quality, and over-communicate | Ship it empty: it colours every office, also one that writes no code |
| `budgets.daily` | None | Keep none, and suggest one when a paid provider is connected |
| `lessons.enabled`, `memory.propose` | Off | Keep off: each costs model calls |
