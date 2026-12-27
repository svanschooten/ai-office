# @svanschooten/ai-office-core

The shared kernel of [AI.Office](https://github.com/svanschooten/ai-office), used by the daemon and the CLI. You will not usually install it yourself: `ai-office` brings it along.

## What it holds

- **The kernel** (`@svanschooten/ai-office-core`, `@svanschooten/ai-office-core/<module>`): types, errors, ids, paths and the path guard, messages and events, the lifecycle state machines (`@svanschooten/ai-office-core/lifecycle`), logging and template rendering. It does little I/O of its own.
- **The configuration** (`@svanschooten/ai-office-core/config`): loading `config.yaml`, `backends.yaml` and the positions from the office's home folder, their Zod schemas and the message templates.
- **The defaults** a new office starts from, copied to `~/.ai-office/` on first start:
  - `config/`: `config.yaml`, `backends.yaml` and the name pool `names.txt`
  - `positions/`: the built-in positions, such as `coder` and `researcher`
  - `templates/`: the messages the office sends, as Mustache templates

```ts
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';

const config = loadOfficeConfig();
console.log(config.paths.home);
```

Core is Node-only. Browser code uses [`@svanschooten/ai-office-contract`](https://www.npmjs.com/package/@svanschooten/ai-office-contract) instead.

## Boundaries

Core imports no other AI.Office package, and inside it the kernel does not import the configuration. ESLint enforces both. See [ARCHITECTURE.md](https://github.com/svanschooten/ai-office/blob/master/ARCHITECTURE.md#repository).

## License

MIT
