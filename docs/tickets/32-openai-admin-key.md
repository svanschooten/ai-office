# An admin key for OpenAI, next to the normal one

Phase 32. [Roadmap](../roadmap.md)

**What you spent at OpenAI,** with two keys for that backend (2026-12-31): the normal
API key that calls the models, and an optional admin key that only reads the costs. They
have to be two: [an admin key](https://developers.openai.com/api/docs/guides/admin-apis)
"cannot be used for non-administration endpoints", so it can't call models.

This replaces, for OpenAI, what was decided with what credit is left, in phase 29: that there
is no place to give such a key. For Anthropic that stays: the office links to its page.

## Research first

Try it with a real admin key before anything is built: whether it works at all is not known. The
owner makes the key, and withdraws it after the trial.

What OpenAI's guides didn't say on 2026-12-31. Write the answers here before building:

- Whether anything tells what is left. The guide names no balance, only
  spend limits and alerts. If not, the office shows what was spent this month and, when a
  spend limit is set and can be read, how much of it is left. It never calls that credit.
- What the [costs](https://developers.openai.com/api/reference/resources/organization/subresources/audit_logs/methods/get_costs)
  return, how old they are, and whether they can be limited to one project or key.
- Whether an admin key can be made that only reads. The guides name no such choice, and
  such a key can also manage users, projects and API keys. If a normal key with the right
  to read usage is enough, use that instead.
- Who can make one: by the table of permissions, the owner of the organization.

If it turns out that the costs tell too little for a key that can do so much, say so here
and ask the owner before building.

## Then build

- The CLI first, then the skill, the web UI and the building.
- The admin key is optional, and without it nothing changes. It is kept like the other keys:
  never shown again, never in a backup or log, and it can be withdrawn.
- The office uses it only to read costs, only at OpenAI's own address, and never gives it to
  a model, a worker or a sandbox. A test proves that, and that calls to models never use it.
- Where you give it, it says what such a key can do, with a link to the page to make one.
- The two keys can't be swapped by accident: the office tries each when you give it, and says
  which field it belongs in.
- The threat model and the guide on credit name the key.
