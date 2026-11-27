# Testing

| Command | What it runs | Needs |
|---|---|---|
| `npm test` | Unit and integration tests | Node |
| `npm run test:coverage` | The same, with coverage; `src/runtime` and `src/agents` must stay at 80% of lines or more | Node |
| `npm run test:e2e` | The built office as real processes, driven through the CLI and API, with a scripted model backend | Node, no network |
| `npm run test:smoke` | One small project with a real model | A model backend |

## End-to-end scenarios

`tests/e2e/harness.ts` starts a daemon in a temporary home. Every agent uses a `fake` backend that answers from the scenario files in `tests/e2e/scenarios/`; tests drive the office with the CLI and assert on the event log.

### The `fake` backend

Only `backends.yaml` can set one up, never the API: it reads and writes files you name.

```yaml
backends:
  scripted:
    type: fake
    script: /path/to/scenario.yaml
    record: /path/to/calls.jsonl # optional: every call it gets
```

The script is a list of rules; the first that fits a call answers it. A call no rule fits gets `default` (the text `Done.`). The script is read once, when the backend is first used.

```yaml
rules:
  - name: board                       # shows in the record
    agent: lead Project Manager       # regex on the system prompt
    match: now in the EXECUTION phase # regex on the message to answer
    after_tool: task_create           # instead: the step after this tool's result
    turn: 2                           # only the second call `agent` matches
    times: 1                          # answers at most once
    capture:                          # ${writer} in the reply; all must be found
      writer: "use '(worker-[a-z0-9-]+)'"
    reply:
      text: Working on it.            # or `object:` for structured output
      tools:
        - name: task_create
          args: { title: Write, description: Write., definition_of_done: Written., owner: "${writer}" }
      latency_ms: 100
      tokens: { input: 1000, output: 50 }
      error: { status: 429, retry_after: 1 } # fail instead of answering
default:
  text: Done.
```

A rule without `after_tool` never answers the step that follows a tool result.

## Smoke test

```bash
AI_OFFICE_SMOKE_MODEL=qwen2.5:14b npm run test:smoke
```

```bash
AI_OFFICE_SMOKE_TYPE=anthropic AI_OFFICE_SMOKE_API_KEY_ENV=ANTHROPIC_API_KEY AI_OFFICE_SMOKE_MODEL=claude-sonnet-4-5 npm run test:smoke
```

| Variable | Meaning | Default |
|---|---|---|
| `AI_OFFICE_SMOKE_MODEL` | The model every agent uses | required |
| `AI_OFFICE_SMOKE_TYPE` | Backend type | `ollama` |
| `AI_OFFICE_SMOKE_URL` | Backend URL (`openai-compatible` needs one) | the type's own |
| `AI_OFFICE_SMOKE_API_KEY_ENV` | Name of the variable holding the key | none |
| `AI_OFFICE_SMOKE_TOKENS` | The project's token budget | 1000000 |
| `AI_OFFICE_SMOKE_MINUTES` | How long each step may take | 30 |

It uses a temporary home, so your own office is not touched. Its context is kept short (3 mail messages and 1500 tokens of mail a turn, history entries cut at 2000 characters) and a turn stops after 8 steps, so that a small local model answers quickly and a confused one doesn't loop. Ollama's own context window is set on the Ollama server (`OLLAMA_CONTEXT_LENGTH`, or the app's settings), not by the office; about 8k tokens is enough for this project, and a much larger one makes a model on a CPU slow.
