/** Plain messages when a setting names a backend that isn't set up. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { createOffice } from '../src/composition';
import { diagnose } from '../src/doctor';
import { OfficeDatabase } from '../src/store/office-database';
import { ExecutionService } from '../src/runtime/execution/service';
import { stubEmbedder } from '../../../tests/helpers/office';
import {
  missingBackendMessage,
  namedBySettings,
} from '../src/runtime/backends/missing-backend';

describe('missing backend at start', () => {
  let home: string;
  let config: OfficeConfig;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-missing-'));
    fs.rmSync(home, { recursive: true });
    config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
  });

  const build = () =>
    createOffice(config, {
      database: new OfficeDatabase(':memory:'),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
    });

  const failure = async (): Promise<string> => {
    const app = build();
    try {
      return await app.start().then(
        () => '',
        (error: Error) => error.message
      );
    } finally {
      await app.stop().catch(() => undefined);
    }
  };

  it('names default_backend in config.yaml and the backends there are', async () => {
    config.global.default_backend = 'lmstudio';
    config.backends.remove('lmstudio');

    const message = await failure();

    expect(message).toContain(
      "The office can't start: the backend `lmstudio` isn't set up."
    );
    expect(message).toContain('default_backend in config.yaml names it.');
    expect(message).toContain('backend in ceo.yaml names it.');
    expect(message).toContain('No backends are set up yet.');
    expect(message).toContain('To fix it, add a backend');
  });

  it('says when no backend is set up at all', async () => {
    config.backends.remove('lmstudio');

    const message = await failure();

    expect(message).toContain('No backends are set up yet.');
    expect(message).toContain('backend in ceo.yaml names it.');
    expect(message).toContain('`ai-office backend add`');
  });

  it('lists the other backends when there are some', async () => {
    config.backends.add('ollama', { type: 'ollama' });
    config.backends.remove('lmstudio');

    const message = await failure();

    expect(message).toContain('The only backend set up is `ollama`.');
    // Every place has to be changed, or startup still stops on ceo.yaml
    const fix = message.split('\n').pop() ?? '';
    expect(fix).toContain('default_backend in config.yaml');
    expect(fix).toContain('backend in ceo.yaml');
    expect(fix).toContain('position files');
    expect(fix).toContain('at another backend');
    expect(fix).toContain(
      'add `lmstudio` again with `ai-office backend add lmstudio --type <type>`.'
    );
  });

  it('still starts a healthy configuration', async () => {
    const app = build();
    try {
      await app.start();
      expect(app.ceo.getStatus().isActive).toBe(true);
    } finally {
      await app.stop();
    }
  });

  it('warns, and still starts, for settings that only fail when used', async () => {
    const warned = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    config.global.default_backend = 'gone';
    config.global.context.summary_backend = 'gone';
    config.global.lessons.backend = 'gone';
    config.global.memory.backend = 'gone';

    const app = build();
    try {
      await app.start();
      expect(app.ceo.getStatus().isActive).toBe(true);
    } finally {
      await app.stop();
    }
    const said = warned.mock.calls.map(call => String(call[0])).join('\n');
    expect(said).toContain(
      "The backend `gone` isn't set up, so this setting doesn't work yet."
    );
    expect(said).toContain('default_backend in config.yaml names it.');
    expect(said).toContain('context.summary_backend in config.yaml names it.');
    expect(said).toContain('lessons.backend in config.yaml names it.');
    expect(said).toContain('memory.backend in config.yaml names it.');
    expect(said).toContain('The only backend set up is `lmstudio`.');
  });

  it('lets the doctor name default_backend, not a position', async () => {
    config.backends.add('ollama', { type: 'ollama' });
    config.backends.remove('lmstudio');

    const checks = await diagnose({ home, env: {} });
    const backend = checks.find(c => c.name === 'backend lmstudio');

    expect(backend?.status).toBe('warn');
    expect(backend?.message).toContain('default_backend in config.yaml');
    expect(backend?.message).not.toContain('Named by a position');
  });
});

describe('missingBackendMessage', () => {
  it('lists every setting that names the backend', () => {
    const message = missingBackendMessage(
      'cloud',
      [
        { setting: 'default_backend', file: 'config.yaml' },
        { setting: 'backend', file: 'ceo.yaml' },
      ],
      ['local'],
      true
    );
    expect(message).toBe(
      [
        "The office can't start: the backend `cloud` isn't set up.",
        'default_backend in config.yaml names it. backend in ceo.yaml names it.',
        'The only backend set up is `local`.',
        'To fix it, point default_backend in config.yaml and backend in ceo.yaml at another backend, or add `cloud` again with `ai-office backend add cloud --type <type>`.',
      ].join('\n')
    );
  });

  it('names every setting to change when no backend is set up', () => {
    const message = missingBackendMessage(
      'cloud',
      [
        { setting: 'default_backend', file: 'config.yaml' },
        { setting: 'backend', file: 'ceo.yaml' },
      ],
      [],
      true
    );
    expect(message).toContain('No backends are set up yet.');
    expect(message).toContain(
      'To fix it, add a backend with `ai-office backend add`, then set default_backend in config.yaml and backend in ceo.yaml to its name.'
    );
  });

  it('finds the settings and files that name a backend', () => {
    const config = {
      global: {
        default_backend: 'cloud',
        context: { summary_backend: 'cloud' },
        lessons: { backend: 'cloud' },
        memory: { backend: 'cloud' },
      },
      ceo: { backend: 'cloud' },
      positions: { templates: () => [] },
    } as unknown as OfficeConfig;
    expect(namedBySettings(config, 'cloud')).toEqual([
      { setting: 'default_backend', file: 'config.yaml' },
      { setting: 'context.summary_backend', file: 'config.yaml' },
      { setting: 'lessons.backend', file: 'config.yaml' },
      { setting: 'memory.backend', file: 'config.yaml' },
      { setting: 'backend', file: 'ceo.yaml' },
    ]);
  });
});
