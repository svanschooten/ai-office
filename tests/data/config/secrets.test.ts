import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  apiKeySource,
  redactBackend,
  resolveApiKey,
} from '../../../src/data/config/secrets';
import { saveBackendsConfig } from '../../../src/data/config/loader';
import { BackendSchema } from '../../../src/data/config/schemas';

describe('secrets', () => {
  it('prefers the environment variable over a literal key', () => {
    const env = { MY_KEY: 'from-env' };
    expect(resolveApiKey({ api_key_env: 'MY_KEY', api_key: 'lit' }, env)).toBe(
      'from-env'
    );
    expect(resolveApiKey({ api_key_env: 'MISSING', api_key: 'lit' }, env)).toBe(
      'lit'
    );
    expect(resolveApiKey({}, env)).toBeUndefined();
  });

  it('reports where the key comes from', () => {
    const env = { MY_KEY: 'x' };
    expect(apiKeySource({ api_key_env: 'MY_KEY' }, env)).toBe('env');
    expect(apiKeySource({ api_key: 'lit' }, env)).toBe('literal');
    expect(apiKeySource({}, env)).toBe('none');
  });

  it('redacts the key but keeps the env var name', () => {
    const out = redactBackend(
      'o',
      { type: 'openai', api_key: 'secret', api_key_env: 'OPENAI_API_KEY' },
      {}
    );
    expect(out).not.toHaveProperty('api_key');
    expect(JSON.stringify(out)).not.toContain('secret');
    expect(out).toMatchObject({
      id: 'o',
      api_key_env: 'OPENAI_API_KEY',
      has_api_key: true,
    });
  });

  it('reports a literal key that the env var overrides', () => {
    const out = redactBackend(
      'o',
      { type: 'openai', api_key: 'old', api_key_env: 'K' },
      { K: 'new' }
    );
    expect(out).toMatchObject({
      api_key_source: 'env',
      literal_api_key_stored: true,
    });
  });

  it('validates api_key_env as a variable name', () => {
    expect(() =>
      BackendSchema.parse({ type: 'openai', api_key_env: 'not valid' })
    ).toThrow();
    expect(
      BackendSchema.parse({ type: 'openai', api_key_env: 'OPENAI_API_KEY' })
    ).toBeDefined();
  });

  describe('saveBackendsConfig', () => {
    let dir: string;
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('writes backends.yaml with 0600 permissions, also when it exists', () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-secrets-'));
      const file = path.join(dir, 'backends.yaml');
      fs.writeFileSync(file, 'old', { mode: 0o644 });
      saveBackendsConfig(file, {
        backends: { o: BackendSchema.parse({ type: 'openai', api_key: 'k' }) },
      });
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      // written by rename: no temp files left behind
      expect(fs.readdirSync(dir)).toEqual(['backends.yaml']);
    });
  });
});
