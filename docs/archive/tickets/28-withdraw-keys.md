# Change or withdraw a key or token

Phase 28. [Roadmap](../../roadmap.md)

Changing or withdrawing a key or token: tested for each kind, and documented.

## Decided

- A change counts from the next request. A request that is already sent finishes with the old key: the office can't take it back.
- A worker in the middle of its turn goes on, with the new key. When the old one is refused after the change, that is no reason to pause anyone.
- A key changed in `secrets.yaml` by hand counts as one changed with a command. While the file is broken, the last good keys stay in use, and the inbox says so.
- Without a key of its own, a backend of Anthropic or OpenAI at its usual address still takes `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`, as before. The office now shows it.
- The scopes of a token don't change: make a new token and revoke the old one.
- Withdrawing at Google happens unless another connection uses the same Google project, as it would lose its sign-in too.
- These need a restart: the value of an environment variable, the CLI's own token, the TLS key and the variables of the sandbox.
