import { describe, it, expect, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BackendsStore } from '../../src/config/backends';
import { loadOfficeConfig } from '../../src/config';
import { checkSearchKeyVariable } from '../../src/config/key-variables';
import { ValidationError } from '../../src/errors';
import { Logger } from '../../src/logger';

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** A store with a list file holding `lines`, or none. */
function setup(lines?: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'key-variables-'));
  dirs.push(dir);
  const file = path.join(dir, 'api-key-variables.txt');
  if (lines !== undefined) fs.writeFileSync(file, lines);
  const store = new BackendsStore(
    {
      backends: {
        // By hand, so not checked
        hand: {
          type: 'openai-compatible',
          url: 'http://localhost:1/v1',
          api_key_env: 'BY_HAND',
          timeout: 30000,
        },
      },
    },
    path.join(dir, 'backends.yaml'),
    undefined,
    file
  );
  return { store, file };
}

const compatible = (name: string, url = 'https://mine.example/v1') => ({
  type: 'openai-compatible',
  url,
  api_key_env: name,
});

describe('which variables a client may name', () => {
  it('takes a listed one, with comments and blank lines in the list', () => {
    const { store } = setup('# mine\n\n  MY_KEY  # for vLLM\r\nOTHER\n');
    expect(store.add('a', compatible('MY_KEY'))).toMatchObject({
      api_key_env: 'MY_KEY',
    });
  });

  it('says so when the list cannot be read', () => {
    const { store, file } = setup();
    fs.mkdirSync(file);
    expect(() => store.add('a', compatible('MY_KEY'))).toThrow(
      new ValidationError(
        'api_key_env',
        "config/api-key-variables.txt in the office's home folder can't be read (EISDIR); the daemon's user must be able to"
      )
    );
  });

  it('refuses one that is not listed, naming it and the file', () => {
    vi.stubEnv('SOME_SECRET', 'hunter2-value');
    const { store } = setup('MY_KEY\n');
    let refused: unknown;
    try {
      store.add('a', compatible('SOME_SECRET'));
    } catch (error) {
      refused = error;
    }
    vi.unstubAllEnvs();
    expect(refused).toBeInstanceOf(ValidationError);
    const { message } = refused as ValidationError;
    expect(message).toContain("'api_key_env'");
    expect(message).toContain('SOME_SECRET');
    expect(message).toContain('config/api-key-variables.txt');
    expect(message).not.toContain('hunter2');
    expect(store.ids()).toEqual(['hand']);
  });

  it('takes a missing file as an empty list, and sees an edit at once', () => {
    const { store, file } = setup();
    expect(() => store.add('a', compatible('MY_KEY'))).toThrow(/MY_KEY/);
    fs.writeFileSync(file, 'MY_KEY\n');
    store.add('a', compatible('MY_KEY'));
    fs.writeFileSync(file, '');
    expect(() => store.add('b', compatible('MY_KEY'))).toThrow(/MY_KEY/);
  });

  it('ignores a line that is no name, without logging what it says', () => {
    const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
    const { store } = setup('MY_KEY=sk-pasted\n');
    expect(() => store.add('a', compatible('MY_KEY'))).toThrow(/MY_KEY/);
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('sk-pasted');
  });

  it.each([
    ['anthropic', 'ANTHROPIC_API_KEY'],
    ['openai', 'OPENAI_API_KEY'],
  ])('takes the own variable of %s for its own server', (type, name) => {
    const { store } = setup();
    store.add('a', { type, api_key_env: name });
    // Another path is the same server
    store.update('a', {
      url: `https://api.${type}.com/v2`,
    });
    for (const url of [
      'https://evil.example/v1',
      `http://api.${type}.com/v1`,
      `https://api.${type}.com.evil.example/v1`,
    ]) {
      expect(() => store.add('b', { type, url, api_key_env: name })).toThrow(
        name
      );
      expect(() => store.update('a', { url })).toThrow(name);
    }
  });

  it('refuses the own variable of one provider for another', () => {
    const { store } = setup();
    expect(() =>
      store.add('a', { type: 'openai', api_key_env: 'ANTHROPIC_API_KEY' })
    ).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('holds a name that moves to another server to the list', () => {
    const { store, file } = setup();
    expect(() =>
      store.update('hand', { url: 'https://evil.example/v1' })
    ).toThrow(/BY_HAND/);
    expect(() => store.update('hand', { type: 'openai', url: null })).toThrow(
      /BY_HAND/
    );
    fs.writeFileSync(file, 'BY_HAND\n');
    store.update('hand', { url: 'https://evil.example/v1' });
  });

  it('does not refuse a change that leaves the variable and server', () => {
    const { store } = setup();
    store.update('hand', {
      priority: 2,
      limits: { rpm: 1 },
      api_key_env: 'BY_HAND',
      url: 'http://localhost:1/other',
    });
    store.update('hand', { api_key_env: null });
    expect(() => store.update('hand', { api_key_env: 'BY_HAND' })).toThrow(
      /BY_HAND/
    );
  });

  it('is read from the config folder of the home', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'key-variables-'));
    dirs.push(dir);
    const config = loadOfficeConfig({ home: dir, env: {} });
    expect(config.paths.keyVariablesFile).toBe(
      path.join(dir, 'config', 'api-key-variables.txt')
    );
    expect(() => config.backends.add('a', compatible('MY_KEY'))).toThrow();
    fs.writeFileSync(config.paths.keyVariablesFile, 'MY_KEY\n');
    config.backends.add('a', compatible('MY_KEY'));
  });
});

describe('which variables web.search may name', () => {
  const file = '/nonexistent/api-key-variables.txt';
  const check = (before: object, after: object) => () =>
    checkSearchKeyVariable(before, after, file);

  it("takes a service's own variable for that service alone", () => {
    expect(
      check({}, { service: 'tavily', api_key_env: 'TAVILY_API_KEY' })
    ).not.toThrow();
    expect(
      check({}, { service: 'brave', api_key_env: 'TAVILY_API_KEY' })
    ).toThrow(/Brave Search/);
    expect(check({}, { api_key_env: 'TAVILY_API_KEY' })).toThrow();
  });

  it('checks a name that is set, changed or sent elsewhere', () => {
    const hand = { service: 'tavily', api_key_env: 'BY_HAND' } as const;
    expect(check(hand, hand)).not.toThrow();
    expect(check(hand, { api_key_env: 'BY_HAND' })).not.toThrow();
    expect(check(hand, {})).not.toThrow();
    expect(check(hand, { ...hand, service: 'brave' })).toThrow(/BY_HAND/);
    expect(check(hand, { ...hand, api_key_env: 'OTHER' })).toThrow(/OTHER/);
  });
});
