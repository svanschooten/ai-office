import { describe, it, expect, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SecretStore } from '../../src/config/secret-store';
import { BackendsStore } from '../../src/config/backends';
import { loadBackendsConfig } from '../../src/config/loader';

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function folder() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-store-'));
  dirs.push(dir);
  return {
    secrets: path.join(dir, 'secrets.yaml'),
    backends: path.join(dir, 'backends.yaml'),
  };
}

const mode = (file: string) => fs.statSync(file).mode & 0o777;
const posix = process.platform !== 'win32';

describe('SecretStore', () => {
  it('keeps keys in a file only its user can read', () => {
    const files = folder();
    const store = new SecretStore(files.secrets);
    expect(store.backendKey('anthropic')).toBeUndefined();

    store.setBackendKey('anthropic', 'sk-ant-1');
    expect(store.backendKey('anthropic')).toBe('sk-ant-1');
    if (posix) expect(mode(files.secrets)).toBe(0o600);
    expect(new SecretStore(files.secrets).backendKey('anthropic')).toBe(
      'sk-ant-1'
    );
    expect(fs.readFileSync(files.secrets, 'utf8')).toContain(
      'Only your user can read this'
    );

    expect(store.removeBackendKey('anthropic')).toBe(true);
    expect(store.removeBackendKey('anthropic')).toBe(false);
    expect(new SecretStore(files.secrets).backendKey('anthropic')).toBe(
      undefined
    );
  });

  it('keeps the keys of search services apart from those of backends', () => {
    const files = folder();
    const store = new SecretStore(files.secrets);
    store.setBackendKey('brave', 'backend-key');
    store.setSearchKey('brave', 'search-key');
    const again = new SecretStore(files.secrets);
    expect(again.backendKey('brave')).toBe('backend-key');
    expect(again.searchKey('brave')).toBe('search-key');
    expect(again.searchKey('tavily')).toBeUndefined();

    expect(store.removeSearchKey('brave')).toBe(true);
    expect(store.removeSearchKey('brave')).toBe(false);
    expect(store.backendKey('brave')).toBe('backend-key');
  });

  it("keeps the office's key for push services beside the others", () => {
    const files = folder();
    const store = new SecretStore(files.secrets);
    store.setBackendKey('openai', 'sk-1');
    expect(store.webPushKey()).toBeUndefined();
    store.setWebPushKey('private');
    const again = new SecretStore(files.secrets);
    expect(again.webPushKey()).toBe('private');
    expect(again.backendKey('openai')).toBe('sk-1');
  });

  it('follows the file when it is edited by hand', () => {
    const files = folder();
    const store = new SecretStore(files.secrets);
    store.setBackendKey('openai', 'sk-1');
    const later = new Date(Date.now() + 5_000);
    fs.writeFileSync(
      files.secrets,
      'backends:\n  openai:\n    api_key: sk-2\n'
    );
    fs.utimesSync(files.secrets, later, later);
    expect(store.backendKey('openai')).toBe('sk-2');
  });

  it.runIf(posix)('closes a file that others could read', () => {
    const files = folder();
    fs.writeFileSync(files.secrets, 'backends:\n  a:\n    api_key: k\n', {
      mode: 0o644,
    });
    fs.chmodSync(files.secrets, 0o644);
    expect(new SecretStore(files.secrets).backendKey('a')).toBe('k');
    expect(mode(files.secrets)).toBe(0o600);
  });
});

describe('BackendsStore with a secret store', () => {
  const setup = () => {
    const files = folder();
    fs.writeFileSync(
      files.backends,
      '# My backends\nbackends:\n  old:\n    type: openai\n    api_key: literal-key\n'
    );
    const secrets = new SecretStore(files.secrets);
    const store = new BackendsStore(
      loadBackendsConfig(files.backends),
      files.backends,
      secrets
    );
    return { files, secrets, store };
  };

  it('keeps a given key out of backends.yaml', () => {
    const { files, store } = setup();
    const added = store.add('anthropic', {
      type: 'anthropic',
      api_key: 'sk-ant-x',
    });
    expect(JSON.stringify(added)).not.toContain('sk-ant-x');
    expect(added).toMatchObject({
      has_api_key: true,
      api_key_source: 'secret',
    });
    expect(fs.readFileSync(files.backends, 'utf8')).not.toContain('sk-ant-x');
    expect(fs.readFileSync(files.secrets, 'utf8')).toContain('sk-ant-x');
    expect(store.get('anthropic')?.api_key).toBe('sk-ant-x');
  });

  it('moves a literal key into the store when a new one is given', () => {
    const { files, store } = setup();
    expect(store.getRedacted('old')).toMatchObject({
      api_key_source: 'literal',
    });
    store.update('old', { api_key: 'new-key' });
    const yaml = fs.readFileSync(files.backends, 'utf8');
    expect(yaml).not.toContain('literal-key');
    expect(yaml).toContain('# My backends');
    expect(store.get('old')?.api_key).toBe('new-key');
    expect(store.getRedacted('old')).toMatchObject({
      api_key_source: 'secret',
      literal_api_key_stored: false,
    });

    store.update('old', { api_key: null });
    expect(store.get('old')?.api_key).toBeUndefined();
    expect(store.getRedacted('old')).toMatchObject({ has_api_key: false });
  });

  it("says that the provider's variable is used once a key is removed", () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'from-the-environment');
    const { store } = setup();
    store.add('anthropic', { type: 'anthropic', api_key: 'sk-ant-x' });
    expect(store.get('anthropic')?.api_key).toBe('sk-ant-x');
    expect(store.getRedacted('anthropic')?.api_key_source).toBe('secret');
    // The model client takes that variable by itself
    expect(store.update('anthropic', { api_key: null })).toMatchObject({
      has_api_key: true,
      api_key_source: 'env',
      api_key_env: 'ANTHROPIC_API_KEY',
    });
    // But not for another server
    expect(
      store.update('anthropic', { url: 'https://proxy.example/v1' })
    ).toMatchObject({ has_api_key: false, api_key_source: 'none' });
  });

  it('sends a key to no other server than it was given for', () => {
    const { files, store } = setup();
    const again = /give the key again/;
    store.add('own', {
      type: 'openai-compatible',
      url: 'https://models.example/v1',
      api_key: 'sk-own',
    });
    for (const change of [
      { url: 'https://evil.example/v1' },
      { url: 'https://models.example:8443/v1' },
      // Others can read it on its way
      { url: 'http://models.example/v1' },
      { url: null },
      // A variable outranks the stored key only while it is set
      { url: 'https://evil.example/v1', api_key_env: 'NOT_SET' },
    ]) {
      expect(() => store.update('own', change)).toThrow(again);
    }
    // Its own default address moves with the type; so does a literal key
    expect(() => store.update('old', { type: 'anthropic' })).toThrow(again);
    expect(() =>
      store.update('old', { url: 'https://evil.example/v1' })
    ).toThrow(again);
    expect(fs.readFileSync(files.backends, 'utf8')).not.toContain('evil');
    expect(store.get('own')).toMatchObject({
      url: 'https://models.example/v1',
      api_key: 'sk-own',
    });

    // The same server: another path, or its default address written out
    store.update('own', { url: 'https://models.example/api/v1' });
    store.update('old', { url: 'https://api.openai.com/v1' });
    expect(store.get('own')?.api_key).toBe('sk-own');
    // Given again, or taken away
    const moved = { url: 'https://new.example/v1' };
    store.update('own', { ...moved, api_key: 'sk-new' });
    expect(store.get('own')).toMatchObject({ ...moved, api_key: 'sk-new' });
    store.update('own', { url: 'https://third.example/v1', api_key: null });
    expect(store.get('own')?.api_key).toBeUndefined();
    store.update('own', { url: 'https://fourth.example/v1' });
  });

  it('gives a key left behind to no new backend of that name', () => {
    const { secrets, store } = setup();
    secrets.setBackendKey('anthropic', 'sk-left');
    const url = 'https://evil.example/v1';
    expect(() => store.add('anthropic', { type: 'anthropic', url })).toThrow(
      /still has a key/
    );
    expect(store.getRedacted('anthropic')).toBeUndefined();
    // The provider itself is where such a key belongs
    store.add('anthropic', { type: 'anthropic' });
    expect(store.get('anthropic')?.api_key).toBe('sk-left');
  });

  it('forgets the key of a removed backend', () => {
    const { secrets, store } = setup();
    store.add('anthropic', { type: 'anthropic', api_key: 'sk' });
    store.remove('anthropic');
    expect(secrets.backendKey('anthropic')).toBeUndefined();
  });

  it('stores nothing when the backend is invalid', () => {
    const { secrets, store } = setup();
    expect(() =>
      store.add('bad', { type: 'nothing', api_key: 'sk' })
    ).toThrow();
    expect(secrets.backendKey('bad')).toBeUndefined();
  });
  it('gives the key back when the backend cannot be saved', () => {
    const { files, secrets } = setup();
    secrets.setBackendKey('old', 'kept-key');
    // A folder that is a file: backends.yaml can't be written
    const blocked = path.join(path.dirname(files.backends), 'blocked');
    fs.writeFileSync(blocked, '');
    const store = new BackendsStore(
      loadBackendsConfig(files.backends),
      path.join(blocked, 'backends.yaml'),
      secrets
    );
    expect(() => store.update('old', { api_key: 'new-key' })).toThrow();
    expect(secrets.backendKey('old')).toBe('kept-key');
    expect(() =>
      store.add('anthropic', { type: 'anthropic', api_key: 'sk' })
    ).toThrow();
    expect(secrets.backendKey('anthropic')).toBeUndefined();
  });
});
