# What credit is left, per backend

Phase 29. [Roadmap](../../roadmap.md)

**What credit is left,** per backend in the CLI, the web UI and the building
(2026-12-30). Read again every 5 minutes while you look, with a button to do it now.
Three cases, each said where the amount would stand:

- The provider tells: the amount, and when it was read. Venice does with the key the
  office has.
- It would with another key or more rights: why, and how to change that if you want to,
  with links. Such a key can often do more than call models, so the office says what
  it could do, and never asks for one it doesn't need. To find out for Anthropic,
  whose reports of cost need an admin key, and for OpenAI.
- It doesn't tell at all, or the model runs on your own computer: a short why.

## What the providers tell

From their own documentation, read on 2026-12-30. Nothing was tried with a real key.

| Provider | What is left | With which key |
| --- | --- | --- |
| Venice | Yes: dollars, DIEM and the plan's credits, from [`GET /api_keys/rate_limits`](https://docs.venice.ai/api-reference/endpoint/api_keys/rate_limits) | [Any key, and it costs nothing](https://docs.venice.ai/guides/getting-started/generating-api-key). [`GET /billing/balance`](https://docs.venice.ai/api-reference/endpoint/billing/balance) wants an admin key, so the office doesn't use it |
| OpenRouter | Yes: bought less used, from [`GET /credits`](https://openrouter.ai/docs/api-reference/credits/get-credits) | An ordinary key. For an organization, one that an admin made, or a [management key](https://openrouter.ai/docs/guides/overview/auth/management-api-keys), which can also manage keys and members |
| Anthropic | No way found. The [cost reports](https://platform.claude.com/docs/en/manage-claude/usage-cost-api) tell what was spent, per day | An [admin key](https://platform.claude.com/docs/en/manage-claude/admin-api-keys), which can also manage members, workspaces and API keys, has no rights to choose, and can't call models. An account without an organization can't make one |
| OpenAI | No way found. The [costs](https://developers.openai.com/api/reference/resources/organization/subresources/audit_logs/methods/get_costs) tell what was spent | An [admin key](https://developers.openai.com/api/docs/guides/admin-apis), which can also manage users, projects and API keys, and can't call models |

Venice also sends the balance in [headers](https://docs.venice.ai/api-reference/api-spec) with
each answer of a model, but that is the amount before the call, and only comes when somebody works.

## What was decided

- The office asks Venice and OpenRouter, known by the host of the backend's address, with the
  key of that backend, and follows no redirect. Of any other address it says that it knows no
  way to ask. Another provider is a few lines in `credit.ts`.
- For Anthropic and OpenAI it asks nothing. It says what an admin key would tell and could do,
  with a link to the page where you see your credit. There is no place to give such a key.
- The daemon keeps the last reading in memory, so a restart forgets it. It reads only when
  somebody asks and the last try is 5 minutes old, and all who look share that one request.
  The button reads at once, but not twice within 10 seconds.
- A reading gets 10 seconds. After 3, whoever looks gets the last amount, with its age.
- `ai-office backend credit [id]`, with `--now` as the button and `--watch` to go on looking.
