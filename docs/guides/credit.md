# What credit is left

How much you have left at the provider of a backend. [Running the daemon](../operations.md)

```bash
ai-office backend credit          # every backend
ai-office backend credit venice   # one; --now reads it again at once
```

**Settings, Backends** in the web UI and the racks in the engine room of the building show it too.

| Provider | What the office can tell |
|---|---|
| Venice | What is left, with the key you gave |
| OpenRouter | What is left, with an ordinary key. For an organization, one of its admins must have made the key |
| Anthropic, OpenAI | Nothing: they don't tell it. The office links to the page where you see it |
| On your own computer or network | It uses no credit |

- The office asks only while you look, at most every 5 minutes. `--now` or the button asks at once.
- When a provider can't be reached, you see the last amount and how old it is.
- To stop work before the credit is gone, set a [budget](../../SCHEMAS.md#budgets).
