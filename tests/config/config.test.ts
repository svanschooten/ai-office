import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'yaml';
import {
  BackendsStore,
  ensureHome,
  loadOfficeConfig,
  loadPositions,
  packageRoot,
} from '../../src/config';

describe('office config', () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-home-'));
    fs.rmSync(home, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('copies the bundled defaults into a new home folder', () => {
    ensureHome(home);
    expect(fs.existsSync(path.join(home, 'config', 'config.yaml'))).toBe(true);
    expect(fs.existsSync(path.join(home, 'positions', 'ceo.yaml'))).toBe(true);
    expect(fs.existsSync(path.join(home, 'log'))).toBe(true);
  });

  it('never overwrites an existing home folder', () => {
    fs.mkdirSync(path.join(home, 'config'), { recursive: true });
    fs.writeFileSync(path.join(home, 'config', 'config.yaml'), 'custom: 1');
    ensureHome(home);
    expect(
      fs.readFileSync(path.join(home, 'config', 'config.yaml'), 'utf8')
    ).toBe('custom: 1');
    expect(fs.existsSync(path.join(home, 'config', 'backends.yaml'))).toBe(
      false
    );
  });

  it('loads a typed config from the home folder only', () => {
    const config = loadOfficeConfig({ home, env: {} });
    expect(config.paths.home).toBe(home);
    expect(config.paths.configFile).toBe(
      path.join(home, 'config', 'config.yaml')
    );
    expect(config.paths.dataDir).toBe(home);
    expect(config.paths.namesFile).toBe(path.join(home, 'config', 'names.txt'));
    expect(config.ceo.id).toBe('ceo');
    expect(config.positions.get('coder')?.id).toBe('coder');
    expect(config.positions.get('ceo')).toBeUndefined();
    expect(config.server).toMatchObject({ port: 5300, host: '127.0.0.1' });
    expect(config.paths.positionsDir.startsWith(packageRoot())).toBe(false);
  });

  it('reads the port from AI_OFFICE_PORT and rejects bad values', () => {
    expect(
      loadOfficeConfig({ home, env: { AI_OFFICE_PORT: '6000' } }).server.port
    ).toBe(6000);
    expect(() =>
      loadOfficeConfig({ home, env: { AI_OFFICE_PORT: 'abc' } })
    ).toThrow('AI_OFFICE_PORT');
  });

  it('fails when the home folder has no config and may not be initialized', () => {
    expect(() =>
      loadOfficeConfig({ home, env: {}, initialize: false })
    ).toThrow('Configuration file not found');
  });

  it('skips invalid position templates', () => {
    const dir = path.join(home, 'positions');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'broken.yaml'), 'id: 1');
    fs.copyFileSync(
      path.join(packageRoot(), 'positions', 'coder.yaml'),
      path.join(dir, 'coder.yaml')
    );
    const catalog = loadPositions(dir);
    expect(catalog.list().map(p => p.id)).toEqual(['coder']);
    expect(() => catalog.require('broken')).toThrow('Position');
  });
});

describe('BackendsStore', () => {
  let file: string;

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-backends-'));
    file = path.join(dir, 'backends.yaml');
  });

  afterEach(() => {
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  });

  const store = () =>
    new BackendsStore(
      {
        backends: {
          local: { type: 'ollama', url: 'http://localhost:11434', timeout: 1 },
        },
      },
      file
    );

  it('adds and writes through, keeping secrets out of the result', () => {
    const s = store();
    const added = s.add('cloud', { type: 'openai', api_key: 'sk-secret' });
    expect(JSON.stringify(added)).not.toContain('sk-secret');
    expect(s.get('cloud')?.api_key).toBe('sk-secret');
    const saved = yaml.parse(fs.readFileSync(file, 'utf8'));
    expect(Object.keys(saved.backends)).toEqual(['local', 'cloud']);
  });

  it('rejects duplicates and unknown backends', () => {
    const s = store();
    expect(() => s.add('local', { type: 'ollama' })).toThrow('already exists');
    expect(() => s.update('nope', {})).toThrow('not found');
  });

  it('removes a field on null and validates the result', () => {
    const s = store();
    s.update('local', { api_key: 'k' });
    s.update('local', { api_key: null });
    expect(s.get('local')?.api_key).toBeUndefined();
    expect(() => s.update('local', { type: 'bogus' })).toThrow();
    expect(s.get('local')?.type).toBe('ollama');
  });
});

describe('BackendsStore secrets', () => {
  it('never returns API keys from any call', () => {
    const SECRET = 'sk-super-secret-value';
    const s = new BackendsStore({
      backends: { openai: { type: 'openai', api_key: SECRET, timeout: 1 } },
    });
    const responses = [
      s.listRedacted(),
      s.getRedacted('openai'),
      s.add('other', { type: 'anthropic', api_key: SECRET }),
      s.update('openai', { url: 'https://example.com' }),
    ];
    for (const r of responses) {
      expect(JSON.stringify(r)).not.toContain(SECRET);
    }
    expect(s.listRedacted()[0]).toMatchObject({
      id: 'openai',
      has_api_key: true,
      api_key_source: 'literal',
    });
  });

  it('drops unknown fields on update', () => {
    const s = new BackendsStore({
      backends: { openai: { type: 'openai', api_key: 'k', timeout: 1 } },
    });
    s.update('openai', { api_key_env: 'OPENAI_API_KEY', bogus: 'x' });
    expect(s.get('openai')).not.toHaveProperty('bogus');
    expect(s.get('openai')).toMatchObject({ api_key_env: 'OPENAI_API_KEY' });
  });
});
