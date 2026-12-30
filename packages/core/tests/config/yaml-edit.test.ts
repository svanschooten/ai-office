import { describe, it, expect, vi } from 'vitest';
import { syncBuiltinESMExports } from 'module';
import nodeFs from 'fs';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'yaml';
import {
  documentData,
  mergeIntoDocument,
  parseYamlDocument,
  replaceInDocument,
  writeFileAtomic,
  yamlProblem,
} from '../../src/config/yaml-edit';
import {
  fileOnlyChanges,
  HIDDEN,
  redactSettings,
  unknownSettings,
} from '../../src/config/settings';
import { saveBackendsConfig } from '../../src/config/loader';
import {
  BackendsConfigSchema,
  GlobalConfigSchema,
} from '../../src/config/schemas';

const source = `# The office
max_total_workers: 15 # all projects together

scheduler:
  # turns at once
  max_parallel_turns: 8
logging:
  level: info
`;

describe('mergeIntoDocument', () => {
  const merged = (patch: Record<string, unknown>, from = source) => {
    const doc = parseYamlDocument(from);
    mergeIntoDocument(doc, patch);
    return doc;
  };

  it('changes a value and keeps the comments', () => {
    const text = merged({ scheduler: { max_parallel_turns: 4 } }).toString();
    expect(text).toContain('# The office');
    expect(text).toContain('max_total_workers: 15 # all projects together');
    expect(text).toContain('# turns at once');
    expect(text).toContain('max_parallel_turns: 4');
  });

  it('merges objects, removes a key for null and replaces arrays', () => {
    const doc = merged({
      logging: null,
      scheduler: { lanes: { a: 1 } },
      web: { denylist: ['x'] },
    });
    mergeIntoDocument(doc, { web: { denylist: ['y'] } });
    expect(documentData(doc)).toEqual({
      max_total_workers: 15,
      scheduler: { max_parallel_turns: 8, lanes: { a: 1 } },
      web: { denylist: ['y'] },
    });
  });

  it('replaces a value with a map when an object is merged into it', () => {
    const doc = merged({ logging: { level: 'debug' } }, 'logging: off\n');
    expect(documentData(doc)).toEqual({ logging: { level: 'debug' } });
  });

  it('starts from an empty map for an empty or scalar file', () => {
    expect(documentData(merged({ a: 1 }, ''))).toEqual({ a: 1 });
    expect(documentData(merged({ a: 1 }, 'old'))).toEqual({ a: 1 });
  });

  it('ignores null for a key that is not there', () => {
    expect(documentData(merged({ nothing: { here: null } }, 'a: 1\n'))).toEqual(
      { a: 1, nothing: {} }
    );
  });

  it('refuses a file that is not valid YAML', () => {
    expect(() => parseYamlDocument('a: [broken', 'config.yaml')).toThrow(
      /config.yaml: it is not valid YAML/
    );
  });

  it.each([
    ['env:\n  KEY: "sk-SECRET" oops\n', /line 2, column 20$/],
    ['env:\n  KEY: *sk-SECRET\n', /starts with \*/],
  ])('says what is wrong without quoting the file: %j', (source, says) => {
    let problem = '';
    try {
      yaml.parse(source);
    } catch (error) {
      problem = yamlProblem(error);
    }
    expect(problem).toMatch(says);
    expect(problem).not.toContain('SECRET');
  });
});

describe('replaceInDocument', () => {
  it('replaces changed entries whole, removes missing ones and keeps the rest', () => {
    const doc = parseYamlDocument(
      'backends:\n  # local\n  a: { type: ollama }\n  b:\n    type: openai\n    api_key: k\n  c: { type: ollama }\n'
    );
    replaceInDocument(doc, { a: { type: 'ollama' }, b: { type: 'openai' } }, [
      'backends',
    ]);
    expect(doc.toString()).toContain('# local');
    expect(documentData(doc)).toEqual({
      backends: { a: { type: 'ollama' }, b: { type: 'openai' } },
    });
  });
});

describe('writeFileAtomic', () => {
  it('writes with the given mode and leaves no temporary file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-yaml-'));
    try {
      const file = path.join(dir, 'config.yaml');
      writeFileAtomic(file, 'a: 1\n', 0o640);
      expect(fs.readFileSync(file, 'utf8')).toBe('a: 1\n');
      expect(fs.statSync(file).mode & 0o777).toBe(0o640);
      expect(fs.readdirSync(dir)).toEqual(['config.yaml']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('has the text on the disk before the file has its name', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-yaml-'));
    const file = path.join(dir, 'config.yaml');
    const written = vi.spyOn(nodeFs, 'writeFileSync');
    syncBuiltinESMExports();
    try {
      writeFileAtomic(file, 'a: 1\n');
      expect(written.mock.calls[0]?.[2]).toMatchObject({ flush: true });
    } finally {
      vi.restoreAllMocks();
      syncBuiltinESMExports();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('saveBackendsConfig', () => {
  it('keeps the comments of backends.yaml', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-yaml-'));
    try {
      const file = path.join(dir, 'backends.yaml');
      fs.writeFileSync(
        file,
        '# My backends\nbackends:\n  # on this machine\n  local:\n    type: ollama\n    url: http://localhost:11434 # my box\n'
      );
      // As the store holds it: parsed, with the defaults filled in
      saveBackendsConfig(
        file,
        BackendsConfigSchema.parse({
          backends: {
            local: { type: 'ollama', url: 'http://localhost:11434' },
            cloud: { type: 'openai', api_key_env: 'OPENAI_API_KEY' },
          },
        })
      );
      const text = fs.readFileSync(file, 'utf8');
      expect(text).toContain('# My backends');
      expect(text).toContain('# on this machine');
      expect(text).toContain('url: http://localhost:11434 # my box');
      expect(text).toContain('api_key_env: OPENAI_API_KEY');
      // A new backend is written whole, its type included
      expect(
        BackendsConfigSchema.parse(yaml.parse(text)).backends['cloud']
      ).toEqual({
        type: 'openai',
        api_key_env: 'OPENAI_API_KEY',
        timeout: 30000,
      });
      // A default is not written out
      expect(text).not.toContain('timeout');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('changes only the fields of a backend that changed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-yaml-'));
    try {
      const file = path.join(dir, 'backends.yaml');
      fs.writeFileSync(
        file,
        'backends:\n  local:\n    type: ollama # the box\n    priority: 2\n  old:\n    type: ollama\n'
      );
      saveBackendsConfig(
        file,
        BackendsConfigSchema.parse({
          backends: { local: { type: 'ollama', priority: 1, timeout: 5000 } },
        })
      );
      const text = fs.readFileSync(file, 'utf8');
      expect(text).toContain('type: ollama # the box');
      expect(text).toContain('priority: 1');
      expect(text).toContain('timeout: 5000');
      expect(text).not.toContain('old:');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('settings', () => {
  it('names the keys that are not settings', () => {
    expect(
      unknownSettings({
        max_total_workers: 3,
        scheduler: { max_paralel_turns: 2 },
        nonsense: true,
        default_position_variables: { coder: { any: 'thing' } },
      })
    ).toEqual(['scheduler.max_paralel_turns', 'nonsense']);
  });

  it('finds changes to the file-only settings, defaults filled in', () => {
    const before = GlobalConfigSchema.parse({});
    const image = GlobalConfigSchema.parse({ execution: { image: 'x' } });
    const elsewhere = GlobalConfigSchema.parse({ names_file: '/x' });
    expect(fileOnlyChanges(before, structuredClone(before))).toEqual([]);
    expect(fileOnlyChanges(before, image)).toEqual([]);
    expect(fileOnlyChanges(before, elsewhere)).toEqual(['names_file']);
  });

  it("hides the sandbox's environment values", () => {
    const settings = GlobalConfigSchema.parse({
      execution: { env: { TOKEN: 'secret' } },
    });
    const shown = redactSettings(settings);
    expect(shown.execution.env).toEqual({ TOKEN: HIDDEN });
    expect(settings.execution.env).toEqual({ TOKEN: 'secret' });
  });
});
