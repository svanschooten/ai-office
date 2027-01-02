/** Plain messages when a setting names a backend that isn't set up. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  loadOfficeConfig,
  OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { packageRoot } from '@svanschooten/ai-office-core/config/defaults';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { createOffice } from '../src/composition';
import { diagnose } from '../src/doctor';
import { OfficeDatabase } from '../src/store/office-database';
import { ExecutionService } from '../src/runtime/execution/service';
import { stubEmbedder } from '../../../tests/helpers/office';
import { officeFrom08 } from '../../../tests/helpers/office-08';

describe('missing backend at start', () => {
  let home: string;
  let config: OfficeConfig;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-missing-'));
    fs.rmSync(home, { recursive: true });
    officeFrom08(home);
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

  it('says which file to change when the CEO has no backend', async () => {
    config.backends.add('ollama', { type: 'ollama' });
    config.backends.remove('lmstudio');
    const own = path.join(config.paths.positionsDir, 'ceo.yaml');

    const message = await failure();
    expect(message).toContain(`its CEO uses the backend "lmstudio"`);
    expect(message).toContain(
      `Set up in ${config.paths.backendsFile}: ollama.`
    );
    expect(message).toContain(`set backend and model in ${own}.`);
    // These need an office that runs
    expect(message).not.toContain('ai-office ');

    // Only the bundled one is there at first
    const [, bundled] = /copy it from (.*ceo\.yaml)\./.exec(message)!;
    fs.mkdirSync(path.dirname(own), { recursive: true });
    fs.copyFileSync(bundled!, own);
    expect(await failure()).not.toContain('copy it from');
  });

  it('says when no backend is set up at all', async () => {
    config.backends.remove('lmstudio');

    const message = await failure();
    expect(message).toContain(
      `There is no backend in ${config.paths.backendsFile}.`
    );
    expect(message).toContain('Put "lmstudio" back in that file.');
    expect(message).not.toContain('ceo.yaml');
    const [, examples] = /file\. (.*) has examples/.exec(message)!;
    expect(fs.existsSync(examples!)).toBe(true);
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
    const said = warned.mock.calls.map(call => String(call[0]));
    expect(said.filter(line => line.includes('"gone"'))).toEqual([
      `The backend "gone" isn't set up, so what uses it will fail. It is named by context.summary_backend in config.yaml, lessons.backend in config.yaml, memory.backend in config.yaml. Add it with 'ai-office backend add gone --type <type>', or name another one there.`,
    ]);
  });

  it('lets the doctor name the settings, not each position', async () => {
    config.backends.add('ollama', { type: 'ollama' });
    config.backends.remove('lmstudio');

    const checks = await diagnose({ home, env: {} });
    const backend = checks.find(c => c.name === 'backend lmstudio');

    expect(backend?.status).toBe('warn');
    expect(backend?.message).toContain('context.summary_backend in');
    expect(backend?.message).toContain('backend in ceo.yaml');
  });
});

describe('a new office, and one from before 0.9.0', () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-new-'));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  /** Start an office on `home`, look at it, and stop it. */
  const started = async <T>(
    use: (
      app: ReturnType<typeof createOffice>,
      database: OfficeDatabase,
      config: OfficeConfig
    ) => Promise<T>
  ): Promise<T> => {
    const config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    const database = new OfficeDatabase(':memory:');
    const app = createOffice(config, {
      database,
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
    });
    try {
      await app.start();
      return await use(app, database, config);
    } finally {
      await app.stop();
    }
  };
  const asked = async (database: OfficeDatabase, key: string) =>
    (await database.messages.mailbox('user')).filter(
      m => m.metadata?.[key] === true
    );

  it('starts without a model, and asks for one', async () => {
    await started(async (app, database, config) => {
      expect(app.ceo.getStatus().ceo.backend).toBe('');
      await app.checkBackends();
      expect(await asked(database, 'connectProvider')).toHaveLength(1);
      expect(() => app.ceo.checkModel({ backend: '', id: '' })).toThrow(
        'No model is connected yet'
      );
      // Connected: the CEO can take it without a restart
      config.backends.add('ollama', { type: 'ollama' });
      app.ceo.moveTo('ollama', 'llama3');
      expect(app.ceo.getStatus().ceo.model).toBe('llama3');
    });
  });

  it('asks an older office whether the positions follow a moved CEO', async () => {
    officeFrom08(home);
    const ceo = path.join(home, 'positions', 'ceo.yaml');
    const notices = () =>
      started(async (_, database) => asked(database, 'followCeo'));
    expect(await notices()).toEqual([]);
    const own = fs.readFileSync(
      path.join(packageRoot(), 'positions', 'ceo.yaml'),
      'utf8'
    );
    fs.writeFileSync(ceo, `${own}\nbackend: lmstudio\nmodel: bigger\n`);
    expect(await notices()).toMatchObject([
      { subject: "Positions and the CEO's model" },
    ]);
  });

  it('asks nothing when every position has a file of its own', async () => {
    officeFrom08(home);
    const shipped = path.join(packageRoot(), 'positions');
    for (const file of fs.readdirSync(shipped)) {
      const source = fs.readFileSync(path.join(shipped, file), 'utf8');
      const [backend, model] =
        file === 'ceo.yaml'
          ? ['backend', 'model']
          : ['default_backend', 'default_model'];
      fs.writeFileSync(
        path.join(home, 'positions', file),
        `${source}\n${backend}: lmstudio\n${model}: bigger\n`
      );
    }
    expect(
      await started(async (_, database) => asked(database, 'followCeo'))
    ).toEqual([]);
    const checks = await diagnose({ home, env: {} });
    expect(checks.find(c => c.name === 'positions')).toBeUndefined();
  });
});
